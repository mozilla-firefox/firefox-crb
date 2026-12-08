/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_PrefetchRecordParent_h
#define mozilla_dom_PrefetchRecordParent_h

#include "mozilla/Maybe.h"
#include "mozilla/OriginAttributes.h"
#include "mozilla/Span.h"
#include "mozilla/TimeStamp.h"
#include "mozilla/dom/PPrefetchRecordParent.h"
#include "mozilla/dom/PrefetchTypes.h"
#include "mozilla/dom/ReferrerPolicyBinding.h"
#include "nsCOMPtr.h"
#include "nsIAsyncOutputStream.h"
#include "nsIChannel.h"
#include "nsIChannelEventSink.h"
#include "nsIInputStream.h"
#include "nsIInterfaceRequestor.h"
#include "nsIReferrerInfo.h"
#include "nsIRequestObserver.h"
#include "nsIStreamListener.h"
#include "nsITimer.h"
#include "nsIURI.h"
#include "nsString.h"
#include "nsTArray.h"

class nsIAsyncInputStream;
class nsIPrincipal;

class nsINetworkInterceptController;

namespace mozilla::net {
class NavigationalPrefetchResponse;
}

namespace mozilla::dom {

class WindowGlobalParent;

// Parent-side actor for a speculation rules prefetch record.
// Authoritative: holds the prefetch record fields, opens the HTTP channel,
// and serves cache-key lookup at navigation activation.
//
// Spec:
// https://wicg.github.io/nav-speculation/prefetch.html#prefetch-record
class PrefetchRecordParent final : public PPrefetchRecordParent,
                                   public nsIStreamListener,
                                   public nsIInterfaceRequestor,
                                   public nsIChannelEventSink,
                                   public nsIOutputStreamCallback {
 public:
  NS_DECL_ISUPPORTS
  NS_DECL_NSIREQUESTOBSERVER
  NS_DECL_NSISTREAMLISTENER
  NS_DECL_NSIINTERFACEREQUESTOR
  NS_DECL_NSICHANNELEVENTSINK
  NS_DECL_NSIOUTPUTSTREAMCALLBACK

  // Called from WindowGlobalParent::AllocPPrefetchRecordParent.
  // aWGP is passed explicitly because Manager() is not yet set at alloc time.
  // Implements "start a referrer-initiated navigational prefetch".
  // Spec:
  // https://wicg.github.io/nav-speculation/prefetch.html#start-a-referrer-initiated-navigational-prefetch
  void Init(WindowGlobalParent* aWGP, const SpeculativePrefetchArgs& aArgs);

  // Opens the prefetch channel for a record that Init accepted.
  void StartFetch(WindowGlobalParent* aWGP);

  // Accessors for prefetch record fields
  // (https://wicg.github.io/nav-speculation/prefetch.html#prefetch-record) used
  // by Find / Wait / Activation algorithms.
  nsIURI* URL() const { return mURL; }
  PrefetchAnonymizationPolicy AnonymizationPolicy() const {
    return mAnonPolicy;
  }
  PrefetchState State() const { return mState; }
  PrefetchSource Source() const { return mSource; }
  const nsTArray<ExchangeRecord>& RedirectChain() const {
    return mRedirectChain;
  }
  const TimeStamp& ExpiryTime() const { return mExpiryTime; }
  const nsString& SourcePartitionKey() const { return mSourcePartitionKey; }
  const nsString& IsolatedPartitionKey() const { return mIsolatedPartitionKey; }
  bool HadConflictingCredentials() const { return mHadConflictingCredentials; }
  // The URL the held HTTP cache entry is stored under, or null if the record
  // holds no entry or the response was reached through redirects (the entry
  // then belongs to the last hop, which the navigation has to replay). This
  // can differ from URL() when the prefetch was served from a
  // No-Vary-Search-equivalent entry.
  already_AddRefed<nsIURI> CacheEntryURI() const;
  const nsTArray<Maybe<nsString>>& Tags() const { return mTags; }
  const nsString& NoVarySearchHint() const { return mNoVarySearchHint; }
  bool IsEligibleForPrefetch() const { return mIsEligibleForPrefetch; }
  bool FinalResponseHadNetworkTransfer() const {
    return mFinalResponseHadNetworkTransfer;
  }
  bool IsImmediate() const { return mIsImmediate; }

  // (https://wicg.github.io/nav-speculation/prefetch.html#prefetch-record-cancel-and-discard).
  mozilla::ipc::IPCResult RecvCancel();

  // Implements "trigger a prefetch status updated event".
  // Spec:
  // https://wicg.github.io/nav-speculation/prefetch.html#trigger-a-prefetch-status-updated-event
  void FirePrefetchStatusUpdated(bool aSuccess);

  // Cancels the fetch and marks state=Canceled. Idempotent.
  // Called by RecvCancel, the expiry timer,
  // WindowGlobalParent::DedupePrefetchRecords and
  // WindowGlobalParent::TryStartPrefetch.
  void MarkCanceled();

  // Called by WindowGlobalParent::AdmitPrefetchRecord when the record has to
  // wait for an in-flight slot before its fetch is started.
  void MarkQueued() { mState = PrefetchState::Queued; }

  // Called when a navigation activates this record.
  void MarkActivated() { mOutcome = Outcome::Used; }

  // Whether the prefetch's fetch is still running. A record completes at the
  // response head, so this stays true for a completed record until its body
  // has arrived.
  bool IsPrefetching() const { return !!mChannel; }

  // What a navigation can be served from right now.
  enum class NavigationSource : uint8_t {
    // Nothing, now or later: the record never started or was canceled.
    None,
    // Nothing yet, but waiting may help: the response head has not arrived,
    // or the body stream was taken or cut off and the prefetch has to finish.
    NotYet,
    // The body stream, while the body is still arriving.
    BodyStream,
    // The cache entry, once the prefetch has finished.
    CacheEntry,
  };

  NavigationSource SourceForNavigation() const {
    if (mState == PrefetchState::Ongoing) {
      return NavigationSource::NotYet;
    }
    if (mState != PrefetchState::Completed) {
      return NavigationSource::None;
    }
    if (!mChannel) {
      return NavigationSource::CacheEntry;
    }
    return mBodyReader ? NavigationSource::BodyStream
                       : NavigationSource::NotYet;
  }

  // Hands the response of a running prefetch to the one navigation served
  // from it. Until that navigation is done with the body, the prefetch is not
  // canceled or size-limited.
  // Returns null unless SourceForNavigation() is BodyStream.
  already_AddRefed<net::NavigationalPrefetchResponse> TakeNavigationResponse();

  // Implements "prefetch record matches a URL" using the completed response's
  // No-Vary-Search header.
  // Spec:
  // https://wicg.github.io/nav-speculation/prefetch.html#prefetch-record-matches-a-url
  bool MatchesURL(nsIURI* aURL) const;

  // Implements "prefetch record is expected to match a URL": the pre-response
  // variant used by "wait for a matching prefetch record" to check ongoing
  // records. Uses the rule's noVarySearchHint instead of the response header.
  // Spec:
  // https://wicg.github.io/nav-speculation/prefetch.html#prefetch-record-is-expected-to-match-a-url
  bool IsExpectedToMatch(nsIURI* aURL) const;

  // Matches using only candidate data available in both experiment branches.
  // Unlike IsExpectedToMatch, this never consults response data, which the
  // dry-run branch cannot observe.
  bool MatchesCandidateURL(nsIURI* aURL) const;

  void ActorDestroy(ActorDestroyReason aReason) override;

 private:
  bool IsCrossOriginToDocument(nsIURI* aURI) const;
  void PopulateIsolatedPartitionKey(mozilla::OriginAttributes& aAttrs);
  void ConfigureSecPurpose(nsIChannel* aChannel);
  void ConfigureSpeculationTags(nsIChannel* aChannel,
                                nsIPrincipal* aDocumentPrincipal,
                                bool aIsCrossSite);
  bool PrefetchIPAnonymizationPolicyRequiresAnonymity(nsIURI* aURI) const;
  void AppendRedirectChainEntry(nsIURI* aURI);
  void FillResponseOnLastEntry(nsIChannel* aChannel);
  bool FinalResponseSupportsPrefetch() const;
  // Whether a navigation took the body stream and is still reading it: the
  // pipe is open at both ends. False once the body has ended or the
  // navigation has dropped its reader.
  bool NavigationOwnsBody() const {
    return mBodyWriter && !mBodyReader &&
           NS_SUCCEEDED(mBodyWriter->StreamStatus());
  }
  void WaitForBodyWriter();
  void BufferBody(Span<const char> aData);
  uint32_t WriteBody(Span<const char> aData);
  void CloseBody(nsresult aStatus);
  static nsresult BufferBodySegment(nsIInputStream* aStream, void* aClosure,
                                    const char* aSegment, uint32_t aOffset,
                                    uint32_t aCount, uint32_t* aWritten);
  nsString ComputePartitionKeyForChannel(nsIChannel* aChannel) const;
  bool IsReferrerPolicySufficientlyStrict() const;
  void ReleaseCacheToken();
  bool MatchesNoVarySearchHint(nsIURI* aURL) const;
  uint64_t AccumulateTransferSize(nsIRequest* aRequest);
  void RecordDataUsage();

  // Prefetch record fields:
  // https://wicg.github.io/nav-speculation/prefetch.html#prefetch-record
  nsTArray<Maybe<nsString>> mTags;
  nsCOMPtr<nsIURI> mURL;
  PrefetchAnonymizationPolicy mAnonPolicy = PrefetchAnonymizationPolicy::None;
  nsCOMPtr<nsIReferrerInfo> mReferrerInfo;
  nsString mNoVarySearchHint;
  PrefetchSource mSource = PrefetchSource::SpeculationRules;
  PrefetchState mState = PrefetchState::Ongoing;
  // The prefetch's current channel; null once it has stopped.
  nsCOMPtr<nsIChannel> mChannel;
  // The two ends of a pipe that holds the body, at most the body size limit,
  // so that a navigation can be served while the body is still arriving:
  //
  //   prefetch's channel                           navigation's channel
  //     OnDataAvailable --> mBodyWriter ==pipe==> mBodyReader --> read
  //
  // The record always writes. It holds the read end only until a navigation
  // takes it, so which ends it holds is also the state of the handover:
  //
  //   mBodyReader  mBodyWriter
  //   null         null         No pipe: the response head has not arrived
  //                             yet, or the body stream has ended.
  //   set          set          Buffering: a navigation can take the body.
  //   null         set          Taken: a navigation has the read end. While
  //                             it keeps it open, see NavigationOwnsBody.
  //
  //            OnStartRequest             TakeNavigationResponse
  //   No pipe ----------------> Buffering ----------------------> Taken
  //      ^                          |                               |
  //      +--------------------- CloseBody --------------------------+
  //
  // CloseBody runs when the prefetch ends, when the body outgrows the pipe
  // while buffering, when the record is canceled, and when the navigation
  // closes its end. There is one pipe per record: after CloseBody, further
  // navigations are served from the cache entry.
  nsCOMPtr<nsIAsyncInputStream> mBodyReader;
  nsCOMPtr<nsIAsyncOutputStream> mBodyWriter;
  // Body data that did not fit into the pipe.
  nsCString mPendingBody;
  // The prefetch, while it is suspended until mPendingBody is written.
  nsCOMPtr<nsIRequest> mSuspendedPrefetch;
  // The prefetch's result, if it ended before mPendingBody was written.
  Maybe<nsresult> mPendingBodyEnd;
  // Keeps the response's HTTP cache entry alive so activation can be served
  // from it; no-store responses would otherwise be purged as expired.
  nsCOMPtr<nsISupports> mCacheToken;
  // Lazily built on the first nsINetworkInterceptController request: lets
  // the HTTP channel ask the service worker layer whether to intercept the
  // prefetch, so the controlling SW's fetch handler sees prefetch requests.
  nsCOMPtr<nsINetworkInterceptController> mInterceptController;
  // Cancels the record once it expires.
  nsCOMPtr<nsITimer> mExpiryTimer;
  nsTArray<ExchangeRecord> mRedirectChain;
  TimeStamp mStartTime;
  TimeStamp mExpiryTime;
  nsString mSourcePartitionKey;
  nsString mIsolatedPartitionKey;
  bool mHadConflictingCredentials = false;
  bool mIsEligibleForPrefetch = false;
  bool mIsImmediate = false;
  // Origin attributes the prefetch channel is opened with, computed by Init.
  OriginAttributes mFetchOriginAttributes;

  // Only moves forward, and unlike mState it survives a later MarkCanceled.
  enum class Outcome : uint8_t { NotStarted, Incomplete, Unused, Used };
  Outcome mOutcome = Outcome::NotStarted;

  // Tracks incoming body bytes for the body cap.
  uint64_t mBytesReceived = 0;

  // On-the-wire bytes, summed over the redirect chain.
  uint64_t mTransferSize = 0;
  bool mFinalResponseHadNetworkTransfer = false;
  // Set when the actor is destroyed while a navigation is still reading the
  // body; OnStopRequest then calls RecordDataUsage.
  bool mDataUsagePending = false;

 protected:
  ~PrefetchRecordParent() = default;
};

}  // namespace mozilla::dom

#endif  // mozilla_dom_PrefetchRecordParent_h
