/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "MozAIProtocolHandler.h"

#include "mozilla/BasePrincipal.h"
#include "mozilla/ClearOnShutdown.h"
#include "mozilla/StaticPrefs_fission.h"
#include "mozilla/StaticPrefs_network.h"
#include "mozilla/dom/CacheStorageBinding.h"
#include "mozilla/dom/Promise.h"
#include "mozilla/dom/PromiseNativeHandler.h"
#include "mozilla/dom/RemoteType.h"
#include "mozilla/dom/Response.h"
#include "mozilla/dom/ScriptSettings.h"
#include "mozilla/dom/UnionTypes.h"
#include "mozilla/dom/cache/CacheStorage.h"
#include "nsIURIMutator.h"
#include "nsIXULRuntime.h"
#include "xpcpublic.h"

namespace mozilla::net {

namespace {

constexpr auto kScheme = "moz-ai"_ns;
constexpr auto kCacheName = u"mozai"_ns;
constexpr auto kIndexPath = "/index.aitab"_ns;
constexpr auto kDefaultContentType = "application/octet-stream"_ns;

bool IsValidURI(nsIURI* aURI) {
  if (!aURI || !aURI->SchemeIs("moz-ai")) {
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
  return StaticPrefs::network_mozai_enabled() && IsValidURI(aURI) &&
         !aLoadInfo->GetOriginAttributes().IsPrivateBrowsing();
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

class CacheMatchHandler final : public dom::PromiseNativeHandler {
 public:
  NS_DECL_ISUPPORTS

  explicit CacheMatchHandler(RemoteStreamPromise::Private* aPromise)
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
  ~CacheMatchHandler() { mPromise->Reject(NS_BINDING_ABORTED, __func__); }

  RefPtr<RemoteStreamPromise::Private> mPromise;
};

NS_IMPL_ISUPPORTS0(CacheMatchHandler)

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
  dom::AutoJSAPI jsapi;
  if (!scope || !jsapi.Init(scope)) {
    return RemoteStreamPromise::CreateAndReject(NS_ERROR_FAILURE, __func__);
  }

  ErrorResult error;
  RefPtr<dom::cache::CacheStorage> storage =
      dom::cache::CacheStorage::CreateOnMainThread(
          dom::cache::CHROME_ONLY_NAMESPACE, xpc::NativeGlobal(scope),
          principal, true /* force trusted origin */, error);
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
  match->AppendNativeHandler(new CacheMatchHandler(promise));
  return promise;
}

}  // namespace

StaticRefPtr<MozAIProtocolHandler> MozAIProtocolHandler::sSingleton;

NS_IMPL_ISUPPORTS(MozAIProtocolHandler, nsIProtocolHandler)

already_AddRefed<MozAIProtocolHandler> MozAIProtocolHandler::GetSingleton() {
  if (!sSingleton) {
    sSingleton = new MozAIProtocolHandler();
    ClearOnShutdown(&sSingleton);
  }
  return do_AddRef(sSingleton);
}

NS_IMETHODIMP
MozAIProtocolHandler::GetScheme(nsACString& aScheme) {
  aScheme = kScheme;
  return NS_OK;
}

NS_IMETHODIMP
MozAIProtocolHandler::AllowPort(int32_t aPort, const char* aScheme,
                                bool* aRetVal) {
  *aRetVal = false;
  return NS_OK;
}

NS_IMETHODIMP
MozAIProtocolHandler::NewChannel(nsIURI* aURI, nsILoadInfo* aLoadInfo,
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
                                   &NeckoChild::SendGetMozAIStream);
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
RefPtr<RemoteStreamPromise> MozAIProtocolHandler::NewStream(
    nsIURI* aURI, nsILoadInfo* aLoadInfo) {
  MOZ_ASSERT(XRE_IsParentProcess());
  MOZ_ASSERT(NS_IsMainThread());

  if (!aLoadInfo || !IsAllowedRequest(aURI, aLoadInfo)) {
    return RemoteStreamPromise::CreateAndReject(NS_ERROR_DOM_BAD_URI, __func__);
  }

  return ReadFromCache(aURI);
}

// static
bool MozAIProtocolHandler::CanBeLoadedBy(nsIURI* aURI,
                                         const dom::RemoteType& aRemoteType,
                                         nsILoadInfo* aLoadInfo) {
  if (!IsValidURI(aURI) || aRemoteType.IsPrivateBrowsing()) {
    return false;
  }

  // Without Fission, or with a strategy other than IsolateEverything, moz-ai:
  // documents share a web process like any site which is not isolated, and
  // only the principal of the load can be checked.
  if (!FissionAutostart() ||
      StaticPrefs::fission_webContentIsolationStrategy() != 1) {
    if (!aRemoteType.IsSharedWeb()) {
      return false;
    }

    nsIPrincipal* loadingPrincipal = aLoadInfo->GetLoadingPrincipal();
    bool isSameOrigin = false;
    return loadingPrincipal && loadingPrincipal->GetIsContentPrincipal() &&
           NS_SUCCEEDED(loadingPrincipal->IsSameOrigin(aURI, &isSameOrigin)) &&
           isSameOrigin;
  }

  if (!aRemoteType.IsIsolatedWeb()) {
    return false;
  }

  nsCOMPtr<nsIPrincipal> principal =
      BasePrincipal::CreateContentPrincipal(aURI, OriginAttributes());
  nsAutoCString siteOrigin;
  if (!principal || NS_FAILED(principal->GetSiteOriginNoSuffix(siteOrigin))) {
    return false;
  }

  return aRemoteType.OriginNoSuffix() == siteOrigin;
}

}  // namespace mozilla::net
