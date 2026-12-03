/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/extensions/WebRequestResults.h"

#include "js/Conversions.h"
#include "js/PropertyAndElement.h"
#include "jsapi.h"
#include "mozilla/ErrorNames.h"
#include "mozilla/ProfilerMarkers.h"
#include "mozilla/extensions/ChannelWrapper.h"
#include "mozilla/extensions/WebExtensionPolicy.h"
#include "nsContentUtils.h"
#include "nsIContentPolicy.h"
#include "nsIHttpHeaderVisitor.h"
#include "nsIWritablePropertyBag2.h"
#include "nsIHttpChannel.h"
#include "nsIWritablePropertyBag.h"
#include "nsNetUtil.h"
#include "nsPrintfCString.h"

namespace mozilla::extensions {

static bool GetTruthy(JSContext* aCx, JS::Handle<JSObject*> aObj,
                      const char* aName, JS::MutableHandle<JS::Value> aValue,
                      bool* aTruthy) {
  if (!JS_GetProperty(aCx, aObj, aName, aValue)) {
    return false;
  }
  *aTruthy = JS::ToBoolean(aValue);
  return true;
}

bool ParseBlockingResult(JSContext* aCx, JS::Handle<JS::Value> aResult,
                         WebRequestBlockingResult& aOut) {
  if (!aResult.isObject()) {
    return true;
  }
  JS::Rooted<JSObject*> obj(aCx, &aResult.toObject());
  JS::Rooted<JS::Value> value(aCx);
  bool truthy = false;
  if (!GetTruthy(aCx, obj, "cancel", &value, &aOut.mCancel) ||
      !GetTruthy(aCx, obj, "upgradeToSecure", &value, &aOut.mUpgradeToSecure) ||
      !GetTruthy(aCx, obj, "redirectUrl", &value, &truthy)) {
    return false;
  }
  if (truthy) {
    JS::Rooted<JSString*> str(aCx, JS::ToString(aCx, value));
    if (!str || !AssignJSString(aCx, aOut.mRedirectUrl, str)) {
      return false;
    }
  }
  return true;
}

// URI schemes that service workers are allowed to load scripts from (any
// other scheme is not allowed by the specs and it is not expected by the
// service workers internals neither, which would likely trigger unexpected
// behaviors).
static bool IsAllowedServiceWorkerScheme(nsIURI* aURI) {
  return aURI->SchemeIs("https") || aURI->SchemeIs("http") ||
         aURI->SchemeIs("moz-extension");
}

// Like verifyRedirect in WebRequest.sys.mjs. Returns the error, or an empty
// string.
static nsCString RedirectError(nsIHttpChannel* aChannel, nsIURI* aRedirectURI,
                               const nsACString& aFinalURL,
                               const nsACString& aAddonId) {
  nsCOMPtr<nsIChannel> channel = aChannel;
  if (!ChannelWrapper::IsServiceWorkerScript(channel)) {
    return ""_ns;
  }
  nsAutoCString spec;
  (void)aRedirectURI->GetSpec(spec);
  nsCOMPtr<nsILoadInfo> loadInfo = aChannel->LoadInfo();
  nsContentPolicyType type = loadInfo->InternalContentPolicyType();
  if (type == nsIContentPolicy::TYPE_INTERNAL_SERVICE_WORKER) {
    return nsPrintfCString(
        "Error: Invalid redirectUrl %s on service worker main script %s "
        "requested by %s",
        spec.get(), PromiseFlatCString(aFinalURL).get(),
        PromiseFlatCString(aAddonId).get());
  }
  if ((type == nsIContentPolicy::TYPE_INTERNAL_WORKER_IMPORT_SCRIPTS ||
       type == nsIContentPolicy::TYPE_INTERNAL_WORKER_STATIC_MODULE) &&
      !IsAllowedServiceWorkerScheme(aRedirectURI)) {
    return nsPrintfCString(
        "Error: Invalid redirectUrl %s on service worker imported script %s "
        "requested by %s",
        spec.get(), PromiseFlatCString(aFinalURL).get(),
        PromiseFlatCString(aAddonId).get());
  }
  return ""_ns;
}

static void SetExtensionProperty(nsIHttpChannel* aChannel,
                                 const nsAString& aName,
                                 const WebExtensionPolicyCore* aPolicy) {
  if (!aPolicy) {
    return;
  }
  if (nsCOMPtr<nsIWritablePropertyBag2> props = do_QueryInterface(aChannel)) {
    (void)props->SetPropertyAsAString(aName,
                                      nsDependentAtomString(aPolicy->Id()));
  }
}

namespace {
class HeaderNames final : public nsIHttpHeaderVisitor {
 public:
  NS_DECL_ISUPPORTS
  NS_IMETHOD VisitHeader(const nsACString& aHeader,
                         const nsACString& aValue) override {
    if (!mNames.IsEmpty()) {
      mNames.Append(',');
    }
    mNames.Append(aHeader);
    return NS_OK;
  }
  nsCString mNames;

 private:
  ~HeaderNames() = default;
};
NS_IMPL_ISUPPORTS(HeaderNames, nsIHttpHeaderVisitor)
}  // namespace

// To pass CORS checks, pretend that the response of the redirected request
// allows the triggering origin to access it.
static void AllowCORSForRedirect(nsIHttpChannel* aChannel) {
  nsAutoCString origin;
  if (NS_FAILED(aChannel->GetRequestHeader("Origin"_ns, origin)) ||
      origin.IsEmpty()) {
    return;
  }
  auto set = [&](const nsACString& aName, const nsACString& aValue) {
    (void)aChannel->SetResponseHeader(aName, aValue, false);
  };
  set("Access-Control-Allow-Origin"_ns, origin);
  set("Access-Control-Allow-Credentials"_ns, "true"_ns);

  // Compute an arbitrary 'Access-Control-Allow-Headers' for the internal
  // redirect.
  RefPtr<HeaderNames> names = new HeaderNames();
  (void)aChannel->VisitRequestHeaders(names);
  set("Access-Control-Allow-Headers"_ns, names->mNames);

  nsAutoCString method;
  (void)aChannel->GetRequestMethod(method);
  set("Access-Control-Allow-Methods"_ns, method);
}

WebRequestResultOutcome ApplyBlockingResult(
    nsIHttpChannel* aChannel, WebRequestEvent aEvent,
    const WebRequestBlockingResult& aResult,
    const WebExtensionPolicyCore* aPolicy, const nsACString& aAddonId,
    const std::function<void()>& aOnCanceled) {
  const char* eventName = WebRequestEventName(aEvent);
  WebRequestInfo info(aChannel);
  NS_ConvertUTF16toUTF8 finalURL(info.FinalURL().Spec());
  uint64_t requestId = WebRequestInfo::RequestIdFor(aChannel);

  if (aResult.mCancel) {
    nsCOMPtr<nsILoadInfo> loadInfo = aChannel->LoadInfo();
    loadInfo->SetRequestBlockingReason(
        nsILoadInfo::BLOCKING_REASON_EXTENSION_WEBREQUEST);
    (void)aChannel->Cancel(NS_ERROR_ABORT);
    aOnCanceled();
    PROFILER_MARKER_TEXT(
        "Extension Canceled", NETWORK, {},
        nsPrintfCString("%s %s canceled by %s (chanId: %" PRIu64 ")", eventName,
                        finalURL.get(), PromiseFlatCString(aAddonId).get(),
                        requestId));
    SetExtensionProperty(aChannel, u"cancelledByExtension"_ns, aPolicy);
    return WebRequestResultOutcome::Canceled;
  }

  if (!aResult.mRedirectUrl.IsEmpty()) {
    nsCOMPtr<nsIURI> uri;
    nsresult rv = NS_NewURI(getter_AddRefs(uri), aResult.mRedirectUrl);
    nsCString error;
    if (NS_FAILED(rv)) {
      error = WebRequestErrorName(rv);
    } else {
      error = RedirectError(aChannel, uri, finalURL, aAddonId);
      if (error.IsEmpty()) {
        rv = aChannel->RedirectTo(uri);
        if (NS_FAILED(rv)) {
          error = WebRequestErrorName(rv);
        }
      }
    }
    if (!error.IsEmpty()) {
      LogWebRequestError(error);
    } else {
      PROFILER_MARKER_TEXT(
          "Extension Redirected", NETWORK, {},
          nsPrintfCString("%s %s redirected to %s by %s (chanId: %" PRIu64 ")",
                          eventName, finalURL.get(), aResult.mRedirectUrl.get(),
                          PromiseFlatCString(aAddonId).get(), requestId));
      SetExtensionProperty(aChannel, u"redirectedByExtension"_ns, aPolicy);
      // Web Extensions using the WebRequest API are allowed to redirect a
      // channel to a data: URI, hence we mark the channel to let the redirect
      // blocker know. Please note that this marking needs to happen after
      // RedirectTo() is called because the channel's RedirectTo()
      // implementation explicitly drops the flag to avoid additional
      // redirects not caused by the Web Extension.
      nsCOMPtr<nsILoadInfo> loadInfo = aChannel->LoadInfo();
      loadInfo->SetAllowInsecureRedirectToDataURI(true);
      AllowCORSForRedirect(aChannel);
      return WebRequestResultOutcome::Redirected;
    }
  }

  if (aResult.mUpgradeToSecure && aEvent == WebRequestEvent::BeforeRequest) {
    nsresult rv = aChannel->UpgradeToSecure();
    if (NS_FAILED(rv)) {
      LogWebRequestError(WebRequestErrorName(rv));
    }
  }
  return WebRequestResultOutcome::Continue;
}

}  // namespace mozilla::extensions
