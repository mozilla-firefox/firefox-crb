/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/extensions/WebRequestInfo.h"

#include <algorithm>

#include "mozilla/BasePrincipal.h"
#include "mozilla/ErrorNames.h"
#include "nsContentUtils.h"
#include "mozilla/dom/WebExtensionPolicyBinding.h"
#include "mozilla/extensions/WebExtensionPolicy.h"
#include "mozIThirdPartyUtil.h"
#include "mozilla/Try.h"
#include "nsIClassOfService.h"
#include "nsIClassifiedChannel.h"
#include "prtime.h"
#include "nsIHttpChannel.h"
#include "nsIHttpChannelInternal.h"
#include "nsIHttpHeaderVisitor.h"
#include "nsINestedURI.h"
#include "nsIProxiedChannel.h"
#include "nsIProxyInfo.h"
#include "nsIWritablePropertyBag2.h"
#include "mozilla/Atomics.h"
#include "nsPrintfCString.h"
#include "nsIPrincipal.h"
#include "nsNetUtil.h"

namespace mozilla::extensions {

using dom::MozContentPolicyType;
using dom::MozUrlClassificationFlags;

using CF = nsIClassifiedChannel::ClassificationFlags;
using MUC = MozUrlClassificationFlags;

namespace {
struct ClassificationStruct {
  uint32_t mFlag;
  MozUrlClassificationFlags mValue;
};
}  // namespace

static const ClassificationStruct classificationArray[] = {
    {CF::CLASSIFIED_FINGERPRINTING, MUC::Fingerprinting},
    {CF::CLASSIFIED_FINGERPRINTING_CONTENT, MUC::Fingerprinting_content},
    {CF::CLASSIFIED_CRYPTOMINING, MUC::Cryptomining},
    {CF::CLASSIFIED_CRYPTOMINING_CONTENT, MUC::Cryptomining_content},
    {CF::CLASSIFIED_EMAILTRACKING, MUC::Emailtracking},
    {CF::CLASSIFIED_EMAILTRACKING_CONTENT, MUC::Emailtracking_content},
    {CF::CLASSIFIED_TRACKING, MUC::Tracking},
    {CF::CLASSIFIED_TRACKING_AD, MUC::Tracking_ad},
    {CF::CLASSIFIED_TRACKING_ANALYTICS, MUC::Tracking_analytics},
    {CF::CLASSIFIED_TRACKING_SOCIAL, MUC::Tracking_social},
    {CF::CLASSIFIED_TRACKING_CONTENT, MUC::Tracking_content},
    {CF::CLASSIFIED_SOCIALTRACKING, MUC::Socialtracking},
    {CF::CLASSIFIED_SOCIALTRACKING_FACEBOOK, MUC::Socialtracking_facebook},
    {CF::CLASSIFIED_SOCIALTRACKING_LINKEDIN, MUC::Socialtracking_linkedin},
    {CF::CLASSIFIED_SOCIALTRACKING_TWITTER, MUC::Socialtracking_twitter},
    {CF::CLASSIFIED_ANY_BASIC_TRACKING, MUC::Any_basic_tracking},
    {CF::CLASSIFIED_ANY_STRICT_TRACKING, MUC::Any_strict_tracking},
    {CF::CLASSIFIED_ANY_SOCIAL_TRACKING, MUC::Any_social_tracking},
    {CF::CLASSIFIED_CONSENTMANAGER, MUC::Consentmanager},
    {CF::CLASSIFIED_ANTIFRAUD, MUC::Antifraud}};

MozContentPolicyType ContentPolicyTypeFor(ExtContentPolicyType aType) {
  // Note: Please keep this function in sync with the external types in
  // nsIContentPolicy.idl
  switch (aType) {
    case ExtContentPolicy::TYPE_DOCUMENT:
      return MozContentPolicyType::Main_frame;
    case ExtContentPolicy::TYPE_SUBDOCUMENT:
      return MozContentPolicyType::Sub_frame;
    case ExtContentPolicy::TYPE_STYLESHEET:
      return MozContentPolicyType::Stylesheet;
    case ExtContentPolicy::TYPE_SCRIPT:
      return MozContentPolicyType::Script;
    case ExtContentPolicy::TYPE_IMAGE:
      return MozContentPolicyType::Image;
    case ExtContentPolicy::TYPE_OBJECT:
      return MozContentPolicyType::Object;
    case ExtContentPolicy::TYPE_XMLHTTPREQUEST:
      return MozContentPolicyType::Xmlhttprequest;
    // TYPE_FETCH returns xmlhttprequest for cross-browser compatibility.
    case ExtContentPolicy::TYPE_FETCH:
      return MozContentPolicyType::Xmlhttprequest;
    case ExtContentPolicy::TYPE_XSLT:
      return MozContentPolicyType::Xslt;
    case ExtContentPolicy::TYPE_PING:
      return MozContentPolicyType::Ping;
    case ExtContentPolicy::TYPE_BEACON:
      return MozContentPolicyType::Beacon;
    case ExtContentPolicy::TYPE_DTD:
      return MozContentPolicyType::Xml_dtd;
    case ExtContentPolicy::TYPE_FONT:
    case ExtContentPolicy::TYPE_UA_FONT:
      return MozContentPolicyType::Font;
    case ExtContentPolicy::TYPE_MEDIA:
      return MozContentPolicyType::Media;
    case ExtContentPolicy::TYPE_WEBSOCKET:
      return MozContentPolicyType::Websocket;
    case ExtContentPolicy::TYPE_CSP_REPORT:
      return MozContentPolicyType::Csp_report;
    case ExtContentPolicy::TYPE_IMAGESET:
      return MozContentPolicyType::Imageset;
    case ExtContentPolicy::TYPE_WEB_MANIFEST:
      return MozContentPolicyType::Web_manifest;
    case ExtContentPolicy::TYPE_SPECULATIVE:
      return MozContentPolicyType::Speculative;
    case ExtContentPolicy::TYPE_JSON:
      return MozContentPolicyType::Json;
    case ExtContentPolicy::TYPE_TEXT:
    case ExtContentPolicy::TYPE_PROXIED_WEBRTC_MEDIA:
    case ExtContentPolicy::TYPE_INVALID:
    case ExtContentPolicy::TYPE_OTHER:
    case ExtContentPolicy::TYPE_SAVEAS_DOWNLOAD:
    case ExtContentPolicy::TYPE_WEB_TRANSPORT:
    case ExtContentPolicy::TYPE_WEB_IDENTITY:
      break;
      // Do not add default: so that compilers can catch the missing case.
  }
  return MozContentPolicyType::Other;
}

static already_AddRefed<nsIURI> PrincipalURI(nsIPrincipal* aPrincipal) {
  nsCOMPtr<nsIURI> uri;
  if (aPrincipal && aPrincipal->GetIsContentPrincipal()) {
    (void)BasePrincipal::Cast(aPrincipal)->GetURI(getter_AddRefs(uri));
  }
  return uri.forget();
}

void LogWebRequestError(const nsAString& aMessage) {
  nsContentUtils::LogSimpleConsoleError(aMessage, "extension"_ns, false, true);
}

void LogWebRequestError(const nsACString& aMessage) {
  LogWebRequestError(NS_ConvertUTF8toUTF16(aMessage));
}

nsCString WebRequestErrorName(nsresult aRv) {
  nsAutoCString name;
  GetErrorName(aRv, name);
  return std::move(name);
}

static const char* const kEventNames[] = {
    "onBeforeRequest",   "onBeforeSendHeaders", "onSendHeaders",
    "onHeadersReceived", "onAuthRequired",      "onBeforeRedirect",
    "onResponseStarted", "onCompleted",         "onErrorOccurred"};

Maybe<WebRequestEvent> WebRequestEventFromName(const nsACString& aName) {
  for (size_t i = 0; i < std::size(kEventNames); i++) {
    if (aName.EqualsASCII(kEventNames[i])) {
      return Some(WebRequestEvent(i));
    }
  }
  return Nothing();
}

const char* WebRequestEventName(WebRequestEvent aEvent) {
  return kEventNames[size_t(aEvent)];
}

static constexpr auto kRequestIdProp = u"webRequest.requestId"_ns;
static constexpr auto kFromCacheProp = u"webRequest.fromCache"_ns;
static constexpr auto kContentTypeProp = u"webRequest.contentType"_ns;

/* static */
uint64_t WebRequestInfo::RequestIdFor(nsIChannel* aChannel) {
  static Atomic<uint64_t> sNextId{1};
  nsCOMPtr<nsIWritablePropertyBag2> props = do_QueryInterface(aChannel);
  uint64_t id = 0;
  if (props && NS_SUCCEEDED(props->GetPropertyAsUint64(kRequestIdProp, &id)) &&
      id) {
    return id;
  }
  id = ++sNextId;
  if (props) {
    (void)props->SetPropertyAsUint64(kRequestIdProp, id);
  }
  return id;
}

/* static */
bool WebRequestInfo::FromCache(nsIChannel* aChannel) {
  bool fromCache = false;
  nsCOMPtr<nsIPropertyBag2> props = do_QueryInterface(aChannel);
  if (!props ||
      NS_FAILED(props->GetPropertyAsBool(kFromCacheProp, &fromCache))) {
    return false;
  }
  return fromCache;
}

/* static */
void WebRequestInfo::SetFromCache(nsIChannel* aChannel, bool aFromCache) {
  if (nsCOMPtr<nsIWritablePropertyBag2> props = do_QueryInterface(aChannel)) {
    (void)props->SetPropertyAsBool(kFromCacheProp, aFromCache);
  }
}

/* static */
void WebRequestInfo::GetOverriddenContentType(nsIChannel* aChannel,
                                              nsACString& aValue) {
  aValue.SetIsVoid(true);
  nsCOMPtr<nsIPropertyBag2> props = do_QueryInterface(aChannel);
  if (props &&
      NS_FAILED(props->GetPropertyAsACString(kContentTypeProp, aValue))) {
    aValue.SetIsVoid(true);
  }
}

/* static */
void WebRequestInfo::SetOverriddenContentType(nsIChannel* aChannel,
                                              const nsACString& aValue) {
  if (nsCOMPtr<nsIWritablePropertyBag2> props = do_QueryInterface(aChannel)) {
    (void)props->SetPropertyAsACString(kContentTypeProp, aValue);
  }
}

/* static */
nsresult WebRequestInfo::SetResponseHeader(nsIHttpChannel* aChannel,
                                           const nsACString& aName,
                                           const nsACString& aValue,
                                           bool aMerge) {
  if (aName.LowerCaseEqualsLiteral("content-type")) {
    nsresult rv = aChannel->SetContentType(aValue);
    if (NS_SUCCEEDED(rv)) {
      SetOverriddenContentType(aChannel, aValue);
    }
    return rv;
  }
  return aChannel->SetResponseHeader(aName, aValue, aMerge);
}

WebRequestInfo::WebRequestInfo(nsIChannel* aChannel)
    : mChannel(aChannel),
      mHttpChannel(do_QueryInterface(aChannel)),
      mLoadInfo(aChannel->LoadInfo()) {}

void WebRequestInfo::GetMethod(nsACString& aRetVal) const {
  if (mHttpChannel) {
    (void)mHttpChannel->GetRequestMethod(aRetVal);
  }
}

uint32_t WebRequestInfo::StatusCode() const {
  uint32_t result = 0;
  if (mHttpChannel) {
    (void)mHttpChannel->GetResponseStatus(&result);
  }
  return result;
}

void WebRequestInfo::GetStatusLine(nsACString& aRetVal) const {
  nsCOMPtr<nsIHttpChannelInternal> internal = do_QueryInterface(mHttpChannel);
  if (!internal) {
    return;
  }
  nsAutoCString statusText;
  uint32_t major, minor, status;
  if (NS_FAILED(mHttpChannel->GetResponseStatus(&status)) ||
      NS_FAILED(mHttpChannel->GetResponseStatusText(statusText)) ||
      NS_FAILED(internal->GetResponseVersion(&major, &minor))) {
    return;
  }
  aRetVal = nsPrintfCString("HTTP/%u.%u %u %s", major, minor, status,
                            statusText.get());
}

uint64_t WebRequestInfo::ResponseSize() const {
  uint64_t result = 0;
  if (mHttpChannel) {
    (void)mHttpChannel->GetTransferSize(&result);
  }
  return result;
}

uint64_t WebRequestInfo::RequestSize() const {
  uint64_t result = 0;
  if (mHttpChannel) {
    (void)mHttpChannel->GetRequestSize(&result);
  }
  return result;
}

namespace {
class MOZ_STACK_CLASS HeaderVisitor final : public nsIHttpHeaderVisitor {
 public:
  NS_DECL_NSIHTTPHEADERVISITOR

  HeaderVisitor(nsTArray<dom::MozHTTPHeader>& aHeaders,
                const nsACString& aContentTypeHdr)
      : mHeaders(aHeaders), mContentTypeHdr(aContentTypeHdr) {}

  NS_IMETHOD QueryInterface(REFNSIID aIID, void** aInstancePtr) override;

  // Stub AddRef/Release since this is a stack class.
  NS_IMETHOD_(MozExternalRefCountType) AddRef(void) override {
    return ++mRefCnt;
  }

  NS_IMETHOD_(MozExternalRefCountType) Release(void) override {
    return --mRefCnt;
  }

  virtual ~HeaderVisitor() { MOZ_DIAGNOSTIC_ASSERT(mRefCnt == 0); }

 private:
  nsTArray<dom::MozHTTPHeader>& mHeaders;
  const nsCString mContentTypeHdr;

  nsrefcnt mRefCnt = 0;
};

NS_IMETHODIMP
HeaderVisitor::VisitHeader(const nsACString& aHeader,
                           const nsACString& aValue) {
  auto dict = mHeaders.AppendElement(fallible);
  if (!dict) {
    return NS_ERROR_OUT_OF_MEMORY;
  }
  dict->mName = aHeader;

  if (!mContentTypeHdr.IsVoid() &&
      aHeader.LowerCaseEqualsLiteral("content-type")) {
    dict->mValue = mContentTypeHdr;
  } else {
    dict->mValue = aValue;
  }

  return NS_OK;
}

NS_IMPL_QUERY_INTERFACE(HeaderVisitor, nsIHttpHeaderVisitor)
}  // namespace

nsresult WebRequestInfo::GetRequestHeaders(
    nsTArray<dom::MozHTTPHeader>& aRetVal) const {
  if (!mHttpChannel) {
    return NS_ERROR_UNEXPECTED;
  }
  HeaderVisitor visitor(aRetVal, VoidCString());
  return mHttpChannel->VisitRequestHeaders(&visitor);
}

nsresult WebRequestInfo::GetResponseHeaders(
    nsTArray<dom::MozHTTPHeader>& aRetVal) const {
  if (!mHttpChannel) {
    return NS_ERROR_UNEXPECTED;
  }
  nsAutoCString contentType;
  GetOverriddenContentType(mHttpChannel, contentType);
  HeaderVisitor visitor(aRetVal, contentType);
  return mHttpChannel->VisitResponseHeaders(&visitor);
}

void WebRequestInfo::GetRemoteAddress(nsACString& aRetVal) const {
  aRetVal.SetIsVoid(true);
  if (nsCOMPtr<nsIHttpChannelInternal> internal = do_QueryInterface(mChannel)) {
    (void)internal->GetRemoteAddress(aRetVal);
  }
}

static nsresult FillProxyInfo(dom::MozProxyInfo& aDict,
                              nsIProxyInfo* aProxyInfo) {
  MOZ_TRY(aProxyInfo->GetHost(aDict.mHost));
  MOZ_TRY(aProxyInfo->GetPort(&aDict.mPort));
  MOZ_TRY(aProxyInfo->GetType(aDict.mType));
  MOZ_TRY(aProxyInfo->GetUsername(aDict.mUsername));
  MOZ_TRY(
      aProxyInfo->GetProxyAuthorizationHeader(aDict.mProxyAuthorizationHeader));
  MOZ_TRY(aProxyInfo->GetConnectionIsolationKey(aDict.mConnectionIsolationKey));
  MOZ_TRY(aProxyInfo->GetFailoverTimeout(&aDict.mFailoverTimeout.Construct()));

  uint32_t flags;
  MOZ_TRY(aProxyInfo->GetFlags(&flags));
  aDict.mProxyDNS = flags & nsIProxyInfo::TRANSPARENT_PROXY_RESOLVES_HOST;

  return NS_OK;
}

nsresult WebRequestInfo::GetProxyInfo(
    dom::Nullable<dom::MozProxyInfo>& aRetVal) const {
  nsCOMPtr<nsIProxyInfo> proxyInfo;
  if (nsCOMPtr<nsIProxiedChannel> proxied = do_QueryInterface(mChannel)) {
    (void)proxied->GetProxyInfo(getter_AddRefs(proxyInfo));
  }
  if (!proxyInfo) {
    return NS_OK;
  }
  return FillProxyInfo(aRetVal.SetValue(), proxyInfo);
}

static nsresult FillClassification(
    dom::Sequence<MozUrlClassificationFlags>& aClassifications,
    uint32_t aClassificationFlags) {
  if (aClassificationFlags == 0) {
    return NS_OK;
  }
  for (const auto& entry : classificationArray) {
    if (aClassificationFlags & entry.mFlag) {
      if (!aClassifications.AppendElement(entry.mValue, fallible)) {
        return NS_ERROR_OUT_OF_MEMORY;
      }
    }
  }
  return NS_OK;
}

nsresult WebRequestInfo::GetUrlClassification(
    dom::MozUrlClassification& aRetVal) const {
  if (!mHttpChannel) {
    return NS_OK;
  }
  nsCOMPtr<nsIClassifiedChannel> classified = do_QueryInterface(mHttpChannel);
  MOZ_DIAGNOSTIC_ASSERT(classified,
                        "Must be an object inheriting from both nsIHttpChannel "
                        "and nsIClassifiedChannel");
  uint32_t flags;
  classified->GetFirstPartyClassificationFlags(&flags);
  MOZ_TRY(FillClassification(aRetVal.mFirstParty, flags));
  classified->GetThirdPartyClassificationFlags(&flags);
  return FillClassification(aRetVal.mThirdParty, flags);
}

bool WebRequestInfo::ThirdParty(mozIThirdPartyUtil* aThirdPartyUtil) const {
  if (NS_WARN_IF(!aThirdPartyUtil)) {
    return true;
  }
  if (!mHttpChannel) {
    return false;
  }
  bool thirdParty = false;
  nsresult rv =
      aThirdPartyUtil->IsThirdPartyChannel(mHttpChannel, nullptr, &thirdParty);
  if (NS_WARN_IF(NS_FAILED(rv))) {
    return true;
  }
  return thirdParty;
}

MozContentPolicyType WebRequestInfo::Type() const {
  return ContentPolicyTypeFor(mLoadInfo->GetExternalContentPolicyType());
}

uint64_t WebRequestInfo::BrowserId() const {
  uint64_t id = 0;
  if (mHttpChannel) {
    (void)mHttpChannel->GetBrowserId(&id);
  }
  if (!id) {
    id = mLoadInfo->AssociatedBrowserId();
  }
  return id;
}

bool WebRequestInfo::IsPrivate() const {
  return mLoadInfo->GetOriginAttributes().IsPrivateBrowsing();
}

const URLInfo& WebRequestInfo::FinalURL() {
  if (mFinalURL.isNothing()) {
    nsCOMPtr<nsIURI> uri;
    NS_GetFinalChannelURI(mChannel, getter_AddRefs(uri));
    MOZ_ASSERT(uri);

    // If this is a view-source scheme, get the nested uri.
    while (uri && uri->SchemeIs("view-source")) {
      nsCOMPtr<nsINestedURI> nested = do_QueryInterface(uri);
      if (!nested) {
        break;
      }
      nested->GetInnerURI(getter_AddRefs(uri));
    }

    // If this is a WebSocket request, mangle the URL so that the scheme is
    // ws: or wss:, as appropriate.
    if (Type() == MozContentPolicyType::Websocket && uri &&
        (uri->SchemeIs("http") || uri->SchemeIs("https"))) {
      nsAutoCString spec;
      (void)uri->GetSpec(spec);
      spec.Replace(0, 4, "ws"_ns);
      (void)NS_NewURI(getter_AddRefs(uri), spec);
    }
    MOZ_RELEASE_ASSERT(uri);
    mFinalURL.emplace(uri.get(), true);
  }
  return mFinalURL.ref();
}

already_AddRefed<nsIURI> WebRequestInfo::DocumentURI() const {
  return PrincipalURI(mLoadInfo->GetLoadingPrincipal());
}

already_AddRefed<nsIURI> WebRequestInfo::OriginURI() const {
  return PrincipalURI(mLoadInfo->TriggeringPrincipal());
}

const URLInfo* WebRequestInfo::DocumentURL() {
  if (!mDocumentURLChecked) {
    mDocumentURLChecked = true;
    if (nsCOMPtr<nsIURI> uri = DocumentURI()) {
      mDocumentURL.emplace(uri.get(), true);
    }
  }
  return mDocumentURL.ptrOr(nullptr);
}

bool WebRequestInfo::CanModify() {
  if (WebExtensionPolicy::IsRestrictedURI(FinalURL())) {
    return false;
  }
  if (nsIPrincipal* prin = mLoadInfo->GetLoadingPrincipal()) {
    if (prin->IsSystemPrincipal()) {
      return false;
    }
    const URLInfo* doc = DocumentURL();
    if (doc && WebExtensionPolicy::IsRestrictedURI(*doc)) {
      return false;
    }
  }
  return true;
}

bool WebRequestInfo::Matches(
    const Maybe<Span<const MozContentPolicyType>>& aTypes,
    const MatchPatternSetCore* aUrls, const Maybe<bool>& aIncognito,
    const WebExtensionPolicyCore* aPolicy, bool aIsProxy) {
  if (aTypes &&
      std::find(aTypes->begin(), aTypes->end(), Type()) == aTypes->end()) {
    return false;
  }
  if (aUrls && !aUrls->Matches(FinalURL())) {
    return false;
  }
  bool isPrivate = IsPrivate();
  if (aIncognito && *aIncognito != isPrivate) {
    return false;
  }
  // In theory, we could still be checking CanModify() even without a policy
  // because the check is independent of extensions. However, we do not because
  // there is no way for unprivileged code to end up without one.
  if (!aPolicy) {
    return true;
  }
  // Verify extension access to private requests
  if (isPrivate && !aPolicy->PrivateBrowsingAllowed()) {
    return false;
  }
  // Proxies are allowed access to all urls, including restricted urls.
  if (!aPolicy->CanAccessURI(
          FinalURL(),
          aIsProxy ? dom::WebExtensionPolicy_Binding::ACCESS_IGNORE_RESTRICTIONS
                   : 0)) {
    return false;
  }
  if (aIsProxy) {
    return true;
  }
  // If this isn't the proxy phase of the request, check that the extension
  // has origin permissions for origin that originated the request.
  if (!CanModify()) {
    return false;
  }
  // ACCESS_FILE_ALWAYS is passed instead of gating file access on
  // FileSchemeAllowed(), because we want extensions to have the ability to
  // block http(s) requests from file origins (bug 1621935), without the user
  // being required to grant access to all local files.
  const URLInfo* origin = DocumentURL();
  return !origin ||
         aPolicy->CanAccessURI(
             *origin,
             dom::WebExtensionPolicy_Binding::ACCESS_FILE_ALWAYS |
                 dom::WebExtensionPolicy_Binding::ACCESS_OWN_EXTENSION);
}

uint64_t WebRequestInfo::BrowsingContextId() const {
  uint64_t id = mLoadInfo->GetFrameBrowsingContextID();
  if (!id) {
    id = mLoadInfo->GetAssociatedBrowsingContextID();
  }
  if (!id) {
    id = mLoadInfo->GetBrowsingContextID();
  }
  return id;
}

// The context the request is made from: the associated browsing context
// (for example of a worker), or the loading one.
uint64_t WebRequestInfo::ContextBrowsingContextId() const {
  uint64_t id = mLoadInfo->GetAssociatedBrowsingContextID();
  return id ? id : mLoadInfo->GetBrowsingContextID();
}

// The ancestors of the context, closest first.
const nsTArray<uint64_t>& WebRequestInfo::ContextAncestors() const {
  return mLoadInfo->GetAssociatedBrowsingContextID()
             ? mLoadInfo->AssociatedAncestorBrowsingContextIDs()
             : mLoadInfo->AncestorBrowsingContextIDs();
}

uint64_t WebRequestInfo::TopBrowsingContextId() const {
  const auto& ancestors = ContextAncestors();
  return ancestors.IsEmpty() ? ContextBrowsingContextId()
                             : ancestors.LastElement();
}

int64_t WebRequestInfo::NormalizeFrameId(uint64_t aId) const {
  if (!ContextBrowsingContextId()) {
    return -1;
  }
  if (aId == TopBrowsingContextId()) {
    return 0;
  }
  return int64_t(aId);
}

int64_t WebRequestInfo::FrameId() const {
  return NormalizeFrameId(BrowsingContextId());
}

int64_t WebRequestInfo::ParentFrameId() const {
  if (!ContextBrowsingContextId() ||
      BrowsingContextId() == TopBrowsingContextId()) {
    return -1;
  }
  uint64_t parentId = uint64_t(-1);
  const auto& ancestors = ContextAncestors();
  if (mLoadInfo->GetFrameBrowsingContextID()) {
    parentId = mLoadInfo->GetBrowsingContextID();
  } else if (!ancestors.IsEmpty()) {
    parentId = ancestors[0];
  }
  return NormalizeFrameId(parentId);
}

uint64_t WebRequestInfo::DocumentInnerWindowId() const {
  auto type = mLoadInfo->GetExternalContentPolicyType();
  // Exclude document requests: innerWindowId is used to compute documentId,
  // which reflects the document for which the request is made. When a
  // navigation request is initiated, the target document is unknown. There
  // is not even a guarantee for the received document to be rendering when
  // webRequest.onCompleted is received!
  if (type == ExtContentPolicy::TYPE_DOCUMENT ||
      type == ExtContentPolicy::TYPE_SUBDOCUMENT) {
    return 0;
  }
  // Note: we are intentionally not checking the associated browsing context,
  // because requests from web workers are not made by documents.
  return mLoadInfo->GetInnerWindowID();
}

uint64_t WebRequestInfo::ParentDocumentInnerWindowId() const {
  // For frame loads, the loading document is the parent document.
  if (mLoadInfo->GetFrameBrowsingContextID()) {
    return mLoadInfo->GetInnerWindowID();
  }
  const auto& windows = mLoadInfo->AncestorInnerWindowIDs();
  return windows.IsEmpty() ? 0 : windows[0];
}

// Classes of requests that should be sent immediately instead of batched.
// Covers basically anything that can delay first paint or DOMContentLoaded:
// top frame HTML, <head> blocking CSS, fonts preflight, sync JS and XHR.
static constexpr uint32_t kUrgentClasses =
    nsIClassOfService::Leader | nsIClassOfService::Unblocked |
    nsIClassOfService::UrgentStart | nsIClassOfService::TailForbidden;

static void RemoveSocialTracking(
    dom::Sequence<MozUrlClassificationFlags>& aFlags) {
  aFlags.RemoveElementsBy([](MozUrlClassificationFlags aFlag) {
    return StringBeginsWith(dom::GetEnumString(aFlag), "socialtracking_"_ns);
  });
}

nsresult WebRequestInfo::FillEventDetails(
    WebRequestEvent aEvent, mozIThirdPartyUtil* aThirdPartyUtil,
    const dom::MozWebRequestDetailsOptions& aOptions,
    dom::MozWebRequestEventDetails& aOut) {
  aOut.mRequestId.AppendInt(RequestIdFor(mChannel));
  aOut.mUrl = FinalURL().Spec();
  if (nsCOMPtr<nsIURI> uri = OriginURI()) {
    (void)uri->GetSpec(aOut.mOriginUrl.Construct());
  }
  if (nsCOMPtr<nsIURI> uri = DocumentURI()) {
    (void)uri->GetSpec(aOut.mDocumentUrl.Construct());
  }
  GetMethod(aOut.mMethod);
  aOut.mType = Type();
  aOut.mTimeStamp = double(PR_Now() / PR_USEC_PER_MSEC);
  aOut.mTabId = aOptions.mTabId;
  aOut.mFrameId = FrameId();
  aOut.mParentFrameId = ParentFrameId();
  aOut.mIncognito = IsPrivate();
  aOut.mThirdParty = ThirdParty(aThirdPartyUtil);
  WebExtensionPolicy::GetCookieStoreId(mLoadInfo->GetOriginAttributes(),
                                       aOut.mCookieStoreId.Construct());

  uint32_t classFlags = 0;
  if (nsCOMPtr<nsIClassOfService> cos = do_QueryInterface(mChannel)) {
    (void)cos->GetClassFlags(&classFlags);
  }
  aOut.mUrgentSend = classFlags & kUrgentClasses;

  switch (aEvent) {
    case WebRequestEvent::HeadersReceived:
    case WebRequestEvent::BeforeRedirect:
    case WebRequestEvent::ResponseStarted:
    case WebRequestEvent::Completed:
      aOut.mFromCache.Construct(FromCache(mChannel));
      [[fallthrough]];
    case WebRequestEvent::AuthRequired:
      aOut.mStatusCode.Construct(StatusCode());
      GetStatusLine(aOut.mStatusLine.Construct());
      break;
    case WebRequestEvent::ErrorOccurred:
      aOut.mFromCache.Construct(FromCache(mChannel));
      break;
    case WebRequestEvent::BeforeRequest:
    case WebRequestEvent::BeforeSendHeaders:
    case WebRequestEvent::SendHeaders:
      break;
  }
  if (aOptions.mError.WasPassed()) {
    aOut.mError.Construct(aOptions.mError.Value());
  }

  dom::Nullable<dom::MozProxyInfo> proxyInfo;
  MOZ_TRY(GetProxyInfo(proxyInfo));
  if (!proxyInfo.IsNull()) {
    aOut.mProxyInfo.Construct(std::move(proxyInfo.Value()));
  }
  // Void, which is null in JS, if unknown.
  GetRemoteAddress(aOut.mIp);
  auto ancestors = FrameAncestors();
  if (ancestors.isErr()) {
    return ancestors.unwrapErr();
  }
  if (auto value = ancestors.unwrap()) {
    aOut.mFrameAncestors.Construct().Assign(std::move(*value));
  }
  MOZ_TRY(GetUrlClassification(aOut.mUrlClassification));
  RemoveSocialTracking(aOut.mUrlClassification.mFirstParty);
  RemoveSocialTracking(aOut.mUrlClassification.mThirdParty);
  aOut.mRequestSize = RequestSize();
  aOut.mResponseSize = ResponseSize();
  if (aOptions.mDocumentId.WasPassed()) {
    aOut.mDocumentId.Construct(aOptions.mDocumentId.Value());
  }
  if (aOptions.mParentDocumentId.WasPassed()) {
    aOut.mParentDocumentId.Construct(aOptions.mParentDocumentId.Value());
  }
  return NS_OK;
}

Result<Maybe<nsTArray<dom::MozFrameAncestorInfo>>, nsresult>
WebRequestInfo::FrameAncestors() {
  if (!BrowsingContextId()) {
    return Maybe<nsTArray<dom::MozFrameAncestorInfo>>();
  }
  const auto& principals = mLoadInfo->AncestorPrincipals();
  const auto& ids = mLoadInfo->AncestorBrowsingContextIDs();
  MOZ_DIAGNOSTIC_ASSERT(principals.Length() == ids.Length());
  if (principals.Length() != ids.Length()) {
    return Err(NS_ERROR_UNEXPECTED);
  }
  nsTArray<dom::MozFrameAncestorInfo> ancestors;
  // The immediate parent is always the first element in the ancestor arrays,
  // however SUBDOCUMENTs do not have their immediate parent included, so we
  // inject it here. This makes ParentFrameId() == ancestors[0].frameId true
  // for all requests.
  if (mLoadInfo->GetExternalContentPolicyType() ==
      ExtContentPolicy::TYPE_SUBDOCUMENT) {
    auto ancestor = ancestors.AppendElement();
    if (nsCOMPtr<nsIURI> uri = DocumentURI()) {
      (void)uri->GetSpec(ancestor->mUrl);
    }
    ancestor->mFrameId = ParentFrameId();
  }
  for (size_t i = 0; i < principals.Length(); i++) {
    auto ancestor = ancestors.AppendElement();
    MOZ_TRY(principals[i]->GetAsciiSpec(ancestor->mUrl));
    ancestor->mFrameId = NormalizeFrameId(ids[i]);
  }
  return Some(std::move(ancestors));
}

}  // namespace mozilla::extensions
