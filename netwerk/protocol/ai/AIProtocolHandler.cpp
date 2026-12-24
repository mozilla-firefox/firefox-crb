/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "AIProtocolHandler.h"

#include "AIChromeURI.h"
#include "mozilla/BasePrincipal.h"
#include "mozilla/ClearOnShutdown.h"
#include "mozilla/StaticPrefs_fission.h"
#include "mozilla/StaticPrefs_network.h"
#include "mozilla/dom/CacheStorageBinding.h"
#include "mozilla/dom/CanonicalBrowsingContext.h"
#include "mozilla/dom/ContentParent.h"
#include "mozilla/dom/Promise.h"
#include "mozilla/dom/PromiseNativeHandler.h"
#include "mozilla/dom/RemoteType.h"
#include "mozilla/dom/Response.h"
#include "mozilla/dom/ScriptSettings.h"
#include "mozilla/dom/UnionTypes.h"
#include "mozilla/dom/cache/CacheStorage.h"
#include "mozilla/net/DocumentLoadListener.h"
#include "nsIAIChromeResolver.h"
#include "nsIGlobalObject.h"
#include "nsIURIMutator.h"
#include "nsIXULRuntime.h"
#include "nsServiceManagerUtils.h"
#include "xpcpublic.h"

namespace mozilla::net {

namespace {

constexpr auto kScheme = "ai"_ns;
constexpr auto kCacheName = u"ai"_ns;
constexpr auto kIndexPath = "/index.aitab"_ns;
constexpr auto kChromePath = "/_chrome/"_ns;
constexpr auto kChromeResolverContractID =
    "@mozilla.org/network/ai-chrome-resolver;1";
constexpr auto kDefaultContentType = "application/octet-stream"_ns;

bool IsValidURI(nsIURI* aURI) {
  if (!aURI || !aURI->SchemeIs("ai")) {
    return false;
  }

  nsAutoCString host;
  if (NS_FAILED(aURI->GetAsciiHost(host)) || host.IsEmpty()) {
    return false;
  }

  int32_t port;
  if (NS_FAILED(aURI->GetPort(&port)) || port != -1) {
    return false;
  }

  nsAutoCString userPass;
  return NS_SUCCEEDED(aURI->GetUserPass(userPass)) && userPass.IsEmpty();
}

bool IsAllowedRequest(nsIURI* aURI, nsILoadInfo* aLoadInfo) {
  return StaticPrefs::network_ai_scheme_enabled() && IsValidURI(aURI) &&
         !aLoadInfo->GetOriginAttributes().IsPrivateBrowsing();
}

// Only allows types that never give page script a document or a worker.
bool IsAllowedChromeLoad(nsILoadInfo* aLoadInfo) {
  switch (aLoadInfo->InternalContentPolicyType()) {
    case nsIContentPolicy::TYPE_INTERNAL_SCRIPT:
    case nsIContentPolicy::TYPE_INTERNAL_SCRIPT_PRELOAD:
    case nsIContentPolicy::TYPE_INTERNAL_MODULE:
    case nsIContentPolicy::TYPE_INTERNAL_MODULE_PRELOAD:
    case nsIContentPolicy::TYPE_INTERNAL_STYLESHEET:
    case nsIContentPolicy::TYPE_INTERNAL_STYLESHEET_PRELOAD:
    // CSS imported by a script, as moz-button.mjs does through moz-label.mjs.
    case nsIContentPolicy::TYPE_STYLESHEET:
    case nsIContentPolicy::TYPE_INTERNAL_IMAGE:
    case nsIContentPolicy::TYPE_INTERNAL_IMAGE_PRELOAD:
    case nsIContentPolicy::TYPE_IMAGESET:
    case nsIContentPolicy::TYPE_INTERNAL_IMAGESET_PRELOAD:
    case nsIContentPolicy::TYPE_FETCH:
    case nsIContentPolicy::TYPE_INTERNAL_FETCH_PRELOAD:
    // SVG references, such as <use>.
    case nsIContentPolicy::TYPE_INTERNAL_EXTERNAL_RESOURCE:
      return true;
    case nsIContentPolicy::TYPE_OTHER:
      // The Debugger fetches a source it has no text for.
      return aLoadInfo->GetIsInDevToolsContext();
    default:
      return false;
  }
}

// A content process opens the channel of a document again once the parent has
// started the navigation to it. The parent is still navigating the target
// browsing context to aURI when that request arrives.
bool IsOngoingNavigation(nsIURI* aURI, dom::ContentParent* aContentParent,
                         nsILoadInfo* aLoadInfo) {
  RefPtr<dom::CanonicalBrowsingContext> browsingContext =
      dom::CanonicalBrowsingContext::Get(
          aLoadInfo->GetTargetBrowsingContextID());
  if (!browsingContext ||
      !browsingContext->IsOwnedByProcess(aContentParent->ChildID())) {
    return false;
  }

  RefPtr<DocumentLoadListener> load = browsingContext->GetCurrentLoad();
  if (!load || !load->GetChannel()) {
    return false;
  }

  nsCOMPtr<nsIURI> uri;
  bool equals = false;
  return NS_SUCCEEDED(load->GetChannel()->GetURI(getter_AddRefs(uri))) && uri &&
         NS_SUCCEEDED(uri->EqualsExceptRef(aURI, &equals)) && equals;
}

// The Cache key of a resource: its URL without query and fragment, with the
// root of the origin mapped to the AITab document.
nsresult GetCacheKey(nsIURI* aURI, nsACString& aKey) {
  nsAutoCString filePath;
  MOZ_TRY(aURI->GetFilePath(filePath));
  if (filePath.EqualsLiteral("/")) {
    filePath = kIndexPath;
  }

  nsCOMPtr<nsIURI> key;
  MOZ_TRY(NS_MutateURI(aURI)
              .SetFilePath(filePath)
              .SetQuery(""_ns)
              .SetRef(""_ns)
              .Finalize(key));
  return key->GetSpec(aKey);
}

// Resolves with the body and content type of a Response. Rejects with
// NS_ERROR_FILE_NOT_FOUND for a Response without a body or a non-object such as
// null, and with NS_ERROR_UNEXPECTED for any other object.
class ResponseHandler final : public dom::PromiseNativeHandler {
 public:
  NS_DECL_ISUPPORTS

  explicit ResponseHandler(RemoteStreamPromise::Private* aPromise)
      : mPromise(aPromise) {}

  void ResolvedCallback(JSContext* aCx, JS::Handle<JS::Value> aValue,
                        ErrorResult& aRv) override {
    if (!aValue.isObject()) {
      mPromise->Reject(NS_ERROR_FILE_NOT_FOUND, __func__);
      return;
    }

    JS::Rooted<JSObject*> obj(aCx, &aValue.toObject());
    dom::Response* response = nullptr;
    if (NS_FAILED(UNWRAP_OBJECT(Response, &obj, response))) {
      mPromise->Reject(NS_ERROR_UNEXPECTED, __func__);
      return;
    }

    nsCOMPtr<nsIInputStream> stream;
    int64_t length = -1;
    response->GetBody(getter_AddRefs(stream), &length);
    if (!stream) {
      mPromise->Reject(NS_ERROR_FILE_NOT_FOUND, __func__);
      return;
    }

    nsAutoCString contentType;
    response->GetInternalHeaders()->Get("content-type"_ns, contentType,
                                        IgnoreErrors());
    if (contentType.IsEmpty()) {
      contentType = kDefaultContentType;
    }

    mPromise->Resolve(RemoteStreamInfo(stream, contentType, length), __func__);
  }

  void RejectedCallback(JSContext* aCx, JS::Handle<JS::Value> aValue,
                        ErrorResult& aRv) override {
    nsresult rv = dom::Promise::TryExtractNSResultFromRejectionValue(aValue);
    if (NS_SUCCEEDED(rv) || rv == NS_ERROR_DOM_NOT_NUMBER_ERR) {
      rv = NS_ERROR_FAILURE;
    }
    mPromise->Reject(rv, __func__);
  }

 private:
  ~ResponseHandler() { mPromise->Reject(NS_BINDING_ABORTED, __func__); }

  RefPtr<RemoteStreamPromise::Private> mPromise;
};

NS_IMPL_ISUPPORTS0(ResponseHandler)

RefPtr<RemoteStreamPromise> ReadFromCache(nsIURI* aURI) {
  nsAutoCString key;
  nsresult rv = GetCacheKey(aURI, key);
  if (NS_FAILED(rv)) {
    return RemoteStreamPromise::CreateAndReject(rv, __func__);
  }

  nsCOMPtr<nsIPrincipal> principal =
      BasePrincipal::CreateContentPrincipal(aURI, OriginAttributes());
  if (!principal) {
    return RemoteStreamPromise::CreateAndReject(NS_ERROR_FAILURE, __func__);
  }

  JSObject* scope = xpc::PrivilegedJunkScope();
  if (!scope) {
    return RemoteStreamPromise::CreateAndReject(NS_ERROR_FAILURE, __func__);
  }
  nsCOMPtr<nsIGlobalObject> global = xpc::NativeGlobal(scope);

  dom::AutoJSAPI jsapi;
  if (!jsapi.Init(global)) {
    return RemoteStreamPromise::CreateAndReject(NS_ERROR_FAILURE, __func__);
  }

  ErrorResult error;
  RefPtr<dom::cache::CacheStorage> storage =
      dom::cache::CacheStorage::CreateOnMainThread(
          dom::cache::CHROME_ONLY_NAMESPACE, global, principal,
          true /* force trusted origin */, error);
  if (error.Failed()) {
    return RemoteStreamPromise::CreateAndReject(error.StealNSResult(),
                                                __func__);
  }

  dom::RequestOrUTF8String request;
  request.SetAsUTF8String() = key;

  dom::MultiCacheQueryOptions options;
  options.mCacheName.Construct(kCacheName);

  RefPtr<dom::Promise> match =
      storage->Match(jsapi.cx(), request, options, error);
  if (error.Failed()) {
    return RemoteStreamPromise::CreateAndReject(error.StealNSResult(),
                                                __func__);
  }

  auto promise = MakeRefPtr<RemoteStreamPromise::Private>(__func__);
  match->AppendNativeHandler(new ResponseHandler(promise));
  return promise;
}

// Reads the packaged file nsIAIChromeResolver serves at aURI, a URL under
// kChromePath.
RefPtr<RemoteStreamPromise> ReadFromChrome(nsIURI* aURI) {
  nsAutoCString filePath;
  nsresult rv = aURI->GetFilePath(filePath);
  if (NS_FAILED(rv)) {
    return RemoteStreamPromise::CreateAndReject(rv, __func__);
  }

  nsCOMPtr<nsIAIChromeResolver> resolver =
      do_GetService(kChromeResolverContractID);
  // Applications without AITab pages have no resolver and serve nothing there.
  if (!resolver) {
    return RemoteStreamPromise::CreateAndReject(NS_ERROR_FILE_NOT_FOUND,
                                                __func__);
  }

  RefPtr<dom::Promise> resolved;
  rv = resolver->Resolve(Substring(filePath, kChromePath.Length()),
                         getter_AddRefs(resolved));
  if (NS_FAILED(rv)) {
    return RemoteStreamPromise::CreateAndReject(rv, __func__);
  }

  auto promise = MakeRefPtr<RemoteStreamPromise::Private>(__func__);
  resolved->AppendNativeHandler(new ResponseHandler(promise));
  return promise;
}

}  // namespace

StaticRefPtr<AIProtocolHandler> AIProtocolHandler::sSingleton;

NS_IMPL_ISUPPORTS(AIProtocolHandler, nsIProtocolHandler)

already_AddRefed<AIProtocolHandler> AIProtocolHandler::GetSingleton() {
  if (!sSingleton) {
    sSingleton = new AIProtocolHandler();
    ClearOnShutdown(&sSingleton);
  }
  return do_AddRef(sSingleton);
}

NS_IMETHODIMP
AIProtocolHandler::GetScheme(nsACString& aScheme) {
  aScheme = kScheme;
  return NS_OK;
}

NS_IMETHODIMP
AIProtocolHandler::AllowPort(int32_t aPort, const char* aScheme,
                             bool* aRetVal) {
  *aRetVal = false;
  return NS_OK;
}

NS_IMETHODIMP
AIProtocolHandler::NewChannel(nsIURI* aURI, nsILoadInfo* aLoadInfo,
                              nsIChannel** aRetVal) {
  NS_ENSURE_ARG_POINTER(aURI);
  NS_ENSURE_ARG_POINTER(aLoadInfo);

  if (!IsAllowedRequest(aURI, aLoadInfo)) {
    return NS_ERROR_DOM_BAD_URI;
  }

  RefPtr<RemoteStreamGetter> getter = new RemoteStreamGetter(aURI, aLoadInfo);
  nsCOMPtr<nsIChannel> channel = NS_NewSimpleChannel(
      aURI, aLoadInfo, getter.get(),
      [](nsIStreamListener* aListener, nsIChannel* aChannel,
         RemoteStreamGetter* aGetter) -> RequestOrReason {
        if (IsNeckoChild()) {
          return aGetter->GetAsync(aListener, aChannel,
                                   &NeckoChild::SendGetAIStream);
        }

        nsCOMPtr<nsIURI> uri;
        MOZ_TRY(aChannel->GetURI(getter_AddRefs(uri)));
        nsCOMPtr<nsILoadInfo> loadInfo = aChannel->LoadInfo();
        RefPtr<RemoteStreamPromise> promise = NewStream(uri, loadInfo);
        return aGetter->GetAsync(aListener, aChannel, promise);
      });
  channel.forget(aRetVal);
  return NS_OK;
}

// static
RefPtr<RemoteStreamPromise> AIProtocolHandler::NewStream(
    nsIURI* aURI, nsILoadInfo* aLoadInfo) {
  MOZ_ASSERT(XRE_IsParentProcess());
  MOZ_ASSERT(NS_IsMainThread());

  if (!aLoadInfo || !IsAllowedRequest(aURI, aLoadInfo)) {
    return RemoteStreamPromise::CreateAndReject(NS_ERROR_DOM_BAD_URI, __func__);
  }

  // Checked before the Cache, so content stored at a /_chrome/ URL is never
  // served in place of a packaged chrome file.
  if (IsAIChromeURI(aURI)) {
    // Packaged files load into a page, but never as a page, so page script
    // never controls a document with a /_chrome/ URL. XHR is refused because it
    // can return one.
    if (!IsAllowedChromeLoad(aLoadInfo)) {
      return RemoteStreamPromise::CreateAndReject(NS_ERROR_DOM_BAD_URI,
                                                  __func__);
    }
    return ReadFromChrome(aURI);
  }

  return ReadFromCache(aURI);
}

bool IsAIChromeURI(nsIURI* aURI) {
  nsAutoCString filePath;
  return aURI && aURI->SchemeIs("ai") &&
         NS_SUCCEEDED(aURI->GetFilePath(filePath)) &&
         StringBeginsWith(filePath, kChromePath);
}

// static
bool AIProtocolHandler::CanBeLoadedBy(nsIURI* aURI,
                                      dom::ContentParent* aContentParent,
                                      nsILoadInfo* aLoadInfo) {
  MOZ_ASSERT(aContentParent);

  const dom::RemoteType& remoteType = aContentParent->GetRemoteType();
  if (!IsValidURI(aURI) || remoteType.IsPrivateBrowsing()) {
    return false;
  }

  // Without Fission, or with a strategy other than IsolateEverything, ai:
  // documents share a web process like any site which is not isolated.
  // Documents are accepted while the parent is navigating to them, and other
  // loads when their loading principal is same-origin with the URI.
  if (!FissionAutostart() ||
      StaticPrefs::fission_webContentIsolationStrategy() != 1) {
    if (!remoteType.IsSharedWeb()) {
      return false;
    }

    ExtContentPolicyType type = aLoadInfo->GetExternalContentPolicyType();
    if (type == ExtContentPolicy::TYPE_DOCUMENT ||
        type == ExtContentPolicy::TYPE_SUBDOCUMENT) {
      return IsOngoingNavigation(aURI, aContentParent, aLoadInfo);
    }

    nsIPrincipal* loadingPrincipal = aLoadInfo->GetLoadingPrincipal();
    bool isSameOrigin = false;
    return loadingPrincipal && loadingPrincipal->GetIsContentPrincipal() &&
           NS_SUCCEEDED(loadingPrincipal->IsSameOrigin(aURI, &isSameOrigin)) &&
           isSameOrigin;
  }

  if (!remoteType.IsIsolatedWeb()) {
    return false;
  }

  nsCOMPtr<nsIPrincipal> principal =
      BasePrincipal::CreateContentPrincipal(aURI, OriginAttributes());
  nsAutoCString siteOrigin;
  if (!principal || NS_FAILED(principal->GetSiteOriginNoSuffix(siteOrigin))) {
    return false;
  }

  return remoteType.OriginNoSuffix() == siteOrigin;
}

}  // namespace mozilla::net
