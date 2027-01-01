/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/dom/StorageBucketManager.h"

#include "StorageBucketRequest.h"
#include "mozilla/Components.h"
#include "mozilla/ErrorResult.h"
#include "mozilla/Maybe.h"
#include "mozilla/Mutex.h"
#include "mozilla/dom/Document.h"
#include "mozilla/dom/PromiseWorkerProxy.h"
#include "mozilla/dom/StorageBucket.h"
#include "mozilla/dom/StorageBucketManagerBinding.h"
#include "mozilla/dom/WorkerPrivate.h"
#include "mozilla/dom/WorkerRunnable.h"
#include "mozilla/dom/quota/PQuotaChild.h"
#include "mozilla/dom/quota/PrincipalUtils.h"
#include "mozilla/dom/quota/QuotaManagerService.h"
#include "mozilla/dom/quota/StorageBucketStore.h"
#include "mozilla/ipc/BackgroundUtils.h"
#include "mozilla/ipc/PBackgroundSharedTypes.h"
#include "nsIGlobalObject.h"
#include "nsIPermissionManager.h"
#include "nsIPrincipal.h"
#include "nsPIDOMWindow.h"
#include "nsTArray.h"

namespace mozilla::dom {

using namespace mozilla::dom::quota;
using mozilla::ipc::PrincipalInfo;

namespace {

// 2^53 - 1, the largest quota content can express exactly.
constexpr uint64_t kMaxQuota = 9007199254740991ULL;

using Done = std::function<void(StorageBucketCompletion&&)>;

// Settles the promise of a request made on a worker thread.
class CompletionRunnable final : public WorkerThreadRunnable {
 public:
  CompletionRunnable(PromiseWorkerProxy* aProxy,
                     StorageBucketCompletion&& aCompletion)
      : WorkerThreadRunnable("StorageBucketManager::CompletionRunnable"),
        mProxy(aProxy),
        mCompletion(std::move(aCompletion)) {
    MOZ_ASSERT(NS_IsMainThread());
  }

  bool WorkerRun(JSContext* aCx, WorkerPrivate* aWorkerPrivate) override {
    RefPtr<Promise> promise = mProxy->GetWorkerPromise();
    if (!promise) {
      return true;
    }

    mCompletion(promise);

    mProxy->CleanUp();

    return true;
  }

 private:
  RefPtr<PromiseWorkerProxy> mProxy;
  StorageBucketCompletion mCompletion;
};

void StartOnMainThread(nsIPrincipal* aPrincipal,
                       const StorageBucketRequest& aRequest, Done&& aDone) {
  MOZ_ASSERT(NS_IsMainThread());

  if (!aPrincipal || aPrincipal->GetIsNullPrincipal()) {
    aDone([](Promise* aPromise) {
      aPromise->MaybeRejectWithSecurityError(
          "Storage buckets are not available for opaque origins");
    });
    return;
  }

  PrincipalInfo principalInfo;
  if (NS_WARN_IF(NS_FAILED(mozilla::ipc::PrincipalToPrincipalInfo(
          aPrincipal, &principalInfo))) ||
      NS_WARN_IF(!IsPrincipalInfoValid(principalInfo))) {
    aDone(RejectWithUnknownError());
    return;
  }

  QuotaManagerService* const service = QuotaManagerService::GetOrCreate();
  PQuotaChild* const actor =
      service ? service->GetOrCreateBackgroundActor() : nullptr;
  if (NS_WARN_IF(!actor)) {
    aDone(RejectWithUnknownError());
    return;
  }

  aRequest(*actor, principalInfo, aPrincipal)
      ->Then(
          GetMainThreadSerialEventTarget(), __func__,
          [done = std::move(aDone)](
              StorageBucketCompletionPromise::ResolveOrRejectValue&& aValue) {
            if (aValue.IsResolve()) {
              done(std::move(aValue.ResolveValue()));
            } else {
              done(RejectWithUnknownError());
            }
          });
}

}  // namespace

StorageBucketCompletion RejectWithUnknownError() {
  return [](Promise* aPromise) {
    aPromise->MaybeRejectWithUnknownError(
        "The storage bucket is not available");
  };
}

bool HasPersistentStoragePermission(nsIPrincipal* aPrincipal) {
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(aPrincipal);

  nsCOMPtr<nsIPermissionManager> permissionManager =
      components::PermissionManager::Service();
  if (NS_WARN_IF(!permissionManager)) {
    return false;
  }

  uint32_t permission = nsIPermissionManager::UNKNOWN_ACTION;
  if (NS_WARN_IF(NS_FAILED(permissionManager->TestExactPermissionFromPrincipal(
          aPrincipal, "persistent-storage"_ns, &permission)))) {
    return false;
  }

  return permission == nsIPermissionManager::ALLOW_ACTION;
}

void RunStorageBucketRequest(nsIGlobalObject* aGlobal, Promise* aPromise,
                             StorageBucketRequest&& aRequest) {
  MOZ_ASSERT(aGlobal);
  MOZ_ASSERT(aPromise);

  if (NS_IsMainThread()) {
    nsCOMPtr<nsPIDOMWindowInner> window = do_QueryInterface(aGlobal);
    nsCOMPtr<Document> document =
        window && window->IsFullyActive() ? window->GetExtantDoc() : nullptr;
    if (!document) {
      aPromise->MaybeRejectWithTypeError(
          "Storage buckets are not available in this context");
      return;
    }

    nsCOMPtr<nsIPrincipal> principal = document->EffectiveStoragePrincipal();

    StartOnMainThread(
        principal, aRequest,
        [promise = RefPtr{aPromise}](StorageBucketCompletion&& aCompletion) {
          aCompletion(promise);
        });
    return;
  }

  WorkerPrivate* const workerPrivate = GetCurrentThreadWorkerPrivate();
  MOZ_ASSERT(workerPrivate);

  RefPtr<PromiseWorkerProxy> proxy =
      PromiseWorkerProxy::Create(workerPrivate, aPromise);
  if (NS_WARN_IF(!proxy)) {
    aPromise->MaybeRejectWithUnknownError(
        "Storage buckets are not available in this context");
    return;
  }

  nsresult rv = NS_DispatchToMainThread(NS_NewRunnableFunction(
      "dom::RunStorageBucketRequest", [proxy, request = std::move(aRequest)]() {
        nsCOMPtr<nsIPrincipal> principal;

        {
          MutexAutoLock lock(proxy->Lock());

          if (proxy->CleanedUp()) {
            return;
          }

          principal = proxy->GetWorkerPrivate()->GetEffectiveStoragePrincipal();
        }

        StartOnMainThread(
            principal, request, [proxy](StorageBucketCompletion&& aCompletion) {
              MutexAutoLock lock(proxy->Lock());

              if (proxy->CleanedUp()) {
                return;
              }

              RefPtr<CompletionRunnable> runnable =
                  new CompletionRunnable(proxy, std::move(aCompletion));
              (void)NS_WARN_IF(!runnable->Dispatch(proxy->GetWorkerPrivate()));
            });
      }));
  if (NS_WARN_IF(NS_FAILED(rv))) {
    proxy->CleanUp();

    aPromise->MaybeRejectWithUnknownError(
        "Storage buckets are not available in this context");
  }
}

StorageBucketManager::StorageBucketManager(nsIGlobalObject* aGlobal)
    : mGlobal(aGlobal) {
  MOZ_ASSERT(aGlobal);
}

StorageBucketManager::~StorageBucketManager() = default;

NS_INTERFACE_MAP_BEGIN_CYCLE_COLLECTION(StorageBucketManager)
  NS_WRAPPERCACHE_INTERFACE_MAP_ENTRY
  NS_INTERFACE_MAP_ENTRY(nsISupports)
NS_INTERFACE_MAP_END

NS_IMPL_CYCLE_COLLECTING_ADDREF(StorageBucketManager)
NS_IMPL_CYCLE_COLLECTING_RELEASE(StorageBucketManager)
NS_IMPL_CYCLE_COLLECTION_WRAPPERCACHE(StorageBucketManager, mGlobal)

JSObject* StorageBucketManager::WrapObject(JSContext* aCx,
                                           JS::Handle<JSObject*> aGivenProto) {
  return StorageBucketManager_Binding::Wrap(aCx, this, aGivenProto);
}

already_AddRefed<Promise> StorageBucketManager::Open(
    const nsAString& aName, const StorageBucketOptions& aOptions,
    ErrorResult& aRv) {
  RefPtr<Promise> promise = Promise::Create(mGlobal, aRv);
  if (NS_WARN_IF(aRv.Failed())) {
    return nullptr;
  }

  const NS_ConvertUTF16toUTF8 name(aName);
  if (!StorageBucketStore::IsValidName(name)) {
    promise->MaybeRejectWithTypeError("The bucket name is not valid");
    return promise.forget();
  }

  Maybe<uint64_t> quota;
  if (aOptions.mQuota.WasPassed()) {
    if (aOptions.mQuota.Value() == 0 || aOptions.mQuota.Value() > kMaxQuota) {
      promise->MaybeRejectWithTypeError("The bucket quota is not valid");
      return promise.forget();
    }

    quota.emplace(aOptions.mQuota.Value());
  }

  Maybe<double> expires;
  if (aOptions.mExpires.WasPassed()) {
    expires.emplace(aOptions.mExpires.Value());
  }

  RunStorageBucketRequest(
      mGlobal, promise,
      [name = nsCString(name), persisted = aOptions.mPersisted, quota, expires](
          PQuotaChild& aActor, const PrincipalInfo& aPrincipalInfo,
          nsIPrincipal* aPrincipal) {
        // A bucket can only be made persistent while the origin holds the
        // "persistent-storage" permission. The user is not asked here.
        const bool persist =
            persisted && HasPersistentStoragePermission(aPrincipal);

        return CompleteStorageBucketRequest(
            aActor.SendOpenStorageBucket(aPrincipalInfo, name, persist, quota,
                                         expires),
            [](const StorageBucketMetadataResponse& aResponse) {
              return aResponse.get_StorageBucketMetadata();
            },
            [](Promise* aPromise, const StorageBucketMetadata& aMetadata) {
              aPromise->MaybeResolve(
                  MakeRefPtr<StorageBucket>(aPromise->GetParentObject(),
                                            aMetadata.name(), aMetadata.id()));
            },
            [](Promise* aPromise) {
              aPromise->MaybeRejectWithTypeError(
                  "The bucket could not be opened");
            });
      });

  return promise.forget();
}

already_AddRefed<Promise> StorageBucketManager::Keys(ErrorResult& aRv) {
  RefPtr<Promise> promise = Promise::Create(mGlobal, aRv);
  if (NS_WARN_IF(aRv.Failed())) {
    return nullptr;
  }

  RunStorageBucketRequest(
      mGlobal, promise,
      [](PQuotaChild& aActor, const PrincipalInfo& aPrincipalInfo,
         nsIPrincipal* aPrincipal) {
        return CompleteStorageBucketRequest(
            aActor.SendListStorageBuckets(aPrincipalInfo),
            [](const mozilla::ipc::CStringArrayResponse& aResponse) {
              CopyableTArray<nsString> names;
              for (const auto& name : aResponse.get_ArrayOfnsCString()) {
                names.AppendElement(NS_ConvertUTF8toUTF16(name));
              }
              return names;
            },
            [](Promise* aPromise, const CopyableTArray<nsString>& aNames) {
              aPromise->MaybeResolve(aNames);
            },
            RejectWithUnknownError());
      });

  return promise.forget();
}

already_AddRefed<Promise> StorageBucketManager::Delete(const nsAString& aName,
                                                       ErrorResult& aRv) {
  RefPtr<Promise> promise = Promise::Create(mGlobal, aRv);
  if (NS_WARN_IF(aRv.Failed())) {
    return nullptr;
  }

  const NS_ConvertUTF16toUTF8 name(aName);
  if (!StorageBucketStore::IsValidName(name)) {
    promise->MaybeRejectWithTypeError("The bucket name is not valid");
    return promise.forget();
  }

  RunStorageBucketRequest(
      mGlobal, promise,
      [name = nsCString(name)](PQuotaChild& aActor,
                               const PrincipalInfo& aPrincipalInfo,
                               nsIPrincipal* aPrincipal) {
        return CompleteStorageBucketRequest(
            aActor.SendDeleteStorageBucket(aPrincipalInfo, name),
            [](const mozilla::ipc::BoolResponse& aResponse) {
              return aResponse.get_bool();
            },
            [](Promise* aPromise, const bool& aRemoved) {
              aPromise->MaybeResolveWithUndefined();
            },
            RejectWithUnknownError());
      });

  return promise.forget();
}

}  // namespace mozilla::dom
