/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/dom/PrefetchRecordParent.h"

#include "mozilla/DebugOnly.h"
#include "mozilla/LoadInfo.h"
#include "mozilla/Preferences.h"
#include "mozilla/StaticPrefs_dom.h"
#include "mozilla/dom/PrefetchLog.h"
#include "mozilla/dom/ReferrerInfo.h"
#include "mozilla/dom/ServiceWorkerInterceptController.h"
#include "mozilla/dom/WindowGlobalParent.h"
#include "mozilla/glean/DomMetrics.h"
#include "mozilla/net/NavigationalPrefetchResponse.h"
#include "mozilla/net/NoVarySearchUtils.h"
#include "mozilla/net/SFVService.h"
#include "nsContentPolicyUtils.h"
#include "nsIAsyncInputStream.h"
#include "nsIAsyncVerifyRedirectCallback.h"
#include "nsICacheEntry.h"
#include "nsICachingChannel.h"
#include "nsIEncodedChannel.h"
#include "nsIHttpChannel.h"
#include "nsILoadInfo.h"
#include "nsINetworkInterceptController.h"
#include "nsIPipe.h"
#include "nsITimedChannel.h"
#include "nsMixedContentBlocker.h"
#include "nsNetUtil.h"
#include "nsStreamUtils.h"
#include "nsThreadUtils.h"

namespace mozilla::dom {

// Spec: https://wicg.github.io/nav-speculation/prefetch.html
LazyLogModule gSpeculationRulesLog("SpeculationRules");

NS_IMPL_ADDREF(PrefetchRecordParent)
NS_IMPL_RELEASE(PrefetchRecordParent)
NS_INTERFACE_MAP_BEGIN(PrefetchRecordParent)
  NS_INTERFACE_MAP_ENTRY(nsIStreamListener)
  NS_INTERFACE_MAP_ENTRY(nsIInterfaceRequestor)
  NS_INTERFACE_MAP_ENTRY(nsIChannelEventSink)
  NS_INTERFACE_MAP_ENTRY(nsIOutputStreamCallback)
  NS_INTERFACE_MAP_ENTRY_AMBIGUOUS(nsISupports, nsIStreamListener)
NS_INTERFACE_MAP_END

// Implements "start a referrer-initiated navigational prefetch".
// Spec:
// https://wicg.github.io/nav-speculation/prefetch.html#start-a-referrer-initiated-navigational-prefetch
void PrefetchRecordParent::Init(WindowGlobalParent* aWGP,
                                const SpeculativePrefetchArgs& aArgs) {
  // aWGP is passed explicitly by AllocPPrefetchRecordParent because Manager()
  // is not yet set when Init is called during actor allocation.
  if (!aWGP) {
    LOG_SPECRULES_WARN(
        ("PrefetchRecordParent::Init: this=%p wgp is null", this));
    mState = PrefetchState::Canceled;
    return;
  }
  // Enforced in the parent as well so a compromised content process cannot
  // bypass the prefetch kill-switch checked in SpeculationRulesManager.
  if (!Preferences::GetBool("network.prefetch-next", true)) {
    LOG_SPECRULES(
        ("PrefetchRecordParent::Init: this=%p network.prefetch-next is false",
         this));
    mState = PrefetchState::Canceled;
    return;
  }
  nsCOMPtr<nsIPrincipal> docPrincipal = aWGP->DocumentPrincipal();
  if (!docPrincipal) {
    LOG_SPECRULES_WARN(
        ("PrefetchRecordParent::Init: this=%p docPrincipal is null", this));
    mState = PrefetchState::Canceled;
    return;
  }
  // Use the browsing context's origin attributes (not the document principal's)
  // so that the prefetch channel uses the same dFPI partition key as the
  // navigation channel will at activation time.
  OriginAttributes sourceAttrs;
  aWGP->BrowsingContext()->GetOriginAttributes(sourceAttrs);
  mSourcePartitionKey = sourceAttrs.mPartitionKey;

  mURL = aArgs.uri();
  if (!mURL) {
    LOG_SPECRULES_WARN(("PrefetchRecordParent::Init: this=%p null URL", this));
    mState = PrefetchState::Canceled;
    return;
  }
  mTags = aArgs.tags().Clone();
  mReferrerInfo = aArgs.referrerInfo();
  if (!mReferrerInfo) {
    // A null referrerInfo carries no referrer policy; use an empty
    // ReferrerInfo (ReferrerPolicy::_empty) so mReferrerInfo is never
    // null for the rest of the actor's lifetime.
    mReferrerInfo = new ReferrerInfo();
  }
  mNoVarySearchHint = aArgs.noVarySearchHint();
  mIsImmediate = aArgs.isImmediate();
  mAnonPolicy =
      aArgs.anonymizeClientIP()
          ? PrefetchAnonymizationPolicy::AnonymousClientIPWhenCrossOrigin
          : PrefetchAnonymizationPolicy::None;
  mStartTime = TimeStamp::Now();

  // The spec separates prefetches by network partition key, i.e. by site:
  // same-site cross-origin prefetches share the document's partition, and only
  // cross-site ones need the isolated partition.
  bool isCrossSite = true;
  docPrincipal->IsThirdPartyURI(mURL, &isCrossSite);

  if (StaticPrefs::dom_speculation_rules_same_site_only() && isCrossSite) {
    LOG_SPECRULES_WARN(
        ("PrefetchRecordParent::Init: this=%p cross-site rejected "
         "(same_site_only=true)",
         this));
    mState = PrefetchState::Canceled;
    return;
  }

  if (!nsMixedContentBlocker::IsPotentiallyTrustworthyOrigin(mURL)) {
    LOG_SPECRULES_WARN(
        ("PrefetchRecordParent::Init: this=%p URL not trustworthy; dropping",
         this));
    mState = PrefetchState::Canceled;
    return;
  }

  mIsEligibleForPrefetch = true;

  // Set up the prefetch record's "isolated partition key" for cross-site
  // isolation (used when creating navigation params by fetching).
  OriginAttributes isolatedAttrs = sourceAttrs;
  if (isCrossSite) {
    PopulateIsolatedPartitionKey(isolatedAttrs);
  }
  mIsolatedPartitionKey = isolatedAttrs.mPartitionKey;
  mFetchOriginAttributes = isolatedAttrs;

  if (StaticPrefs::dom_speculation_rules_prefetch_dry_run()) {
    LOG_SPECRULES(
        ("PrefetchRecordParent::Init: this=%p dry run, not fetching", this));
    mState = PrefetchState::DryRun;
    return;
  }

  aWGP->AdmitPrefetchRecord(this);
}

void PrefetchRecordParent::StartFetch(WindowGlobalParent* aWGP) {
  MOZ_ASSERT(mState == PrefetchState::Queued ||
             mState == PrefetchState::Ongoing);
  mState = PrefetchState::Ongoing;

  nsCOMPtr<nsIPrincipal> docPrincipal = aWGP->DocumentPrincipal();
  if (!docPrincipal) {
    LOG_SPECRULES_WARN(
        ("PrefetchRecordParent::StartFetch: this=%p docPrincipal is null",
         this));
    mState = PrefetchState::Canceled;
    return;
  }

  // Use CreateForNonDocument (instead of passing a null aLoadingNode to
  // NS_NewChannelInternal) so the resulting LoadInfo carries aWGP's
  // BrowsingContext ID; otherwise DevTools can't attribute the prefetch
  // request to the tab that triggered it.
  RefPtr<net::LoadInfo> loadInfo = net::LoadInfo::CreateForNonDocument(
      aWGP, docPrincipal, nsIContentPolicy::TYPE_OTHER,
      nsILoadInfo::SEC_ALLOW_CROSS_ORIGIN_INHERITS_SEC_CONTEXT,
      /* aSandboxFlags */ 0);
  loadInfo->SetOriginAttributes(mFetchOriginAttributes);

  // LOAD_DOCUMENT_URI puts the channel on the non-subresource
  // ServiceWorkerInterceptController path, so a controlling SW for the
  // prefetched URL sees a FetchEvent for the prefetch request.
  nsresult rv = NS_NewChannelInternal(
      getter_AddRefs(mChannel), mURL, loadInfo,
      nullptr,  // aPerformanceStorage — Resource Timing entries are recorded at
                //   activation, not during the background prefetch fetch
      nullptr,  // aLoadGroup — intentionally no load group; prefetch is
                // fire-and-forget
      this,     // aCallbacks (provides nsIChannelEventSink)
      nsIRequest::LOAD_BACKGROUND | nsIChannel::LOAD_DOCUMENT_URI);

  if (NS_FAILED(rv)) {
    LOG_SPECRULES_WARN(
        ("PrefetchRecordParent::StartFetch: this=%p NS_NewChannelInternal "
         "failed (0x%" PRIx32 ")",
         this, static_cast<uint32_t>(rv)));
    mState = PrefetchState::Canceled;
    return;
  }

  bool isCrossSite = true;
  docPrincipal->IsThirdPartyURI(mURL, &isCrossSite);
  ConfigureSecPurpose(mChannel);
  ConfigureSpeculationTags(mChannel, docPrincipal, isCrossSite);

  MOZ_ASSERT(mReferrerInfo);
  nsCOMPtr<nsIHttpChannel> http = do_QueryInterface(mChannel);
  if (http) {
    DebugOnly<nsresult> rv2 = http->SetReferrerInfo(mReferrerInfo);
    MOZ_ASSERT(NS_SUCCEEDED(rv2));
  }

  // Keep the body as it was sent: a navigation served from it decodes it, as
  // it does a body that it fetched.
  if (nsCOMPtr<nsIEncodedChannel> encoded = do_QueryInterface(mChannel)) {
    encoded->SetApplyConversion(false);
  }

  AppendRedirectChainEntry(mURL);

  rv = mChannel->AsyncOpen(this);
  if (NS_FAILED(rv)) {
    LOG_SPECRULES_WARN(
        ("PrefetchRecordParent::StartFetch: this=%p AsyncOpen failed "
         "(0x%" PRIx32 ")",
         this, static_cast<uint32_t>(rv)));
    mState = PrefetchState::Canceled;
    mChannel = nullptr;
    return;
  }

  mOutcome = Outcome::Incomplete;
}

bool PrefetchRecordParent::IsCrossOriginToDocument(nsIURI* aURI) const {
  auto* wgp = static_cast<WindowGlobalParent*>(Manager());
  if (!wgp) {
    return false;
  }
  nsCOMPtr<nsIPrincipal> principal = wgp->DocumentPrincipal();
  if (!principal) {
    return false;
  }
  bool sameOrigin = false;
  principal->IsSameOrigin(aURI, &sameOrigin);
  return !sameOrigin;
}

void PrefetchRecordParent::PopulateIsolatedPartitionKey(
    mozilla::OriginAttributes& aAttrs) {
  // Synthesize an opaque-origin partition key for cross-origin isolation.
  // Spec:
  // https://wicg.github.io/nav-speculation/prefetch.html#prefetch-record-isolated-partition-key
  // Primitive identification deferred (not yet implemented).
}

void PrefetchRecordParent::ConfigureSecPurpose(nsIChannel* aChannel) {
  nsAutoCString secPurpose("prefetch"_ns);
  if (PrefetchIPAnonymizationPolicyRequiresAnonymity(mURL)) {
    secPurpose.AppendLiteral(";anonymous-client-ip");
  }
  nsCOMPtr<nsIHttpChannel> http = do_QueryInterface(aChannel);
  if (http) {
    DebugOnly<nsresult> rv =
        http->SetRequestHeader("Sec-Purpose"_ns, secPurpose, false);
  }
  LOG_SPECRULES_V(
      ("PrefetchRecordParent::ConfigureSecPurpose: this=%p Sec-Purpose=%s",
       this, secPurpose.get()));
}

static nsresult SerializeSpeculationTags(const nsTArray<Maybe<nsString>>& aTags,
                                         nsACString& aResult) {
  nsCOMPtr<nsISFVService> sfv = net::GetSFVService();
  if (!sfv) {
    return NS_ERROR_FAILURE;
  }
  nsTArray<RefPtr<nsISFVItemOrInnerList>> members;
  for (const Maybe<nsString>& tag : aTags) {
    nsCOMPtr<nsISFVBareItem> value;
    nsresult rv;
    if (tag) {
      nsCOMPtr<nsISFVString> str;
      rv = sfv->NewString(NS_ConvertUTF16toUTF8(*tag), getter_AddRefs(str));
      value = str;
    } else {
      nsCOMPtr<nsISFVToken> token;
      rv = sfv->NewToken("null"_ns, getter_AddRefs(token));
      value = token;
    }
    NS_ENSURE_SUCCESS(rv, rv);
    nsCOMPtr<nsISFVParams> params;
    rv = sfv->NewParameters(getter_AddRefs(params));
    NS_ENSURE_SUCCESS(rv, rv);
    nsCOMPtr<nsISFVItem> item;
    rv = sfv->NewItem(value, params, getter_AddRefs(item));
    NS_ENSURE_SUCCESS(rv, rv);
    members.AppendElement(item);
  }
  nsCOMPtr<nsISFVList> list;
  nsresult rv = sfv->NewList(members, getter_AddRefs(list));
  NS_ENSURE_SUCCESS(rv, rv);
  return list->Serialize(aResult);
}

// Spec:
// https://wicg.github.io/nav-speculation/prefetch.html#create-navigation-params-by-fetching
void PrefetchRecordParent::ConfigureSpeculationTags(
    nsIChannel* aChannel, nsIPrincipal* aDocumentPrincipal, bool aIsCrossSite) {
  nsCOMPtr<nsIHttpChannel> http = do_QueryInterface(aChannel);
  if (!http) {
    return;
  }
  // Unlike the spec text, compare with the document's site, as WPT expects.
  // IsThirdPartyURI compares base domains, so also check the scheme.
  nsCOMPtr<nsIURI> uri;
  aChannel->GetURI(getter_AddRefs(uri));
  nsAutoCString scheme;
  uri->GetScheme(scheme);
  nsAutoCString tags;
  if (aIsCrossSite || !aDocumentPrincipal->SchemeIs(scheme.get()) ||
      NS_FAILED(SerializeSpeculationTags(mTags, tags))) {
    tags.Truncate();
  }
  (void)http->SetRequestHeader("Sec-Speculation-Tags"_ns, tags, false);
  LOG_SPECRULES_V(
      ("PrefetchRecordParent::ConfigureSpeculationTags: this=%p "
       "Sec-Speculation-Tags=%s",
       this, tags.get()));
}

bool PrefetchRecordParent::PrefetchIPAnonymizationPolicyRequiresAnonymity(
    nsIURI* aURI) const {
  // Implements "prefetch IP anonymization policy requires anonymity".
  // Spec:
  // https://wicg.github.io/nav-speculation/prefetch.html#prefetch-ip-anonymization-policy-requires-anonymity
  if (mAnonPolicy !=
      PrefetchAnonymizationPolicy::AnonymousClientIPWhenCrossOrigin) {
    return false;
  }
  return IsCrossOriginToDocument(aURI);
}

void PrefetchRecordParent::AppendRedirectChainEntry(nsIURI* aURI) {
  ExchangeRecord rec;
  rec.mRequestURI = aURI;
  mRedirectChain.AppendElement(std::move(rec));
}

// Only a final response with a 2xx status can be used for a prefetch.
// Spec: https://wicg.github.io/nav-speculation/prefetch.html#supports-prefetch
bool PrefetchRecordParent::FinalResponseSupportsPrefetch() const {
  if (mRedirectChain.IsEmpty()) {
    return true;
  }
  uint32_t status = mRedirectChain.LastElement().mResponseStatus;
  return status >= 200 && status <= 299;
}

// Marks the record as read by a navigation, until the navigation is done with
// the body or drops it unread.
class PrefetchRecordParent::NavigationRead final
    : public nsIInterceptedBodyCallback {
 public:
  NS_DECL_ISUPPORTS

  explicit NavigationRead(PrefetchRecordParent* aRecord) : mRecord(aRecord) {
    MOZ_ASSERT(!aRecord->mNavigationReading);
    aRecord->mNavigationReading = true;
  }

  NS_IMETHOD BodyComplete(nsresult aRv) override {
    LOG_SPECRULES(
        ("PrefetchRecordParent::NavigationRead::BodyComplete: record=%p "
         "rv=0x%" PRIx32,
         mRecord.get(), static_cast<uint32_t>(aRv)));
    End();
    return NS_OK;
  }

 private:
  ~NavigationRead() { End(); }

  void End() {
    if (RefPtr<PrefetchRecordParent> record = mRecord.forget()) {
      record->EndNavigationRead();
    }
  }

  RefPtr<PrefetchRecordParent> mRecord;
};

NS_IMPL_ISUPPORTS(PrefetchRecordParent::NavigationRead,
                  nsIInterceptedBodyCallback)

already_AddRefed<net::NavigationalPrefetchResponse>
PrefetchRecordParent::TakeNavigationResponse() {
  if (!mChannel || !mBodyReader || !mBodyIntact) {
    return nullptr;
  }
  RefPtr<NavigationRead> read = new NavigationRead(this);
  RefPtr<net::NavigationalPrefetchResponse> response =
      net::NavigationalPrefetchResponse::Create(
          mChannel, mRedirectChain.Length() > 1, mBodyReader, read);
  if (response) {
    mBodyReader = nullptr;
  }
  return response.forget();
}

void PrefetchRecordParent::EndNavigationRead() {
  MOZ_ASSERT(mNavigationReading);
  mNavigationReading = false;
  // MarkCanceled and ActorDestroy leave the prefetch running while a navigation
  // reads the body. Nothing needs the prefetch any more, so cancel it now.
  if (mChannel && (mState == PrefetchState::Canceled || !CanSend())) {
    mChannel->Cancel(NS_BINDING_ABORTED);
    mChannel = nullptr;
    CloseBody(NS_BINDING_ABORTED);
  }
}

// static
nsresult PrefetchRecordParent::BufferBodySegment(
    nsIInputStream* aStream, void* aClosure, const char* aSegment,
    uint32_t aOffset, uint32_t aCount, uint32_t* aWritten) {
  static_cast<PrefetchRecordParent*>(aClosure)->BufferBody(
      Span(aSegment, aCount));
  *aWritten = aCount;
  return NS_OK;
}

void PrefetchRecordParent::BufferBody(Span<const char> aData) {
  if (!mBodyWriter) {
    return;
  }
  mPendingBody.Append(aData);
  if (FlushPendingBody() || !mBodyWriter) {
    return;
  }
  // The pipe is full. Without a navigation reading it, it would stay full.
  if (!mNavigationReading) {
    CloseBody(NS_ERROR_FILE_TOO_BIG);
    return;
  }
  if (!mSuspendedPrefetch && mChannel && NS_SUCCEEDED(mChannel->Suspend())) {
    mSuspendedPrefetch = mChannel;
  }
  nsresult rv =
      mBodyWriter->AsyncWait(this, 0, 0, GetCurrentSerialEventTarget());
  if (NS_FAILED(rv)) {
    CloseBody(rv);
  }
}

bool PrefetchRecordParent::FlushPendingBody() {
  while (!mPendingBody.IsEmpty()) {
    uint32_t written = 0;
    nsresult rv =
        mBodyWriter->Write(mPendingBody.get(), mPendingBody.Length(), &written);
    if (rv == NS_BASE_STREAM_WOULD_BLOCK) {
      return false;
    }
    if (NS_FAILED(rv) || !written) {
      // The reader has closed its end of the pipe.
      CloseBody(NS_FAILED(rv) ? rv : NS_BASE_STREAM_CLOSED);
      return true;
    }
    mPendingBody.Cut(0, written);
  }
  return true;
}

NS_IMETHODIMP
PrefetchRecordParent::OnOutputStreamReady(nsIAsyncOutputStream* aStream) {
  if (!mBodyWriter) {
    return NS_OK;
  }
  if (!FlushPendingBody()) {
    nsresult rv =
        mBodyWriter->AsyncWait(this, 0, 0, GetCurrentSerialEventTarget());
    if (NS_FAILED(rv)) {
      CloseBody(rv);
    }
    return NS_OK;
  }
  if (!mBodyWriter) {
    return NS_OK;
  }
  if (mPendingBodyEnd) {
    CloseBody(*mPendingBodyEnd);
  } else if (nsCOMPtr<nsIRequest> prefetch = mSuspendedPrefetch.forget()) {
    prefetch->Resume();
  }
  return NS_OK;
}

// Ends the body stream. With an error, a navigation reading it fails with
// that error once it has read what the pipe holds.
void PrefetchRecordParent::CloseBody(nsresult aStatus) {
  if (mBodyWriter) {
    if (NS_FAILED(aStatus)) {
      mBodyIntact = false;
      mBodyWriter->CloseWithStatus(aStatus);
    } else {
      mBodyWriter->Close();
    }
    mBodyWriter = nullptr;
  }
  mBodyReader = nullptr;
  mPendingBody.Truncate();
  mPendingBodyEnd.reset();
  if (nsCOMPtr<nsIRequest> prefetch = mSuspendedPrefetch.forget()) {
    prefetch->Resume();
  }
}

void PrefetchRecordParent::FillResponseOnLastEntry(nsIChannel* aChannel) {
  if (mRedirectChain.IsEmpty()) {
    return;
  }
  ExchangeRecord& last = mRedirectChain.LastElement();
  nsCOMPtr<nsIHttpChannel> http = do_QueryInterface(aChannel);
  if (!http) {
    return;
  }
  uint32_t status = 0;
  DebugOnly<nsresult> rvStatus = http->GetResponseStatus(&status);
  last.mResponseStatus = status;
  nsAutoCString nvsHeader;
  // GetResponseHeader may fail if header is absent; that is expected.
  if (NS_SUCCEEDED(http->GetResponseHeader("No-Vary-Search"_ns, nvsHeader))) {
    last.mNoVarySearchHeader = nvsHeader;
  }
}

already_AddRefed<nsIURI> PrefetchRecordParent::CacheEntryURI() const {
  if (mRedirectChain.Length() != 1) {
    return nullptr;
  }
  nsCOMPtr<nsICacheEntry> entry = do_QueryInterface(mCacheToken);
  if (!entry) {
    return nullptr;
  }
  nsAutoCString key;
  nsCOMPtr<nsIURI> uri;
  if (NS_FAILED(entry->GetKey(key)) ||
      NS_FAILED(NS_NewURI(getter_AddRefs(uri), key))) {
    return nullptr;
  }
  return uri.forget();
}

bool PrefetchRecordParent::MatchesURL(nsIURI* aURL) const {
  // Implements "prefetch record matches a URL".
  // Spec:
  // https://wicg.github.io/nav-speculation/prefetch.html#prefetch-record-matches-a-url
  // Step 1: "If prefetchRecord's URL is equal to url, return true."
  bool eq = false;
  if (mURL) {
    mURL->Equals(aURL, &eq);
  }
  if (eq) {
    return true;
  }

  // Step 2: "If prefetchRecord's response is not null" (approximated here by
  // a completed record with a non-empty redirect chain); step 3 "Otherwise,
  // return false" covers the early return below.
  if (mState != PrefetchState::Completed || mRedirectChain.IsEmpty()) {
    return false;
  }
  // Step 2a: "Let searchVariance be the result of obtaining a URL search
  // variance given prefetchRecord's redirect chain[0]'s response."
  const ExchangeRecord& first = mRedirectChain[0];
  net::NoVarySearchData data =
      net::ParseNoVarySearchHeader(first.mNoVarySearchHeader);
  // Step 2b: "If prefetchRecord's URL and url are equivalent modulo search
  // variance given searchVariance, return true."
  return net::URLsAreEquivalentModuloVariationConfig(mURL, aURL, data);
}

// Steps 2a-2b of "prefetch record is expected to match a URL": compare using
// the rule's No-Vary-Search hint, which is available before any response.
bool PrefetchRecordParent::MatchesNoVarySearchHint(nsIURI* aURL) const {
  if (!mURL || mNoVarySearchHint.IsEmpty()) {
    return false;
  }
  net::NoVarySearchData hint =
      net::ParseNoVarySearchHeader(NS_ConvertUTF16toUTF8(mNoVarySearchHint));
  return net::URLsAreEquivalentModuloVariationConfig(mURL, aURL, hint);
}

bool PrefetchRecordParent::IsExpectedToMatch(nsIURI* aURL) const {
  // Implements "prefetch record is expected to match a URL".
  // Spec:
  // https://wicg.github.io/nav-speculation/prefetch.html#prefetch-record-is-expected-to-match-a-url
  // Step 1: "If prefetchRecord matches a URL given url, return true."
  if (MatchesURL(aURL)) {
    return true;
  }

  // Steps 2-3: with no response yet, fall back to the hint.
  return MatchesNoVarySearchHint(aURL);
}

bool PrefetchRecordParent::MatchesCandidateURL(nsIURI* aURL) const {
  if (!mURL) {
    return false;
  }
  bool eq = false;
  mURL->Equals(aURL, &eq);
  if (eq) {
    return true;
  }
  return MatchesNoVarySearchHint(aURL);
}

nsString PrefetchRecordParent::ComputePartitionKeyForChannel(
    nsIChannel* aChannel) const {
  nsCOMPtr<nsIURI> uri;
  aChannel->GetURI(getter_AddRefs(uri));
  if (!uri) {
    return nsString{};
  }
  OriginAttributes attrs;
  attrs.SetPartitionKey(uri, false);
  return attrs.mPartitionKey;
}

bool PrefetchRecordParent::IsReferrerPolicySufficientlyStrict() const {
  // Spec:
  // https://wicg.github.io/nav-speculation/prefetch.html#list-of-sufficiently-strict-speculative-navigation-referrer-policies
  using dom::ReferrerPolicy;

  MOZ_ASSERT(mReferrerInfo);
  switch (mReferrerInfo->ReferrerPolicy()) {
    case ReferrerPolicy::_empty:
    case ReferrerPolicy::Strict_origin_when_cross_origin:
    case ReferrerPolicy::Strict_origin:
    case ReferrerPolicy::Same_origin:
    case ReferrerPolicy::No_referrer:
      return true;
    default:
      return false;
  }
}

// nsIStreamListener

NS_IMETHODIMP
PrefetchRecordParent::OnStartRequest(nsIRequest* aRequest) {
  // After a redirect, aRequest is the channel of the final hop.
  mChannel = do_QueryInterface(aRequest);
  FillResponseOnLastEntry(mChannel);
  if (nsCOMPtr<nsICachingChannel> caching = do_QueryInterface(aRequest)) {
    (void)caching->GetCacheToken(getter_AddRefs(mCacheToken));
  }

  if (LOG_SPECRULES_ENABLED()) {
    nsCOMPtr<nsIHttpChannel> http = do_QueryInterface(aRequest);
    uint32_t status = 0;
    if (http) {
      (void)http->GetResponseStatus(&status);
    }
    LOG_SPECRULES(("PrefetchRecordParent::OnStartRequest: this=%p status=%u",
                   this, status));
  }

  // Don't complete the record for a failed or non-2xx response;
  // OnStopRequest cancels it.
  nsresult status = NS_OK;
  aRequest->GetStatus(&status);
  if (mState != PrefetchState::Ongoing || NS_FAILED(status) ||
      !FinalResponseSupportsPrefetch()) {
    return NS_OK;
  }

  // Stop the prefetch now if the response declares a length over the body size
  // limit. The record must not complete: a navigation that claimed it would
  // switch the limit off.
  int64_t contentLength = -1;
  if (NS_SUCCEEDED(mChannel->GetContentLength(&contentLength)) &&
      contentLength > StaticPrefs::dom_speculation_rules_max_body_bytes()) {
    return NS_ERROR_FILE_TOO_BIG;
  }

  auto* wgp = static_cast<WindowGlobalParent*>(Manager());

  // Implements "complete a prefetch record", which the spec runs once the
  // response head has arrived. A navigation activated while the body is still
  // arriving reads it from the pipe set up below.
  // Spec:
  // https://wicg.github.io/nav-speculation/prefetch.html#prefetch-record-complete
  // Step 1: assert document is fully active.
  if (!wgp || wgp->IsClosed()) {
    return NS_OK;
  }

  // The transfer size is only known at the end of the prefetch. Until then,
  // assume bytes were transferred if a request was sent, which is not the
  // case for a response served from the cache without revalidation.
  if (nsCOMPtr<nsITimedChannel> timed = do_QueryInterface(aRequest)) {
    TimeStamp requestStart;
    (void)timed->GetRequestStart(&requestStart);
    mFinalResponseHadNetworkTransfer = !requestStart.IsNull();
  }

  // Steps 2-3: compute expiry time (currentTime + 5 min per spec; pref allows
  // shorter values in tests).
  mExpiryTime = TimeStamp::Now() +
                TimeDuration::FromMilliseconds(
                    StaticPrefs::dom_speculation_rules_record_expiry_ms());
  // The spec only checks the expiry time when a navigation looks for a match
  // ("find a matching complete prefetch record", step 5b). An expired record
  // is canceled instead, so it stops counting against its budget and its cache
  // entry is released.
  NS_NewTimerWithCallback(
      getter_AddRefs(mExpiryTimer),
      [self = RefPtr{this}](nsITimer*) { self->MarkCanceled(); },
      StaticPrefs::dom_speculation_rules_record_expiry_ms(),
      nsITimer::TYPE_ONE_SHOT, "PrefetchRecordParent::Expiry"_ns);

  // Size the pipe to hold a body of up to the limit, so that it does not
  // fill up before a navigation reads it.
  const uint32_t segmentSize = 64 * 1024;
  uint32_t maxBytes = StaticPrefs::dom_speculation_rules_max_body_bytes();
  NS_NewPipe2(getter_AddRefs(mBodyReader), getter_AddRefs(mBodyWriter), true,
              true, segmentSize, maxBytes / segmentSize + 2);
  mBodyIntact = true;

  // Step 4: remove prior completed records with the same URL.
  wgp->DedupePrefetchRecords(this);
  // Step 5: set state to "completed".
  mState = PrefetchState::Completed;
  // Step 6: trigger a prefetch status updated event ("ready").
  FirePrefetchStatusUpdated(true);
  wgp->NotifyPrefetchStateChanged(this);

  LOG_SPECRULES(
      ("PrefetchRecordParent::OnStartRequest: this=%p completed", this));
  return NS_OK;
}

NS_IMETHODIMP
PrefetchRecordParent::OnDataAvailable(nsIRequest* aRequest,
                                      nsIInputStream* aStream, uint64_t aOffset,
                                      uint32_t aCount) {
  mBytesReceived += aCount;
  auto* wgp = static_cast<WindowGlobalParent*>(Manager());
  if (wgp) {
    wgp->AddPrefetchBytesReceived(aCount);
  }
  const bool totalCapExceeded = wgp && wgp->PrefetchBytesBudgetExceeded();
  const bool bodyCapExceeded =
      mBytesReceived > StaticPrefs::dom_speculation_rules_max_body_bytes();
  // Neither limit cuts off a body that a navigation is reading.
  if ((bodyCapExceeded || totalCapExceeded) && !mNavigationReading) {
    LOG_SPECRULES_WARN(
        ("PrefetchRecordParent::OnDataAvailable: this=%p %s cap exceeded "
         "(%" PRIu64 " bytes for this record); canceling",
         this, totalCapExceeded ? "document total" : "body", mBytesReceived));
    if (CanSend()) {
      (void)SendReportSizeLimitExceeded(
          totalCapExceeded,
          totalCapExceeded
              ? StaticPrefs::
                    dom_speculation_rules_max_total_bytes_per_document()
              : StaticPrefs::dom_speculation_rules_max_body_bytes());
    }
    if (totalCapExceeded) {
      glean::speculation_rules::prefetch_limited
          .EnumGet(glean::speculation_rules::PrefetchLimitedLabel::
                       eTotalBytesExceeded)
          .Add();
    }
    if (mChannel) {
      mChannel->Cancel(NS_ERROR_FILE_TOO_BIG);
    } else {
      // TODO: add telemetry for this case.
      LOG_SPECRULES_WARN(
          ("PrefetchRecordParent::OnDataAvailable: this=%p mChannel is null "
           "at body cap",
           this));
    }
    return NS_ERROR_FILE_TOO_BIG;
  }
  uint32_t consumed = 0;
  return aStream->ReadSegments(BufferBodySegment, this, aCount, &consumed);
}

NS_IMETHODIMP
PrefetchRecordParent::OnStopRequest(nsIRequest* aRequest, nsresult aStatus) {
  // aRequest, not mChannel: a redirected prefetch ends on the last hop.
  mFinalResponseHadNetworkTransfer = AccumulateTransferSize(aRequest) != 0;
  mChannel = nullptr;

  if (mPendingBody.IsEmpty()) {
    CloseBody(aStatus);
  } else {
    mPendingBodyEnd = Some(aStatus);
  }

  if (NS_FAILED(aStatus)) {
    LOG_SPECRULES_WARN(
        ("PrefetchRecordParent::OnStopRequest: this=%p failed 0x%" PRIx32, this,
         static_cast<uint32_t>(aStatus)));
    MarkCanceled();
  } else if (!FinalResponseSupportsPrefetch()) {
    LOG_SPECRULES_WARN(
        ("PrefetchRecordParent::OnStopRequest: this=%p final status does not "
         "support prefetch; discarding",
         this));
    MarkCanceled();
  } else {
    if (mOutcome == Outcome::Incomplete) {
      mOutcome = Outcome::Unused;
    }
    // A navigation may be waiting for the prefetch to finish; see
    // CanServeNavigation.
    if (CanSend()) {
      static_cast<WindowGlobalParent*>(Manager())->NotifyPrefetchStateChanged(
          this);
    }
  }

  if (mDataUsagePending) {
    RecordDataUsage();
  }

  // The prefetch no longer takes up an in-flight slot.
  if (CanSend()) {
    static_cast<WindowGlobalParent*>(Manager())->PumpPrefetchQueue();
  }

  LOG_SPECRULES(("PrefetchRecordParent::OnStopRequest: this=%p done", this));
  return NS_OK;
}

// nsIInterfaceRequestor

NS_IMETHODIMP
PrefetchRecordParent::GetInterface(const nsIID& aIID, void** aResult) {
  if (aIID.Equals(NS_GET_IID(nsIChannelEventSink))) {
    NS_ADDREF_THIS();
    *aResult = static_cast<nsIChannelEventSink*>(this);
    return NS_OK;
  }
  if (aIID.Equals(NS_GET_IID(nsINetworkInterceptController))) {
    if (!mInterceptController) {
      mInterceptController = new ServiceWorkerInterceptController();
    }
    nsCOMPtr<nsINetworkInterceptController> controller = mInterceptController;
    *aResult = controller.forget().take();
    return NS_OK;
  }
  return NS_ERROR_NO_INTERFACE;
}

// nsIChannelEventSink

NS_IMETHODIMP
PrefetchRecordParent::AsyncOnChannelRedirect(
    nsIChannel* aOldChannel, nsIChannel* aNewChannel, uint32_t aFlags,
    nsIAsyncVerifyRedirectCallback* aCb) {
  LOG_SPECRULES(
      ("PrefetchRecordParent::AsyncOnChannelRedirect: this=%p flags=%u", this,
       aFlags));
  // Service-worker interception emits an internal redirect to
  // InterceptedHttpChannel with the same URL; skip the prefetch-record
  // bookkeeping (redirect chain, Sec-Purpose, cross-site checks) since
  // the hop is synthetic and keeps the record on the same URL.
  if (aFlags & nsIChannelEventSink::REDIRECT_INTERNAL) {
    aCb->OnRedirectVerifyCallback(NS_OK);
    return NS_OK;
  }
  FillResponseOnLastEntry(aOldChannel);
  AccumulateTransferSize(aOldChannel);

  // Validate the partition key on a cross-site redirect. Per "create
  // navigation params by fetching"
  // https://wicg.github.io/nav-speculation/prefetch.html#create-navigation-params-by-fetching,
  // a redirect whose partition key differs from the prefetch record's source
  // partition key is only allowed when the referrer policy is sufficiently
  // strict.
  nsString proposedKey = ComputePartitionKeyForChannel(aNewChannel);
  if (proposedKey != mSourcePartitionKey &&
      !IsReferrerPolicySufficientlyStrict()) {
    LOG_SPECRULES_WARN(
        ("PrefetchRecordParent::AsyncOnChannelRedirect: this=%p cross-site "
         "redirect rejected (referrer policy not strict enough)",
         this));
    aCb->OnRedirectVerifyCallback(NS_BINDING_ABORTED);
    return NS_OK;
  }

  nsCOMPtr<nsIURI> newURI;
  aNewChannel->GetURI(getter_AddRefs(newURI));
  if (!newURI) {
    LOG_SPECRULES_WARN(
        ("PrefetchRecordParent::AsyncOnChannelRedirect: this=%p newURI is null",
         this));
    aCb->OnRedirectVerifyCallback(NS_BINDING_ABORTED);
    return NS_OK;
  }

  // "If request's current URL is not potentially trustworthy, then set
  // response to a network error", checked on every hop, not just the first.
  if (!nsMixedContentBlocker::IsPotentiallyTrustworthyOrigin(newURI)) {
    LOG_SPECRULES_WARN(
        ("PrefetchRecordParent::AsyncOnChannelRedirect: this=%p redirect to "
         "a non-trustworthy URL rejected",
         this));
    aCb->OnRedirectVerifyCallback(NS_BINDING_ABORTED);
    return NS_OK;
  }

  // Cross-site prefetches are not supported yet: the isolated partition that
  // keeps a cross-site hop uncredentialed is not implemented, so don't follow
  // a redirect off the document's site either.
  auto* wgp = static_cast<WindowGlobalParent*>(Manager());
  nsCOMPtr<nsIPrincipal> docPrincipal =
      wgp ? wgp->DocumentPrincipal() : nullptr;
  bool isCrossSite = true;
  if (docPrincipal) {
    docPrincipal->IsThirdPartyURI(newURI, &isCrossSite);
  }
  if (StaticPrefs::dom_speculation_rules_same_site_only()) {
    if (isCrossSite) {
      LOG_SPECRULES_WARN(
          ("PrefetchRecordParent::AsyncOnChannelRedirect: this=%p cross-site "
           "redirect rejected (same_site_only=true)",
           this));
      aCb->OnRedirectVerifyCallback(NS_BINDING_ABORTED);
      return NS_OK;
    }
  }

  AppendRedirectChainEntry(newURI);
  ConfigureSecPurpose(aNewChannel);
  ConfigureSpeculationTags(aNewChannel, docPrincipal, isCrossSite);
  aCb->OnRedirectVerifyCallback(NS_OK);
  return NS_OK;
}

void PrefetchRecordParent::FirePrefetchStatusUpdated(bool aSuccess) {
  LOG_SPECRULES(
      ("PrefetchRecordParent::FirePrefetchStatusUpdated: this=%p success=%d",
       this, static_cast<int>(aSuccess)));
  // "Trigger a prefetch status updated event" is not yet wired to the WebDriver
  // BiDi speculation module.
  // Spec:
  // https://wicg.github.io/nav-speculation/prefetch.html#trigger-a-prefetch-status-updated-event
}

void PrefetchRecordParent::ReleaseCacheToken() {
  mCacheToken = nullptr;
  if (mExpiryTimer) {
    mExpiryTimer->Cancel();
    mExpiryTimer = nullptr;
  }
}

void PrefetchRecordParent::MarkCanceled() {
  // Implements "cancel and discard a prefetch record".
  // Spec:
  // https://wicg.github.io/nav-speculation/prefetch.html#prefetch-record-cancel-and-discard
  // Step 2: assert state is not "canceled" (enforced as an idempotent guard).
  if (mState == PrefetchState::Canceled) {
    return;
  }

  LOG_SPECRULES(("PrefetchRecordParent::MarkCanceled: this=%p", this));

  auto* wgp = static_cast<WindowGlobalParent*>(Manager());
  if (wgp && mState == PrefetchState::Queued) {
    wgp->RemoveQueuedPrefetch(this);
  }

  mState = PrefetchState::Canceled;  // Step 3: set state to "canceled"
  ReleaseCacheToken();

  // Step 4: abort the fetch controller, unless a navigation is reading the
  // body.
  if (mChannel && !mNavigationReading) {
    mChannel->Cancel(NS_BINDING_ABORTED);
    mChannel = nullptr;
    CloseBody(NS_BINDING_ABORTED);
  }

  // Step 5: destroy prerendering traversable — deferred (no prerender in M1).
  FirePrefetchStatusUpdated(false);  // Step 7: trigger "failure" status event

  if (wgp) {
    wgp->NotifyPrefetchStateChanged(this);
    wgp->PumpPrefetchQueue();
  }
}

// IPC

mozilla::ipc::IPCResult PrefetchRecordParent::RecvCancel() {
  LOG_SPECRULES(("PrefetchRecordParent::RecvCancel: this=%p", this));
  MarkCanceled();
  // https://wicg.github.io/nav-speculation/prefetch.html#prefetch-record-cancel-and-discard
  // Step 6: remove from document's prefetch records — handled by DOM's
  // subsequent Send__delete__.
  return IPC_OK();
}

void PrefetchRecordParent::ActorDestroy(ActorDestroyReason aReason) {
  LOG_SPECRULES(("PrefetchRecordParent::ActorDestroy: this=%p, reason=%d", this,
                 static_cast<int>(aReason)));
  auto* wgp = static_cast<WindowGlobalParent*>(Manager());
  if (wgp && mState == PrefetchState::Queued) {
    wgp->RemoveQueuedPrefetch(this);
    mState = PrefetchState::Canceled;
  }

  // Safety net: ensure the channel is canceled if we die mid-flight
  // (covers PWindowGlobal teardown, tab close, content process crash).
  bool freedSlot = false;
  if (mChannel && !mNavigationReading) {
    mChannel->Cancel(NS_BINDING_ABORTED);
    mChannel = nullptr;
    CloseBody(NS_BINDING_ABORTED);
    if (mState == PrefetchState::Ongoing) {
      mState = PrefetchState::Canceled;
    }
    freedSlot = true;
  }
  ReleaseCacheToken();

  // If a navigation is still reading the body, the prefetch keeps running. Its
  // data usage is then recorded in OnStopRequest, when the transfer size is
  // known.
  mDataUsagePending = !!mChannel;
  if (!mDataUsagePending) {
    RecordDataUsage();
  }

  // Only a record the child deleted on its own leaves its document alive, with
  // queued records that can use the slot.
  if (freedSlot && wgp && aReason == Deletion) {
    wgp->PumpPrefetchQueue();
  }
}

uint64_t PrefetchRecordParent::AccumulateTransferSize(nsIRequest* aRequest) {
  nsCOMPtr<nsIHttpChannel> http = do_QueryInterface(aRequest);
  if (!http) {
    return 0;
  }
  uint64_t size = 0;
  if (NS_FAILED(http->GetTransferSize(&size))) {
    return 0;
  }
  mTransferSize += size;
  return size;
}

void PrefetchRecordParent::RecordDataUsage() {
  nsAutoCString label;
  switch (mOutcome) {
    // A candidate rejected before AsyncOpen cost no data.
    case Outcome::NotStarted:
      return;
    case Outcome::Incomplete:
      label.AssignLiteral("incomplete");
      break;
    case Outcome::Unused:
      label.AssignLiteral("unused");
      break;
    case Outcome::Used:
      label.AssignLiteral("used");
      break;
  }

  glean::speculation_rules::prefetch_transfer_size.Get(label).Accumulate(
      mTransferSize);
}

}  // namespace mozilla::dom
