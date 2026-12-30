/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "NotificationHandler.h"

#include "NotificationUtils.h"
#include "mozilla/ClearOnShutdown.h"
#include "mozilla/dom/ClientIPCTypes.h"
#include "mozilla/dom/ClientOpenWindowUtils.h"
#include "mozilla/dom/DOMTypes.h"
#include "mozilla/dom/Promise-inl.h"
#include "mozilla/dom/Promise.h"
#include "mozilla/dom/ServiceWorkerManager.h"
#include "mozilla/dom/ServiceWorkerUtils.h"
#include "mozilla/ipc/PBackgroundSharedTypes.h"
#include "nsNetUtil.h"
#include "xpcprivate.h"

namespace mozilla::dom::notification {

// Returns false when no active service worker took the click.
static Result<bool, nsresult> SendClickToWorker(
    nsIPrincipal* aPrincipal, const nsAString& aScope,
    const IPCNotification& aNotification, const nsAString& aActionName) {
  RefPtr<ServiceWorkerManager> swm = ServiceWorkerManager::GetInstance();
  if (!swm) {
    return Err(NS_ERROR_FAILURE);
  }

  nsAutoCString originSuffix;
  MOZ_TRY(aPrincipal->GetOriginSuffix(originSuffix));

  return NS_SUCCEEDED(swm->SendNotificationClickEvent(
      originSuffix, aScope, aNotification, aActionName));
}

nsresult RespondOnClick(nsIPrincipal* aPrincipal, const nsAString& aScope,
                        const IPCNotification& aNotification,
                        const nsAString& aActionName) {
  if (StaticPrefs::dom_webnotifications_navigate_enabled()) {
    nsIURI* navigate = nullptr;
    if (aActionName.IsEmpty()) {
      navigate = aNotification.options().navigate();
    } else {
      for (const IPCNotificationAction& action :
           aNotification.options().actions()) {
        if (action.name() == aActionName) {
          navigate = action.navigate();
          break;
        }
      }
    }
    if (navigate) {
      return OpenWindowFor(aPrincipal, navigate);
    }
  }
  bool dispatched = MOZ_TRY(
      SendClickToWorker(aPrincipal, aScope, aNotification, aActionName));
  if (!dispatched) {
    // No active service worker, let's do the last resort
    // TODO(krosylight): We should prevent entering this path as much as
    // possible and ultimately remove this. See bug 1972120.
    return OpenWindowFor(aPrincipal);
  }
  return NS_OK;
}

nsresult OpenWindowFor(nsIPrincipal* aPrincipal, nsIURI* aURI) {
  if (!aPrincipal->GetIsOriginPotentiallyTrustworthy()) {
    // We expect only secure context origins for web notifications.
    return NS_ERROR_INVALID_ARG;
  }

  // XXX: We should be able to just pass nsIPrincipal directly
  mozilla::ipc::PrincipalInfo info{};
  MOZ_TRY(PrincipalToPrincipalInfo(aPrincipal, &info));

  nsAutoCString origin;
  MOZ_TRY(aPrincipal->GetOriginNoSuffix(origin));
  nsCOMPtr<nsIURI> baseURI;
  MOZ_TRY(NS_NewURI(getter_AddRefs(baseURI), origin));
  nsCOMPtr<nsIURI> uri = aURI ? aURI : baseURI.get();

  NS_DispatchToCurrentThread(NS_NewRunnableFunction(
      "OpenWindowFor",
      [info = std::move(info), uri = std::move(uri),
       baseURI = std::move(baseURI)]() MOZ_CAN_RUN_SCRIPT_BOUNDARY_LAMBDA {
        (void)ClientOpenWindow(
            nullptr,
            ClientOpenWindowArgs(info, Nothing(), WrapNotNull(uri.get()),
                                 WrapNotNull(baseURI.get())));
      }));
  return NS_OK;
}

NS_IMPL_ISUPPORTS(NotificationHandler, nsINotificationHandler);

StaticRefPtr<NotificationHandler> sHandler;

already_AddRefed<NotificationHandler> NotificationHandler::GetSingleton() {
  if (!sHandler) {
    sHandler = new NotificationHandler();
    ClearOnShutdown(&sHandler);
  }

  return do_AddRef(sHandler);
}

struct NotificationActionComparator {
  bool Equals(const IPCNotificationAction& aAction,
              const nsAString& aActionName) const {
    return aAction.name() == aActionName;
  }
};

// The part of RespondOnClick that needs an already-known entry: validates
// its scope and dispatches to the worker. Shared between the ID lookup below
// and RespondOnClickWithEntry, which skips the lookup because its caller
// already holds the entry.
//
// Without aFromHistory, a missing worker opens a window and the entry's
// `navigate` is followed. With it, `navigate` is ignored and a missing worker
// opens nothing: the result is then false. An entry whose scope does not
// belong to the principal is dropped and counts as handled; aRv has the reason.
static Result<bool, nsresult> RespondToKnownEntry(
    nsIPrincipal* aPrincipal, nsINotificationStorageEntry* aEntry,
    const nsAString& aActionName, bool aFromHistory, ErrorResult& aRv) {
  nsAutoString scope;
  MOZ_TRY(aEntry->GetServiceWorkerRegistrationScope(scope));

  nsCOMPtr<nsIURI> scopeURI;
  MOZ_TRY(NS_NewURI(getter_AddRefs(scopeURI), scope));

  ServiceWorkerScopeIsValid(aPrincipal, scopeURI, aRv);
  if (aRv.Failed()) {
    return true;
  }

  IPCNotification notification =
      MOZ_TRY(NotificationStorageEntry::ToIPC(*aEntry));
  if (aFromHistory) {
    notification.options().navigate() = nullptr;
    for (IPCNotificationAction& action : notification.options().actions()) {
      action.navigate() = nullptr;
    }
  }

  nsString actionName(aActionName);
  if (!actionName.IsEmpty()) {
    bool contains = notification.options().actions().Contains(
        actionName, NotificationActionComparator());
    if (!contains) {
      // Invalid action, so pretend it had no action
      actionName.Truncate();
    }
  }

  if (aFromHistory) {
    return SendClickToWorker(aPrincipal, scope, notification, actionName);
  }
  MOZ_TRY(notification::RespondOnClick(aPrincipal, scope, notification,
                                       actionName));
  return true;
}

NS_IMETHODIMP NotificationHandler::RespondOnClickWithEntry(
    nsIPrincipal* aPrincipal, JS::Handle<JS::Value> aEntry,
    const nsAString& aActionName, JSContext* aCx, bool* aDispatched) {
  if (aPrincipal->IsSystemPrincipal()) {
    // This function is only designed for web notifications.
    return NS_ERROR_INVALID_ARG;
  }
  if (!aEntry.isObject()) {
    return NS_ERROR_INVALID_ARG;
  }

  nsCOMPtr<nsINotificationStorageEntry> entry;
  MOZ_TRY(nsXPConnect::XPConnect()->WrapJS(
      aCx, &aEntry.toObject(), NS_GET_IID(nsINotificationStorageEntry),
      getter_AddRefs(entry)));
  if (!entry) {
    return NS_ERROR_FAILURE;
  }

  nsAutoString scope;
  MOZ_TRY(entry->GetServiceWorkerRegistrationScope(scope));
  if (scope.IsEmpty()) {
    *aDispatched = false;
    return NS_OK;
  }

  *aDispatched =
      MOZ_TRY(RespondToKnownEntry(aPrincipal, entry, aActionName,
                                  /* aFromHistory */ true, IgnoreErrors()));
  return NS_OK;
}

NS_IMETHODIMP NotificationHandler::RespondOnClick(
    nsIPrincipal* aPrincipal, const nsAString& aNotificationId,
    const nsAString& aActionName, bool aAutoClosed, Promise** aResult) {
  if (aPrincipal->IsSystemPrincipal()) {
    // This function is only designed for web notifications.
    return NS_ERROR_INVALID_ARG;
  }

  // This click did not go through the notification's callbacks (e.g. the app
  // was relaunched from the OS notification center), so tell the listeners
  // here.
  NotifyClickToListeners(aPrincipal, aNotificationId, aActionName);

  nsAutoCString origin;
  MOZ_TRY(aPrincipal->GetOrigin(origin));

  bool isPrivate = aPrincipal->GetIsInPrivateBrowsing();
  nsCOMPtr<nsINotificationStorage> storage = GetNotificationStorage(isPrivate);

  RefPtr<Promise> promise;
  storage->GetById(origin, aNotificationId, getter_AddRefs(promise));

  if (aAutoClosed) {
    // The system already closed the notification, let's purge the entry here.
    //
    // It is guaranteed that Delete will happen only immediately after GetById
    // as NotificationDB manages each request with an internal job queue.
    //
    // XXX(krosylight): We should use AUTF8String for all NotificationStorage
    // methods.
    storage->Delete(NS_ConvertUTF8toUTF16(origin), aNotificationId);
  }

  RefPtr<Promise> result = MOZ_TRY(promise->ThenWithoutCycleCollection(
      [actionName = nsString(aActionName), principal = nsCOMPtr(aPrincipal)](
          JSContext* aCx, JS::Handle<JS::Value> aValue,
          ErrorResult& aRv) mutable -> already_AddRefed<Promise> {
        auto tryable = [&]() -> nsresult {
          if (aValue.isUndefined()) {
            // No storage entry, open a new window as a fallback
            return OpenWindowFor(principal);
          }

          MOZ_ASSERT(aValue.isObject());
          JSObject* obj = &aValue.toObject();

          nsCOMPtr<nsINotificationStorageEntry> entry;
          MOZ_TRY(nsXPConnect::XPConnect()->WrapJS(
              aCx, obj, NS_GET_IID(nsINotificationStorageEntry),
              getter_AddRefs(entry)));
          if (!entry) {
            return NS_ERROR_FAILURE;
          }

          MOZ_TRY(RespondToKnownEntry(principal, entry, actionName,
                                      /* aFromHistory */ false, aRv));
          return NS_OK;
        };

        nsresult rv = tryable();
        if (NS_FAILED(rv)) {
          aRv.Throw(rv);
          return nullptr;
        }

        return nullptr;
      }));

  if (aResult) {
    result.forget(aResult);
  }

  return NS_OK;
}

}  // namespace mozilla::dom::notification
