/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/extensions/WebRequestNative.h"

#include "js/Array.h"
#include "js/PropertyAndElement.h"
#include "js/Wrapper.h"
#include "mozIThirdPartyUtil.h"
#include "mozilla/AutoRestore.h"
#include "mozilla/ClearOnShutdown.h"
#include "mozilla/Components.h"
#include "mozilla/Mutex.h"
#include "mozilla/ProfilerMarkers.h"
#include "mozilla/StaticPrefs_extensions.h"
#include "mozilla/dom/ContentParent.h"
#include "mozilla/dom/Promise.h"
#include "mozilla/dom/ToJSValue.h"
#include "mozilla/dom/WindowGlobalParent.h"
#include "mozilla/dom/ipc/StructuredCloneData.h"
#include "mozilla/extensions/WebExtensionPolicy.h"
#include "mozilla/extensions/WebRequestEventsChild.h"
#include "mozilla/extensions/WebRequestEventsParent.h"
#include "mozilla/extensions/WebRequestHeaders.h"
#include "mozilla/extensions/WebRequestResults.h"
#include "mozilla/net/HttpRequestInterceptor.h"
#include "nsContentUtils.h"
#include "nsIClassOfService.h"
#include "nsIHttpChannel.h"
#include "nsIKeyedUUIDMapper.h"
#include "nsITimer.h"
#include "nsPrintfCString.h"
#include "nsProxyRelease.h"
#include "xpcpublic.h"
#include "mozilla/StaticMutex.h"
#include "mozilla/StaticPtr.h"
#include "mozilla/dom/BrowsingContext.h"
#include "mozilla/dom/CanonicalBrowsingContext.h"
#include "mozilla/dom/Element.h"
#include "mozilla/dom/RootedDictionary.h"
#include "mozilla/dom/ScriptSettings.h"
#include "mozilla/extensions/ChannelWrapper.h"
#include "mozilla/extensions/WebRequestInfo.h"
#include "nsFrameLoaderOwner.h"
#include "nsTHashMap.h"
#include "nsTHashSet.h"

namespace mozilla::extensions {

using namespace dom;

static StaticMutex sTabsMutex MOZ_UNANNOTATED;
static StaticAutoPtr<nsTHashMap<uint64_t, WebRequestTabData>> sTabs;
static StaticRefPtr<WebRequestTabDataProvider> sTabDataProvider;

MOZ_CAN_RUN_SCRIPT_BOUNDARY
static bool ResolveTabData(uint64_t aBrowserId, WebRequestTabData& aOut) {
  MOZ_ASSERT(NS_IsMainThread());
  RefPtr<WebRequestTabDataProvider> provider = sTabDataProvider.get();
  if (!provider) {
    return false;
  }
  RefPtr<BrowsingContext> top =
      BrowsingContext::GetCurrentTopByBrowserId(aBrowserId);
  RefPtr<Element> browser =
      top ? top->Canonical()->GetEmbedderElement() : nullptr;
  if (!browser) {
    return false;
  }
  RootedDictionary<MozWebRequestTabData> result(RootingCx());
  IgnoredErrorResult rv;
  // The tab tracker throws for browsers that are going away, for example in
  // a closing window. Those are not cached, so the exception is not reported.
  provider->Call(*browser, result, rv, "WebRequestTabDataProvider",
                 CallbackObject::eRethrowExceptions);
  if (rv.Failed()) {
    return false;
  }
  aOut.mTabId = result.mTabId;
  aOut.mWindowId = result.mWindowId;
  return true;
}

static void Store(uint64_t aBrowserId, const WebRequestTabData& aData) {
  StaticMutexAutoLock lock(sTabsMutex);
  if (!sTabs) {
    sTabs = new nsTHashMap<uint64_t, WebRequestTabData>();
    ClearOnShutdown(&sTabs);
  }
  sTabs->InsertOrUpdate(aBrowserId, aData);
}

static StaticAutoPtr<nsTHashSet<uint64_t>> sTabsPending;

/* static */
WebRequestTabData WebRequestTabs::Get(WebRequestInfo& aInfo) {
  uint64_t browserId = aInfo.BrowserId();
  if (!browserId) {
    return {};
  }
  {
    StaticMutexAutoLock lock(sTabsMutex);
    if (sTabs) {
      if (auto entry = sTabs->Lookup(browserId)) {
        return entry.Data();
      }
    }
    if (!NS_IsMainThread()) {
      // The tab tracker pushes the tabs in advance (see updateTabData), so
      // this is a browser that is not in a tab, or a new one. Fill the cache
      // for later requests.
      PROFILER_MARKER_TEXT("WebRequestNative tab data miss", NETWORK, {},
                           nsPrintfCString("browserId %" PRIu64, browserId));
      if (sTabsPending && sTabsPending->EnsureInserted(browserId)) {
        NS_DispatchToMainThread(
            NS_NewRunnableFunction("WebRequestTabs::Fill", [browserId]() {
              WebRequestTabData data;
              bool ok = ResolveTabData(browserId, data);
              {
                StaticMutexAutoLock lock(sTabsMutex);
                if (sTabsPending) {
                  sTabsPending->Remove(browserId);
                }
              }
              if (ok) {
                Store(browserId, data);
              }
            }));
      }
      return {};
    }
  }
  WebRequestTabData data;
  if (!ResolveTabData(browserId, data)) {
    return {};
  }
  Store(browserId, data);
  return data;
}

/* static */
void WebRequestTabs::SetProvider(WebRequestTabDataProvider* aProvider) {
  MOZ_ASSERT(NS_IsMainThread());
  if (!sTabDataProvider) {
    ClearOnShutdown(&sTabDataProvider);
  }
  sTabDataProvider = aProvider;
  StaticMutexAutoLock lock(sTabsMutex);
  if (!sTabsPending) {
    sTabsPending = new nsTHashSet<uint64_t>();
    ClearOnShutdown(&sTabsPending);
  }
  if (sTabs) {
    sTabs->Clear();
  }
}

/* static */
void WebRequestTabs::Remove(uint64_t aBrowserId) {
  MOZ_ASSERT(NS_IsMainThread());
  StaticMutexAutoLock lock(sTabsMutex);
  if (sTabs) {
    sTabs->Remove(aBrowserId);
  }
}

/* static */
void WebRequestTabs::Update(uint64_t aBrowserId) {
  WebRequestTabData data;
  if (aBrowserId && ResolveTabData(aBrowserId, data)) {
    Store(aBrowserId, data);
  }
}

/* static */
void WebRequestNative::SetTabDataProvider(
    const GlobalObject& aGlobal, WebRequestTabDataProvider* aProvider) {
  WebRequestTabs::SetProvider(aProvider);
}

static uint64_t BrowserIdOf(Element& aBrowser) {
  RefPtr<nsFrameLoaderOwner> owner = do_QueryObject(&aBrowser);
  RefPtr<BrowsingContext> bc = owner ? owner->GetBrowsingContext() : nullptr;
  return bc ? bc->BrowserId() : 0;
}

/* static */
void WebRequestNative::UpdateTabData(const GlobalObject& aGlobal,
                                     Element& aBrowser) {
  WebRequestTabs::Update(BrowserIdOf(aBrowser));
}

/* static */
void WebRequestNative::RemoveTabData(const GlobalObject& aGlobal,
                                     Element& aBrowser) {
  if (uint64_t browserId = BrowserIdOf(aBrowser)) {
    WebRequestTabs::Remove(browserId);
  }
}

/* static */
void WebRequestNative::GetTabData(const GlobalObject& aGlobal,
                                  ChannelWrapper& aChannel,
                                  MozWebRequestTabData& aRetVal) {
  nsCOMPtr<nsIChannel> channel = aChannel.GetChannel();
  if (!channel) {
    return;
  }
  WebRequestInfo info(channel);
  WebRequestTabData data = WebRequestTabs::Get(info);
  aRetVal.mTabId = data.mTabId;
  aRetVal.mWindowId = data.mWindowId;
}

/*****************************************************************************
 * Native event dispatch
 *****************************************************************************/

using net::HttpInterceptContext;
using net::HttpInterceptGate;
using net::HttpInterceptionPoint;

namespace {

constexpr size_t kEventCount = size_t(WebRequestEvent::ErrorOccurred) + 1;

// onAuthRequired and onBeforeRedirect are always built by WebRequest.sys.mjs.
static bool IsNativeEvent(WebRequestEvent aEvent) {
  return aEvent != WebRequestEvent::AuthRequired &&
         aEvent != WebRequestEvent::BeforeRedirect;
}

// The events at the before-connect point, which have request headers.
static bool IsSendHeadersEvent(WebRequestEvent aEvent) {
  return aEvent == WebRequestEvent::SendHeaders ||
         aEvent == WebRequestEvent::BeforeSendHeaders;
}

static bool IsResponseHeadersEvent(WebRequestEvent aEvent) {
  return aEvent == WebRequestEvent::HeadersReceived ||
         aEvent == WebRequestEvent::ResponseStarted ||
         aEvent == WebRequestEvent::Completed;
}

struct NativeListener {
  // For registering traceable channels, on the main thread. Matching uses the
  // thread-safe cores.
  nsMainThreadPtrHandle<WebExtensionPolicy> mPolicy;
  RefPtr<WebExtensionPolicyCore> mPolicyCore;
  RefPtr<MatchPatternSetCore> mUrlsCore;
  Maybe<CopyableTArray<MozContentPolicyType>> mTypes;
  Maybe<bool> mIncognito;
  Maybe<int64_t> mTabId;
  Maybe<int64_t> mWindowId;
  bool mBlocking = false;
  bool mResponseHeaders = false;
  bool mRequestHeaders = false;
  bool mRegisterTraceableOnly = false;
  RefPtr<WebRequestEventsParent> mActor;
  nsCString mChildId;
  double mListenerId = 0;
};

// An immutable snapshot of the listeners of all events. Replaced as a whole
// when listeners change, so any thread can use it without locking.
struct ListenerSet {
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(ListenerSet)
  nsTArray<NativeListener> mListeners[kEventCount];
  bool mSendHeadersFromJS = false;

  const nsTArray<NativeListener>& For(WebRequestEvent aEvent) const {
    return mListeners[size_t(aEvent)];
  }

 private:
  ~ListenerSet() = default;
};

class PendingEvent;

// Built for one event before anything is queued.
struct LocalDetails {
  WebRequestEventsParent* mActor;
  bool mWithHeaders;
  MozWebRequestEventDetails mDetails;
};
struct LocalEvent {
  size_t mListener;
  size_t mDetails;
  bool mBlocking;
};
struct BuiltEvent {
  // Per listener: whether it matched.
  AutoTArray<bool, 4> mMatched;
  AutoTArray<LocalDetails, 1> mDetails;
  AutoTArray<LocalEvent, 1> mEvents;
};

// Parent process. Receives webRequest events from necko and ChannelWrapper
// and dispatches them to the WebExtension process.
//
// Threads: matching, building the details and applying results run on the
// channel's thread, which is the main thread today. The outgoing queue and
// the pending replies are guarded by mMutex. Sending, receiving and combining
// the results of blocking listeners happen on mTaskQueue, so a busy main
// thread only delays the interception itself and the resume of the channel.
class NativeDispatcher final : public net::HttpRequestInterceptor {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING_WITH_DELETE_ON_MAIN_THREAD(
      NativeDispatcher, override)

  static NativeDispatcher* Get();
  static NativeDispatcher* GetIfExists() {
    MOZ_ASSERT(NS_IsMainThread());
    return sInstance;
  }
  static already_AddRefed<NativeDispatcher> GetOffMainThread() {
    StaticMutexAutoLock lock(sInstanceMutex);
    return do_AddRef(sInstance.get());
  }

  void SetListeners(WebRequestEvent aEvent,
                    nsTArray<NativeListener>&& aListeners);
  void SetSendHeadersFromJS(bool aFromJS);
  void SetDocumentIdMapper(nsIKeyedUUIDMapper* aMapper);

  already_AddRefed<const ListenerSet> Listeners() const {
    MutexAutoLock lock(mListenersMutex);
    return do_AddRef(mListenerSet);
  }

  // Main thread. From ChannelWrapper's stream listener.
  void OnChannelEvent(ChannelWrapper* aWrapper, const nsAString& aType);
  // Main thread. Sends aEvent for the wrapper's channel. For onSendHeaders,
  // also runs the error check that ends the JS implementation's
  // onBeforeSendHeaders/onSendHeaders handling.
  void DispatchNamedEvent(ChannelWrapper* aWrapper, WebRequestEvent aEvent);
  // Channel thread: onSendHeaders after native onBeforeSendHeaders.
  void DispatchSendHeaders(nsIHttpChannel* aChannel);

  void Intercept(nsIHttpChannel* aChannel, HttpInterceptionPoint aPoint,
                 HttpInterceptContext& aContext) override;

  already_AddRefed<WebRequestEventsParent> ActorFor(ContentParent* aParent);
  // Main thread.
  void ActorDestroyed(uint64_t aContentParentId);
  // Task queue.
  void FailRepliesForActor(uint64_t aContentParentId);

  // Queues an event built by WebRequest.sys.mjs. If aPromise is given, it is
  // resolved with the listener result.
  void QueueClonedEvent(WebRequestEventsParent* aActor,
                        const nsACString& aChildId, double aListenerId,
                        const nsACString& aEventName,
                        dom::ipc::StructuredCloneData* aDetails,
                        Promise* aPromise, bool aUrgent);

  // Task queue. Results from the extension process.
  void OnResults(nsTArray<WebRequestEventResult>&& aResults,
                 nsTArray<NotNull<RefPtr<dom::ipc::StructuredCloneData>>>&&
                     aClonedResults);

 private:
  NativeDispatcher();
  ~NativeDispatcher() = default;

  void Shutdown();

  // Events for one extension process, sent as one HandleEvents message.
  struct ActorBatch {
    RefPtr<WebRequestEventsParent> mActor;
    nsTArray<MozWebRequestEventDetails> mDetails;
    nsTArray<NotNull<RefPtr<dom::ipc::StructuredCloneData>>> mClonedDetails;
    nsTArray<WebRequestQueuedEvent> mEvents;
  };
  ActorBatch& BatchForLocked(WebRequestEventsParent* aActor);

  // How long an event may wait in the queue so that it can share a message
  // with other events.
  enum class FlushDelay { None, Blocking, Notification };
  // Makes sure that the queue is sent within the given delay. Only dispatches
  // to the task queue if the flush has to happen earlier than already planned.
  void ScheduleFlushLocked(FlushDelay aDelay);
  // Task queue.
  void ArmFlushTimer();
  void Flush();

  struct PendingReply {
    uint64_t mActorId = 0;
    RefPtr<PendingEvent> mEvent;
    size_t mSlot = 0;
    nsMainThreadPtrHandle<Promise> mPromise;
  };
  using Reply = std::tuple<PendingReply, Maybe<WebRequestBlockingResponse>,
                           RefPtr<dom::ipc::StructuredCloneData>>;
  // Task queue.
  void CompleteReplies(nsTArray<Reply>&& aReplies);
  void FailReplies(const nsTArray<uint64_t>& aEventIds);

  Maybe<nsCString> DocumentIdFor(uint64_t aInnerWindowId);
  nsresult FillDetails(WebRequestInfo& aInfo, const WebRequestTabData& aTabData,
                       WebRequestEvent aEvent, bool aWithHeaders,
                       const nsAString* aError,
                       MozWebRequestEventDetails& aOut);
  // Matches the listeners and builds the details. Returns false if the event
  // is not sent at all.
  bool Build(const ListenerSet& aSet, WebRequestInfo& aInfo,
             WebRequestEvent aEvent, bool aBlockingPoint,
             const nsAString* aError, BuiltEvent& aOut);

  // Sends aEvent to the matching listeners. aContext is only passed for
  // events at an interception point, where blocking listeners hold the
  // request. aError is the error string for onErrorOccurred. Returns the
  // pending event if a blocking listener holds the channel.
  RefPtr<PendingEvent> DispatchEvent(const ListenerSet& aSet,
                                     WebRequestInfo& aInfo,
                                     WebRequestEvent aEvent,
                                     HttpInterceptContext* aContext,
                                     const nsAString* aError);

  static bool HasListeners(const ListenerSet& aSet, WebRequestEvent aEvent) {
    return !aSet.For(aEvent).IsEmpty();
  }

  static StaticRefPtr<NativeDispatcher> sInstance;
  static StaticMutex sInstanceMutex MOZ_UNANNOTATED;

  nsCOMPtr<nsISerialEventTarget> mTaskQueue;
  const nsCOMPtr<mozIThirdPartyUtil> mThirdPartyUtil;

  // Replaced on the main thread, read on any thread.
  mutable Mutex mListenersMutex MOZ_UNANNOTATED{"WebRequestNative::Listeners"};
  RefPtr<const ListenerSet> mListenerSet = new ListenerSet();

  // Main thread.
  UniquePtr<net::HttpInterceptorRegistration> mRegistration;
  nsTHashMap<uint64_t, RefPtr<WebRequestEventsParent>> mActors;

  Mutex mDocumentIdMutex MOZ_UNANNOTATED{"WebRequestNative::DocumentId"};
  nsCOMPtr<nsIKeyedUUIDMapper> mDocumentIdMapper;
  // Inner window id -> document id. Requests of a page mostly share a few.
  nsTHashMap<uint64_t, nsCString> mDocumentIds;

  Mutex mMutex MOZ_UNANNOTATED{"WebRequestNative"};
  nsTArray<ActorBatch> mBatches;
  // When the queued events have to be sent at the latest. Null if no flush
  // is planned.
  TimeStamp mFlushDeadline;
  uint64_t mNextEventId = 1;
  nsTHashMap<uint64_t, PendingReply> mPendingReplies;

  // Task queue.
  nsCOMPtr<nsITimer> mFlushTimer;
};

StaticRefPtr<NativeDispatcher> NativeDispatcher::sInstance;
StaticMutex NativeDispatcher::sInstanceMutex;

template <typename F>
static void RunOnMainThread(const char* aName, F&& aFunc) {
  if (NS_IsMainThread()) {
    aFunc();
    return;
  }
  NS_DispatchToMainThread(
      NS_NewRunnableFunction(aName, std::forward<F>(aFunc)));
}

static already_AddRefed<ChannelWrapper> WrapperFor(nsIHttpChannel* aChannel) {
  MOZ_RELEASE_ASSERT(NS_IsMainThread());
  nsIGlobalObject* global = xpc::NativeGlobal(xpc::PrivilegedJunkScope());
  RefPtr<ChannelWrapper> wrapper = ChannelWrapper::Get(global, aChannel);
  // After a redirect, the new channel inherits the old channel's wrapper
  // through its property bag. Retarget it, like the JS redirect sink does.
  nsCOMPtr<nsIChannel> wrappedChannel = wrapper->GetChannel();
  if (wrappedChannel != aChannel) {
    wrapper->SetChannel(aChannel);
  }
  return wrapper.forget();
}

// Runs ChannelWrapper::ErrorCheck if a wrapper exists, which fires the
// onErrorOccurred events of the listeners that observe the wrapper.
static void WrapperErrorCheck(nsIHttpChannel* aChannel) {
  RunOnMainThread("WebRequestNative::ErrorCheck",
                  [channel = nsCOMPtr{aChannel}]() {
                    if (RefPtr<ChannelWrapper> existing =
                            ChannelWrapper::GetIfExists(channel)) {
                      RefPtr<ChannelWrapper> wrapper = WrapperFor(channel);
                      wrapper->ErrorCheck();
                    }
                  });
}

static bool HasError(nsIChannel* aChannel) {
  nsresult status = NS_OK;
  return NS_SUCCEEDED(aChannel->GetStatus(&status)) && NS_FAILED(status);
}

// Collects the blocking listeners' results for one event and applies them in
// listener order, like HttpObserverManager.applyChanges. Created on the
// channel's thread. Results arrive on the dispatcher's task queue; once the
// next results in listener order are known, they are applied on the
// channel's thread.
class PendingEvent final {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(PendingEvent)

  PendingEvent(nsIHttpChannel* aChannel, const nsACString& aURL,
               WebRequestEvent aEvent,
               already_AddRefed<HttpInterceptGate> aGate)
      : mChannel(aChannel),
        mURL(aURL),
        mEvent(aEvent),
        mGate(aGate),
        mChannelThread(GetCurrentSerialEventTarget()),
        mStart(TimeStamp::Now()) {}

  // Channel thread, before the event is sent.
  size_t AddSlot(WebExtensionPolicyCore* aPolicy, bool aModifyHeaders) {
    mPolicies.AppendElement(aPolicy);
    mModifyHeaders.AppendElement(aModifyHeaders);
    mResults.AppendElement();
    return mResults.Length() - 1;
  }
  // The headers sent to the listeners, which header changes are relative to.
  void SetOriginalHeaders(const Sequence<MozHTTPHeader>& aHeaders) {
    if (mHeaderChanges) {
      return;
    }
    nsTArray<MozHTTPHeader> headers;
    headers.AppendElements(aHeaders);
    mHeaderChanges.emplace(mEvent == WebRequestEvent::HeadersReceived
                               ? WebRequestHeaderChanges::Kind::Response
                               : WebRequestHeaderChanges::Kind::Request,
                           std::move(headers));
  }
  // Fire onSendHeaders once the onBeforeSendHeaders changes are applied.
  void SetThenSendHeaders() { mThenSendHeaders = true; }
  void SetMarkerText(const nsACString& aText) { mMarkerText = aText; }

  // Task queue.
  void OnResult(size_t aIndex, Maybe<WebRequestBlockingResponse>&& aResult);

 private:
  ~PendingEvent() {
    if (mGate) {
      mGate->Open();
    }
    NS_ProxyRelease("PendingEvent::mChannel", mChannelThread,
                    mChannel.forget());
  }

  using ReadyResults =
      nsTArray<std::pair<size_t, Maybe<WebRequestBlockingResponse>>>;
  // Channel thread.
  void ApplyResults(ReadyResults&& aResults, bool aFinal);
  // Returns true if the request was canceled or redirected.
  bool Apply(size_t aSlot, const WebRequestBlockingResponse& aResponse);
  void Finish();

  // Channel thread.
  nsCOMPtr<nsIHttpChannel> mChannel;
  const nsCString mURL;
  const WebRequestEvent mEvent;
  RefPtr<HttpInterceptGate> mGate;
  const nsCOMPtr<nsISerialEventTarget> mChannelThread;
  nsTArray<RefPtr<WebExtensionPolicyCore>> mPolicies;
  nsTArray<bool> mModifyHeaders;
  Maybe<WebRequestHeaderChanges> mHeaderChanges;
  bool mThenSendHeaders = false;
  bool mDone = false;
  TimeStamp mStart;
  nsCString mMarkerText;

  // Task queue.
  struct Result {
    bool mHaveResult = false;
    Maybe<WebRequestBlockingResponse> mResponse;
  };
  nsTArray<Result> mResults;
  size_t mNext = 0;
};

void PendingEvent::OnResult(size_t aIndex,
                            Maybe<WebRequestBlockingResponse>&& aResult) {
  MOZ_ASSERT(!NS_IsMainThread());
  if (mResults[aIndex].mHaveResult) {
    return;
  }
  mResults[aIndex].mHaveResult = true;
  mResults[aIndex].mResponse = std::move(aResult);

  ReadyResults ready;
  bool haveChanges = false;
  while (mNext < mResults.Length() && mResults[mNext].mHaveResult) {
    Maybe<WebRequestBlockingResponse>& response = mResults[mNext].mResponse;
    if (response) {
      const auto& r = *response;
      haveChanges |= r.cancel() || r.upgradeToSecure() ||
                     !r.redirectUrl().IsEmpty() || r.requestHeaders() ||
                     r.responseHeaders();
    }
    ready.AppendElement(std::make_pair(mNext, std::move(response)));
    mNext++;
  }
  bool final = mNext == mResults.Length();
  if (!final && !haveChanges) {
    return;
  }
  mChannelThread->Dispatch(NS_NewRunnableFunction(
      "PendingEvent::ApplyResults",
      [self = RefPtr{this}, ready = std::move(ready), final]() mutable {
        self->ApplyResults(std::move(ready), final);
      }));
}

void PendingEvent::ApplyResults(ReadyResults&& aResults, bool aFinal) {
  if (mDone) {
    return;
  }
  for (auto& [slot, response] : aResults) {
    if (response && Apply(slot, *response)) {
      Finish();
      return;
    }
  }
  if (aFinal) {
    if (mThenSendHeaders) {
      if (RefPtr<NativeDispatcher> dispatcher =
              NativeDispatcher::GetOffMainThread()) {
        dispatcher->DispatchSendHeaders(mChannel);
      }
    }
    WrapperErrorCheck(mChannel);
    Finish();
  }
}

static void ToHeaderChanges(const nsTArray<WebRequestHeaderChangeIPC>& aIn,
                            nsTArray<WebRequestHeaderChange>& aOut) {
  for (const auto& in : aIn) {
    WebRequestHeaderChange* out = aOut.AppendElement();
    out->mName = in.name();
    out->mValue = in.value();
    out->mStop = in.stop();
  }
}

bool PendingEvent::Apply(size_t aSlot,
                         const WebRequestBlockingResponse& aResponse) {
  const WebExtensionPolicyCore* policy = mPolicies[aSlot];
  nsAutoCString addonId;
  policy->Id()->ToUTF8String(addonId);

  WebRequestBlockingResult result;
  result.mCancel = aResponse.cancel();
  result.mRedirectUrl = aResponse.redirectUrl();
  result.mUpgradeToSecure = aResponse.upgradeToSecure();
  if (result.mCancel || !result.mRedirectUrl.IsEmpty()) {
    // Like applyChanges, which resumes the channel before canceling or
    // redirecting it.
    Finish();
  }
  nsCOMPtr<nsIHttpChannel> channel = mChannel;
  WebRequestResultOutcome outcome =
      ApplyBlockingResult(mChannel, mEvent, result, policy, addonId,
                          [channel]() { WrapperErrorCheck(channel); });
  if (outcome != WebRequestResultOutcome::Continue) {
    return true;
  }

  const auto& headers = mEvent == WebRequestEvent::HeadersReceived
                            ? aResponse.responseHeaders()
                            : aResponse.requestHeaders();
  if (headers && mModifyHeaders[aSlot] && mHeaderChanges) {
    nsTArray<WebRequestHeaderChange> changes;
    ToHeaderChanges(*headers, changes);
    bool request = mEvent != WebRequestEvent::HeadersReceived;
    mHeaderChanges->Apply(
        policy, changes, mURL,
        [channel, request](const nsCString& aName, const nsCString& aValue,
                           bool aMerge) {
          return request ? channel->SetRequestHeader(aName, aValue, aMerge)
                         : WebRequestInfo::SetResponseHeader(channel, aName,
                                                             aValue, aMerge);
        });
  }
  return false;
}

void PendingEvent::Finish() {
  if (mDone) {
    return;
  }
  mDone = true;
  if (mGate) {
    PROFILER_MARKER_TEXT(
        "Extension Suspend", NETWORK,
        MarkerOptions(MarkerTiming::IntervalUntilNowFrom(mStart)), mMarkerText);
    mGate->Open();
    mGate = nullptr;
  }
}

Maybe<nsCString> NativeDispatcher::DocumentIdFor(uint64_t aInnerWindowId) {
  nsCOMPtr<nsIKeyedUUIDMapper> mapper;
  {
    MutexAutoLock lock(mDocumentIdMutex);
    if (auto entry = mDocumentIds.Lookup(aInnerWindowId)) {
      return Some(entry.Data());
    }
    mapper = mDocumentIdMapper;
  }
  nsAutoCString uuid;
  if (!mapper || NS_FAILED(mapper->ToUUID(aInnerWindowId, uuid))) {
    return Nothing();
  }
  MutexAutoLock lock(mDocumentIdMutex);
  if (mDocumentIdMapper != mapper) {
    return Some(nsCString(uuid));
  }
  if (mDocumentIds.Count() >= 256) {
    mDocumentIds.Clear();
  }
  mDocumentIds.InsertOrUpdate(aInnerWindowId, uuid);
  return Some(nsCString(uuid));
}

NativeDispatcher::NativeDispatcher()
    : mThirdPartyUtil(components::ThirdPartyUtil::Service()) {
  MOZ_ALWAYS_SUCCEEDS(NS_CreateBackgroundTaskQueue("WebRequestNative",
                                                   getter_AddRefs(mTaskQueue)));
}

/* static */
NativeDispatcher* NativeDispatcher::Get() {
  MOZ_ASSERT(NS_IsMainThread());
  if (!sInstance) {
    StaticMutexAutoLock lock(sInstanceMutex);
    sInstance = new NativeDispatcher();
    RunOnShutdown([] {
      sInstance->Shutdown();
      StaticMutexAutoLock lock(sInstanceMutex);
      sInstance = nullptr;
    });
  }
  return sInstance;
}

void NativeDispatcher::Shutdown() {
  mRegistration = nullptr;
  {
    MutexAutoLock lock(mListenersMutex);
    mListenerSet = new ListenerSet();
  }
  {
    MutexAutoLock lock(mMutex);
    mBatches.Clear();
    mPendingReplies.Clear();
  }
  for (auto& actor : mActors.Values()) {
    mTaskQueue->Dispatch(NS_NewRunnableFunction("WebRequestEventsParent::Close",
                                                [actor = RefPtr{actor}] {
                                                  if (actor->CanSend()) {
                                                    actor->Close();
                                                  }
                                                }));
  }
  mActors.Clear();
  mTaskQueue->Dispatch(NS_NewRunnableFunction(
      "WebRequestNative::CancelFlushTimer", [self = RefPtr{this}] {
        if (self->mFlushTimer) {
          self->mFlushTimer->Cancel();
          self->mFlushTimer = nullptr;
        }
      }));
}

void NativeDispatcher::SetListeners(WebRequestEvent aEvent,
                                    nsTArray<NativeListener>&& aListeners) {
  RefPtr<ListenerSet> set = new ListenerSet();
  {
    MutexAutoLock lock(mListenersMutex);
    for (size_t i = 0; i < kEventCount; i++) {
      if (i != size_t(aEvent)) {
        set->mListeners[i] = mListenerSet->mListeners[i].Clone();
      }
    }
    set->mSendHeadersFromJS = mListenerSet->mSendHeadersFromJS;
  }
  set->mListeners[size_t(aEvent)] = std::move(aListeners);
  bool wantRegistered = false;
  for (const auto& listeners : set->mListeners) {
    wantRegistered |= !listeners.IsEmpty();
  }
  {
    MutexAutoLock lock(mListenersMutex);
    mListenerSet = set;
  }
  if (wantRegistered && !mRegistration) {
    mRegistration = net::HttpRequestInterceptors::Register(this);
  } else if (!wantRegistered) {
    mRegistration = nullptr;
  }
}

already_AddRefed<WebRequestEventsParent> NativeDispatcher::ActorFor(
    ContentParent* aParent) {
  MOZ_ASSERT(NS_IsMainThread());
  uint64_t id = uint64_t(aParent->ChildID());
  if (auto entry = mActors.Lookup(id)) {
    return do_AddRef(entry.Data());
  }

  mozilla::ipc::Endpoint<PWebRequestEventsParent> parentEp;
  mozilla::ipc::Endpoint<PWebRequestEventsChild> childEp;
  if (NS_FAILED(PWebRequestEvents::CreateEndpoints(&parentEp, &childEp))) {
    return nullptr;
  }
  if (!aParent->SendInitWebRequestEvents(std::move(childEp))) {
    return nullptr;
  }
  auto actor = MakeRefPtr<WebRequestEventsParent>(id);
  mTaskQueue->Dispatch(NS_NewRunnableFunction(
      "WebRequestEventsParent::Bind",
      [actor, ep = std::move(parentEp)]() mutable { ep.Bind(actor); }));
  mActors.InsertOrUpdate(id, actor);
  return actor.forget();
}

void NativeDispatcher::ActorDestroyed(uint64_t aContentParentId) {
  MOZ_ASSERT(NS_IsMainThread());
  mActors.Remove(aContentParentId);
  RefPtr<ListenerSet> set = new ListenerSet();
  MutexAutoLock lock(mListenersMutex);
  for (size_t i = 0; i < kEventCount; i++) {
    for (const auto& listener : mListenerSet->mListeners[i]) {
      if (!listener.mActor ||
          listener.mActor->ContentParentId() != aContentParentId) {
        set->mListeners[i].AppendElement(listener);
      }
    }
  }
  set->mSendHeadersFromJS = mListenerSet->mSendHeadersFromJS;
  mListenerSet = set;
}

void NativeDispatcher::SetDocumentIdMapper(nsIKeyedUUIDMapper* aMapper) {
  MutexAutoLock lock(mDocumentIdMutex);
  mDocumentIdMapper = aMapper;
  mDocumentIds.Clear();
}

void NativeDispatcher::SetSendHeadersFromJS(bool aFromJS) {
  RefPtr<ListenerSet> set = new ListenerSet();
  MutexAutoLock lock(mListenersMutex);
  for (size_t i = 0; i < kEventCount; i++) {
    set->mListeners[i] = mListenerSet->mListeners[i].Clone();
  }
  set->mSendHeadersFromJS = aFromJS;
  mListenerSet = set;
}

void NativeDispatcher::FailRepliesForActor(uint64_t aContentParentId) {
  nsTArray<uint64_t> failed;
  {
    MutexAutoLock lock(mMutex);
    for (auto iter = mPendingReplies.ConstIter(); !iter.Done(); iter.Next()) {
      if (iter.Data().mActorId == aContentParentId) {
        failed.AppendElement(iter.Key());
      }
    }
  }
  FailReplies(failed);
}

NativeDispatcher::ActorBatch& NativeDispatcher::BatchForLocked(
    WebRequestEventsParent* aActor) {
  for (auto& batch : mBatches) {
    if (batch.mActor == aActor) {
      return batch;
    }
  }
  ActorBatch* batch = mBatches.AppendElement();
  batch->mActor = aActor;
  return *batch;
}

void NativeDispatcher::ScheduleFlushLocked(FlushDelay aDelay) {
  uint32_t delayMs = 0;
  switch (aDelay) {
    case FlushDelay::None:
      break;
    case FlushDelay::Blocking:
      delayMs = StaticPrefs::extensions_webRequest_native_batch_delay_ms();
      break;
    case FlushDelay::Notification:
      delayMs =
          StaticPrefs::extensions_webRequest_native_notification_delay_ms();
      break;
  }
  TimeStamp deadline =
      TimeStamp::Now() + TimeDuration::FromMilliseconds(delayMs);
  if (!mFlushDeadline.IsNull() && mFlushDeadline <= deadline) {
    return;
  }
  mFlushDeadline = deadline;
  if (delayMs == 0) {
    mTaskQueue->Dispatch(NS_NewRunnableFunction(
        "WebRequestNative::Flush", [self = RefPtr{this}] { self->Flush(); }));
  } else {
    mTaskQueue->Dispatch(NS_NewRunnableFunction(
        "WebRequestNative::ArmFlushTimer",
        [self = RefPtr{this}] { self->ArmFlushTimer(); }));
  }
}

void NativeDispatcher::ArmFlushTimer() {
  TimeStamp deadline;
  {
    MutexAutoLock lock(mMutex);
    deadline = mFlushDeadline;
  }
  if (deadline.IsNull()) {
    return;
  }
  TimeDuration remaining = deadline - TimeStamp::Now();
  if (remaining <= TimeDuration()) {
    Flush();
    return;
  }
  if (!mFlushTimer) {
    mFlushTimer = NS_NewTimer(mTaskQueue);
  }
  mFlushTimer->InitHighResolutionWithNamedFuncCallback(
      [](nsITimer*, void* aClosure) {
        static_cast<NativeDispatcher*>(aClosure)->Flush();
      },
      this, remaining, nsITimer::TYPE_ONE_SHOT,
      "WebRequestNative::FlushTimer"_ns);
}

void NativeDispatcher::Flush() {
  MOZ_ASSERT(mTaskQueue->IsOnCurrentThread());
  nsTArray<ActorBatch> batches;
  {
    MutexAutoLock lock(mMutex);
    batches = std::move(mBatches);
    mBatches = nsTArray<ActorBatch>();
    mFlushDeadline = TimeStamp();
  }
  if (batches.IsEmpty()) {
    return;
  }
  if (mFlushTimer) {
    mFlushTimer->Cancel();
  }
  nsTArray<uint64_t> failed;
  for (auto& batch : batches) {
    if (batch.mActor->CanSend()) {
      PROFILER_MARKER_TEXT(
          "WebRequestNative Send", NETWORK, {},
          nsPrintfCString("%zu events", batch.mEvents.Length()));
      (void)batch.mActor->SendHandleEvents(batch.mDetails, batch.mClonedDetails,
                                           batch.mEvents);
      continue;
    }
    for (const auto& event : batch.mEvents) {
      if (event.eventId()) {
        failed.AppendElement(event.eventId());
      }
    }
  }
  FailReplies(failed);
}

void NativeDispatcher::QueueClonedEvent(WebRequestEventsParent* aActor,
                                        const nsACString& aChildId,
                                        double aListenerId,
                                        const nsACString& aEventName,
                                        dom::ipc::StructuredCloneData* aDetails,
                                        Promise* aPromise, bool aUrgent) {
  MutexAutoLock lock(mMutex);
  ActorBatch& batch = BatchForLocked(aActor);
  batch.mClonedDetails.AppendElement(
      WrapNotNull(RefPtr<dom::ipc::StructuredCloneData>(aDetails)));
  uint64_t eventId = 0;
  if (aPromise) {
    eventId = mNextEventId++;
    PendingReply reply;
    reply.mActorId = aActor->ContentParentId();
    reply.mPromise = new nsMainThreadPtrHolder<Promise>(
        "WebRequestNative::PendingReply", aPromise);
    mPendingReplies.InsertOrUpdate(eventId, std::move(reply));
  }
  batch.mEvents.AppendElement(WebRequestQueuedEvent(
      eventId, nsCString(aChildId), aListenerId, nsCString(aEventName), -1,
      int32_t(batch.mClonedDetails.Length() - 1)));
  ScheduleFlushLocked(aUrgent    ? FlushDelay::None
                      : aPromise ? FlushDelay::Blocking
                                 : FlushDelay::Notification);
}

static void ResolveWithClone(Promise* aPromise,
                             dom::ipc::StructuredCloneData* aData);

void NativeDispatcher::CompleteReplies(nsTArray<Reply>&& aReplies) {
  nsTArray<std::pair<nsMainThreadPtrHandle<Promise>,
                     RefPtr<dom::ipc::StructuredCloneData>>>
      promises;
  for (auto& [reply, response, cloned] : aReplies) {
    if (reply.mEvent) {
      reply.mEvent->OnResult(reply.mSlot, std::move(response));
    } else {
      promises.AppendElement(
          std::make_pair(std::move(reply.mPromise), std::move(cloned)));
    }
  }
  if (promises.IsEmpty()) {
    return;
  }
  // Results for events built by WebRequest.sys.mjs go to the main thread,
  // where the JS that waits for them runs.
  NS_DispatchToMainThread(NS_NewRunnableFunction(
      "WebRequestNative::ResolvePromises", [promises = std::move(promises)]() {
        for (const auto& [promise, cloned] : promises) {
          ResolveWithClone(promise.get(), cloned);
        }
      }));
}

void NativeDispatcher::OnResults(
    nsTArray<WebRequestEventResult>&& aResults,
    nsTArray<NotNull<RefPtr<dom::ipc::StructuredCloneData>>>&& aClonedResults) {
  MOZ_ASSERT(mTaskQueue->IsOnCurrentThread());
  nsTArray<Reply> replies;
  {
    MutexAutoLock lock(mMutex);
    for (auto& result : aResults) {
      auto reply = mPendingReplies.Extract(result.eventId());
      if (!reply) {
        continue;
      }
      int32_t index = result.clonedResultIndex();
      RefPtr<dom::ipc::StructuredCloneData> cloned;
      if (index >= 0 && size_t(index) < aClonedResults.Length()) {
        cloned = aClonedResults[index].get();
      }
      replies.AppendElement(std::make_tuple(
          std::move(*reply), std::move(result.response()), std::move(cloned)));
    }
  }
  CompleteReplies(std::move(replies));
}

void NativeDispatcher::FailReplies(const nsTArray<uint64_t>& aEventIds) {
  if (aEventIds.IsEmpty()) {
    return;
  }
  nsTArray<Reply> replies;
  {
    MutexAutoLock lock(mMutex);
    for (uint64_t id : aEventIds) {
      if (auto reply = mPendingReplies.Extract(id)) {
        replies.AppendElement(
            std::make_tuple(std::move(*reply), Nothing(), nullptr));
      }
    }
  }
  CompleteReplies(std::move(replies));
}

nsresult NativeDispatcher::FillDetails(WebRequestInfo& aInfo,
                                       const WebRequestTabData& aTabData,
                                       WebRequestEvent aEvent,
                                       bool aWithHeaders,
                                       const nsAString* aError,
                                       MozWebRequestEventDetails& aOut) {
  MozWebRequestDetailsOptions options;
  options.mTabId = aTabData.mTabId;
  if (uint64_t id = aInfo.DocumentInnerWindowId()) {
    if (Maybe<nsCString> documentId = DocumentIdFor(id)) {
      options.mDocumentId.Construct(*documentId);
    }
  }
  if (uint64_t id = aInfo.ParentDocumentInnerWindowId()) {
    if (Maybe<nsCString> documentId = DocumentIdFor(id)) {
      options.mParentDocumentId.Construct(*documentId);
    }
  }
  if (aError) {
    options.mError.Construct(*aError);
  }
  nsresult rv = aInfo.FillEventDetails(aEvent, mThirdPartyUtil, options, aOut);
  if (NS_FAILED(rv)) {
    return rv;
  }
  if (aWithHeaders) {
    // Like WebRequest.sys.mjs, which leaves the headers out if they are not
    // available.
    nsTArray<MozHTTPHeader> headers;
    if (IsSendHeadersEvent(aEvent)) {
      if (NS_SUCCEEDED(aInfo.GetRequestHeaders(headers))) {
        aOut.mRequestHeaders.Construct().Assign(std::move(headers));
      }
    } else if (NS_SUCCEEDED(aInfo.GetResponseHeaders(headers))) {
      aOut.mResponseHeaders.Construct().Assign(std::move(headers));
    }
  }
  return NS_OK;
}

bool NativeDispatcher::Build(const ListenerSet& aSet, WebRequestInfo& aInfo,
                             WebRequestEvent aEvent, bool aBlockingPoint,
                             const nsAString* aError, BuiltEvent& aOut) {
  const auto& listeners = aSet.For(aEvent);
  if (aEvent != WebRequestEvent::ErrorOccurred && HasError(aInfo.Channel())) {
    return false;
  }
  Maybe<WebRequestTabData> tabData;
  auto getTabData = [&]() -> const WebRequestTabData& {
    if (!tabData) {
      tabData.emplace(WebRequestTabs::Get(aInfo));
    }
    return *tabData;
  };
  aOut.mMatched.SetLength(listeners.Length());
  for (size_t i = 0; i < listeners.Length(); i++) {
    const NativeListener& listener = listeners[i];
    aOut.mMatched[i] = false;
    if ((listener.mTabId && *listener.mTabId != getTabData().mTabId) ||
        (listener.mWindowId && *listener.mWindowId != getTabData().mWindowId)) {
      continue;
    }
    Maybe<Span<const MozContentPolicyType>> types;
    if (listener.mTypes) {
      types.emplace(*listener.mTypes);
    }
    if (!aInfo.Matches(types, listener.mUrlsCore, listener.mIncognito,
                       listener.mPolicyCore, /* aIsProxy */ false)) {
      continue;
    }
    aOut.mMatched[i] = true;
    if (listener.mRegisterTraceableOnly) {
      continue;
    }
    bool withHeaders =
        (IsResponseHeadersEvent(aEvent) && listener.mResponseHeaders) ||
        (IsSendHeadersEvent(aEvent) && listener.mRequestHeaders);
    size_t detailsIndex = aOut.mDetails.Length();
    for (size_t j = 0; j < aOut.mDetails.Length(); j++) {
      if (aOut.mDetails[j].mActor == listener.mActor &&
          aOut.mDetails[j].mWithHeaders == withHeaders) {
        detailsIndex = j;
        break;
      }
    }
    if (detailsIndex == aOut.mDetails.Length()) {
      LocalDetails* out = aOut.mDetails.AppendElement();
      out->mActor = listener.mActor;
      out->mWithHeaders = withHeaders;
      if (NS_FAILED(FillDetails(aInfo, getTabData(), aEvent, withHeaders,
                                aError, out->mDetails))) {
        // Like WebRequest.sys.mjs, where an exception while building the
        // details ends the event.
        return false;
      }
    }
    LocalEvent& event = *aOut.mEvents.AppendElement();
    event.mListener = i;
    event.mDetails = detailsIndex;
    event.mBlocking = listener.mBlocking && aBlockingPoint;
  }
  return true;
}

void NativeDispatcher::Intercept(nsIHttpChannel* aChannel,
                                 HttpInterceptionPoint aPoint,
                                 HttpInterceptContext& aContext) {
  RefPtr<const ListenerSet> set = Listeners();
  WebRequestInfo info(aChannel);
  switch (aPoint) {
    case HttpInterceptionPoint::BeforeConnect: {
      bool sendHeaders = HasListeners(*set, WebRequestEvent::SendHeaders) &&
                         !set->mSendHeadersFromJS;
      if (HasListeners(*set, WebRequestEvent::BeforeSendHeaders)) {
        RefPtr<PendingEvent> pending = DispatchEvent(
            *set, info, WebRequestEvent::BeforeSendHeaders, &aContext, nullptr);
        if (pending && sendHeaders) {
          // onSendHeaders reports the headers after the changes.
          pending->SetThenSendHeaders();
          return;
        }
      }
      if (!sendHeaders) {
        return;
      }
      DispatchEvent(*set, info, WebRequestEvent::SendHeaders, nullptr, nullptr);
      WrapperErrorCheck(aChannel);
      return;
    }
    case HttpInterceptionPoint::ExamineResponse:
    case HttpInterceptionPoint::ExamineMergedResponse:
    case HttpInterceptionPoint::ExamineCachedResponse: {
      if (aPoint != HttpInterceptionPoint::ExamineResponse) {
        // The native notification events need fromCache too, so set it like
        // WebRequest.sys.mjs's examine observer does, even without
        // onHeadersReceived listeners.
        WebRequestInfo::SetFromCache(aChannel, true);
      }
      if (HasListeners(*set, WebRequestEvent::HeadersReceived)) {
        DispatchEvent(*set, info, WebRequestEvent::HeadersReceived, &aContext,
                      nullptr);
      }
      return;
    }
    case HttpInterceptionPoint::ModifyRequest:
      break;
  }

  bool needNotifications =
      HasListeners(*set, WebRequestEvent::ResponseStarted) ||
      HasListeners(*set, WebRequestEvent::Completed) ||
      HasListeners(*set, WebRequestEvent::ErrorOccurred);
  if (!needNotifications &&
      !HasListeners(*set, WebRequestEvent::BeforeRequest)) {
    return;
  }
  if (needNotifications) {
    // The notification events come from ChannelWrapper's stream listener on
    // the main thread. The listener is attached before the request is
    // resumed, so it is in place before the response arrives.
    RunOnMainThread("WebRequestNative::SetNativeEvents",
                    [channel = nsCOMPtr{aChannel}]() {
                      RefPtr<ChannelWrapper> wrapper = WrapperFor(channel);
                      wrapper->SetNativeEvents();
                    });
  }
  DispatchEvent(*set, info, WebRequestEvent::BeforeRequest, &aContext, nullptr);
}

void NativeDispatcher::OnChannelEvent(ChannelWrapper* aWrapper,
                                      const nsAString& aType) {
  MOZ_ASSERT(NS_IsMainThread());
  nsCOMPtr<nsIChannel> wrapped = aWrapper->GetChannel();
  nsCOMPtr<nsIHttpChannel> channel = do_QueryInterface(wrapped);
  if (!channel) {
    return;
  }
  WebRequestInfo info(channel);
  RefPtr<const ListenerSet> set = Listeners();
  if (aType.EqualsLiteral("start")) {
    DispatchEvent(*set, info, WebRequestEvent::ResponseStarted, nullptr,
                  nullptr);
  } else if (aType.EqualsLiteral("stop")) {
    DispatchEvent(*set, info, WebRequestEvent::Completed, nullptr, nullptr);
  } else if (aType.EqualsLiteral("error")) {
    nsAutoString error;
    aWrapper->GetErrorString(error);
    DispatchEvent(*set, info, WebRequestEvent::ErrorOccurred, nullptr, &error);
  }
}

void NativeDispatcher::DispatchSendHeaders(nsIHttpChannel* aChannel) {
  RefPtr<const ListenerSet> set = Listeners();
  if (!HasListeners(*set, WebRequestEvent::SendHeaders)) {
    return;
  }
  WebRequestInfo info(aChannel);
  DispatchEvent(*set, info, WebRequestEvent::SendHeaders, nullptr, nullptr);
}

void NativeDispatcher::DispatchNamedEvent(ChannelWrapper* aWrapper,
                                          WebRequestEvent aEvent) {
  nsCOMPtr<nsIChannel> wrapped = aWrapper->GetChannel();
  nsCOMPtr<nsIHttpChannel> channel = do_QueryInterface(wrapped);
  if (!channel) {
    return;
  }
  WebRequestInfo info(channel);
  RefPtr<const ListenerSet> set = Listeners();
  DispatchEvent(*set, info, aEvent, nullptr, nullptr);
  if (aEvent == WebRequestEvent::SendHeaders) {
    aWrapper->ErrorCheck();
  }
}

RefPtr<PendingEvent> NativeDispatcher::DispatchEvent(
    const ListenerSet& aSet, WebRequestInfo& aInfo, WebRequestEvent aEvent,
    HttpInterceptContext* aContext, const nsAString* aError) {
  const auto& listeners = aSet.For(aEvent);
  if (listeners.IsEmpty()) {
    return nullptr;
  }

  BuiltEvent built;
  if (!Build(aSet, aInfo, aEvent, !!aContext, aError, built)) {
    return nullptr;
  }

  nsCOMPtr<nsIHttpChannel> channel = do_QueryInterface(aInfo.Channel());
  // Traceable channels are registered on the main thread, before the event
  // is queued, so that a filterResponseData() call from the listener finds
  // the channel.
  nsTArray<nsMainThreadPtrHandle<WebExtensionPolicy>> traceable;
  for (size_t i = 0; i < listeners.Length(); i++) {
    if (built.mMatched[i] && (listeners[i].mRegisterTraceableOnly ||
                              (listeners[i].mBlocking && aContext))) {
      traceable.AppendElement(listeners[i].mPolicy);
    }
  }
  if (!traceable.IsEmpty()) {
    RunOnMainThread("WebRequestNative::RegisterTraceableChannel",
                    [channel, traceable = std::move(traceable)]() {
                      RefPtr<ChannelWrapper> wrapper = WrapperFor(channel);
                      for (const auto& policy : traceable) {
                        wrapper->RegisterTraceableChannel(*policy);
                      }
                    });
  }
  if (built.mEvents.IsEmpty()) {
    return nullptr;
  }

  NS_ConvertUTF16toUTF8 url(aInfo.FinalURL().Spec());
  RefPtr<PendingEvent> pending;
  bool urgent = false;
  nsAutoCString suspenders;
  AutoTArray<size_t, 1> slots;
  for (const auto& event : built.mEvents) {
    size_t slot = 0;
    if (event.mBlocking) {
      const NativeListener& listener = listeners[event.mListener];
      const MozWebRequestEventDetails& details =
          built.mDetails[event.mDetails].mDetails;
      if (!pending) {
        pending = new PendingEvent(channel, url, aEvent, aContext->Hold());
        urgent = details.mUrgentSend;
      }
      bool modifyHeaders = (aEvent == WebRequestEvent::HeadersReceived &&
                            listener.mResponseHeaders) ||
                           (aEvent == WebRequestEvent::BeforeSendHeaders &&
                            listener.mRequestHeaders);
      slot = pending->AddSlot(listener.mPolicyCore, modifyHeaders);
      if (modifyHeaders) {
        const auto& headers = aEvent == WebRequestEvent::HeadersReceived
                                  ? details.mResponseHeaders
                                  : details.mRequestHeaders;
        if (headers.WasPassed()) {
          pending->SetOriginalHeaders(headers.Value());
        }
      }
      if (!suspenders.IsEmpty()) {
        suspenders.AppendLiteral(", ");
      }
      nsAutoCString id;
      listener.mPolicyCore->Id()->ToUTF8String(id);
      suspenders.Append(id);
    }
    slots.AppendElement(slot);
  }

  if (pending && profiler_thread_is_being_profiled_for_markers()) {
    pending->SetMarkerText(nsPrintfCString(
        "%s %s by %s (chanId: %" PRIu64 ") [native]",
        WebRequestEventName(aEvent), url.get(), suspenders.get(),
        WebRequestInfo::RequestIdFor(aInfo.Channel())));
  }

  MutexAutoLock lock(mMutex);
  AutoTArray<int32_t, 1> batchIndexes;
  batchIndexes.SetLength(built.mDetails.Length());
  for (auto& index : batchIndexes) {
    index = -1;
  }
  for (size_t i = 0; i < built.mEvents.Length(); i++) {
    const LocalEvent& event = built.mEvents[i];
    const NativeListener& listener = listeners[event.mListener];
    ActorBatch& batch = BatchForLocked(listener.mActor);
    int32_t& detailsIndex = batchIndexes[event.mDetails];
    if (detailsIndex < 0) {
      batch.mDetails.AppendElement(
          std::move(built.mDetails[event.mDetails].mDetails));
      detailsIndex = int32_t(batch.mDetails.Length() - 1);
    }
    uint64_t eventId = 0;
    if (event.mBlocking) {
      eventId = mNextEventId++;
      PendingReply reply;
      reply.mActorId = listener.mActor->ContentParentId();
      reply.mEvent = pending;
      reply.mSlot = slots[i];
      mPendingReplies.InsertOrUpdate(eventId, std::move(reply));
    }
    batch.mEvents.AppendElement(WebRequestQueuedEvent(
        eventId, listener.mChildId, listener.mListenerId,
        nsCString(WebRequestEventName(aEvent)), detailsIndex, -1));
  }
  ScheduleFlushLocked(!pending ? FlushDelay::Notification
                      : urgent ? FlushDelay::None
                               : FlushDelay::Blocking);
  return pending;
}

}  // namespace

void WebRequestNativeOnChannelEvent(ChannelWrapper* aWrapper,
                                    const nsAString& aType) {
  if (auto* dispatcher = NativeDispatcher::GetIfExists()) {
    dispatcher->OnChannelEvent(aWrapper, aType);
  }
}

/*****************************************************************************
 * IPC actors
 *****************************************************************************/

mozilla::ipc::IPCResult WebRequestEventsParent::RecvEventResults(
    nsTArray<WebRequestEventResult>&& aResults,
    nsTArray<NotNull<RefPtr<dom::ipc::StructuredCloneData>>>&& aClonedResults) {
  if (RefPtr<NativeDispatcher> dispatcher =
          NativeDispatcher::GetOffMainThread()) {
    dispatcher->OnResults(std::move(aResults), std::move(aClonedResults));
  }
  return IPC_OK();
}

void WebRequestEventsParent::ActorDestroy(ActorDestroyReason aWhy) {
  if (RefPtr<NativeDispatcher> dispatcher =
          NativeDispatcher::GetOffMainThread()) {
    dispatcher->FailRepliesForActor(mContentParentId);
  }
  NS_DispatchToMainThread(NS_NewRunnableFunction(
      "WebRequestEventsParent::ActorDestroy", [id = mContentParentId] {
        if (auto* dispatcher = NativeDispatcher::GetIfExists()) {
          dispatcher->ActorDestroyed(id);
        }
      }));
}

namespace {
static void ResolveWithClone(Promise* aPromise,
                             dom::ipc::StructuredCloneData* aData) {
  if (!aData) {
    aPromise->MaybeResolveWithUndefined();
    return;
  }
  AutoJSAPI jsapi;
  if (!jsapi.Init(aPromise->GetGlobalObject())) {
    aPromise->MaybeResolveWithUndefined();
    return;
  }
  JS::Rooted<JS::Value> value(jsapi.cx());
  ErrorResult rv;
  aData->Read(jsapi.cx(), &value, rv);
  if (rv.MaybeSetPendingException(jsapi.cx())) {
    jsapi.ReportException();
    aPromise->MaybeResolveWithUndefined();
    return;
  }
  aPromise->MaybeResolve(value);
}
}  // namespace

/*****************************************************************************
 * WebRequestNative WebIDL namespace: native dispatch
 *****************************************************************************/

/* static */
void WebRequestNative::SetListeners(
    const GlobalObject& aGlobal, const nsACString& aEventName,
    const Sequence<MozWebRequestNativeListener>& aListeners, ErrorResult& aRv) {
  Maybe<WebRequestEvent> event = WebRequestEventFromName(aEventName);
  if (!XRE_IsParentProcess() || !event || !IsNativeEvent(*event)) {
    aRv.ThrowNotSupportedError("Unsupported event");
    return;
  }

  NativeDispatcher* dispatcher = NativeDispatcher::Get();
  nsTArray<NativeListener> listeners;
  for (const auto& in : aListeners) {
    RefPtr<ContentParent> contentParent;
    if (!in.mRegisterTraceableOnly) {
      if (in.mWindowGlobal.WasPassed()) {
        contentParent = in.mWindowGlobal.Value().GetContentParent();
      }
      if (!contentParent) {
        aRv.ThrowInvalidStateError("Listener is not in a remote process");
        return;
      }
    }
    NativeListener& out = *listeners.AppendElement();
    out.mRegisterTraceableOnly = in.mRegisterTraceableOnly;
    out.mPolicy = new nsMainThreadPtrHolder<WebExtensionPolicy>(
        "NativeListener::mPolicy", in.mPolicy);
    out.mPolicyCore = in.mPolicy->Core();
    if (!in.mFilter.mTypes.IsNull()) {
      out.mTypes.emplace();
      out.mTypes->AppendElements(in.mFilter.mTypes.Value());
    }
    if (in.mFilter.mUrls) {
      out.mUrlsCore = in.mFilter.mUrls->Core();
    }
    if (!in.mFilter.mIncognito.IsNull()) {
      out.mIncognito = Some(in.mFilter.mIncognito.Value());
    }
    if (!in.mTabId.IsNull()) {
      out.mTabId = Some(in.mTabId.Value());
    }
    if (!in.mWindowId.IsNull()) {
      out.mWindowId = Some(in.mWindowId.Value());
    }
    out.mBlocking = in.mBlocking;
    out.mResponseHeaders = in.mResponseHeaders;
    out.mRequestHeaders = in.mRequestHeaders;
    out.mChildId = in.mChildId;
    out.mListenerId = in.mListenerId;
    if (out.mRegisterTraceableOnly) {
      continue;
    }
    out.mActor = dispatcher->ActorFor(contentParent);
    if (!out.mActor) {
      aRv.ThrowOperationError("Failed to connect to the extension process");
      return;
    }
  }
  dispatcher->SetListeners(*event, std::move(listeners));
}

/* static */
void WebRequestNative::SetSendHeadersFromJS(const GlobalObject& aGlobal,
                                            bool aFromJS) {
  if (XRE_IsParentProcess()) {
    NativeDispatcher::Get()->SetSendHeadersFromJS(aFromJS);
  }
}

/* static */
void WebRequestNative::DispatchChannelEvent(const GlobalObject& aGlobal,
                                            ChannelWrapper& aChannel,
                                            const nsACString& aEventName,
                                            ErrorResult& aRv) {
  Maybe<WebRequestEvent> event = WebRequestEventFromName(aEventName);
  auto* dispatcher = NativeDispatcher::GetIfExists();
  if (!event || !IsNativeEvent(*event) || !dispatcher) {
    aRv.ThrowNotSupportedError("Unsupported event");
    return;
  }
  dispatcher->DispatchNamedEvent(&aChannel, *event);
}

/* static */
void WebRequestNative::SetDocumentIdKey(const GlobalObject& aGlobal,
                                        const Sequence<uint8_t>& aKey,
                                        ErrorResult& aRv) {
  if (!XRE_IsParentProcess()) {
    aRv.ThrowNotSupportedError("Parent process only");
    return;
  }
  nsresult rv;
  nsCOMPtr<nsIKeyedUUIDMapper> mapper =
      do_CreateInstance("@mozilla.org/keyed-uuid-mapper;1", &rv);
  if (NS_FAILED(rv)) {
    aRv.Throw(rv);
    return;
  }
  rv = mapper->Init(aKey);
  if (NS_FAILED(rv)) {
    aRv.Throw(rv);
    return;
  }
  NativeDispatcher::Get()->SetDocumentIdMapper(mapper);
}

/* static */
already_AddRefed<Promise> WebRequestNative::DispatchClonedEvent(
    const GlobalObject& aGlobal, const MozWebRequestNativeTarget& aTarget,
    const nsACString& aEventName, JS::Handle<JS::Value> aDetails,
    bool aWantsReply, bool aUrgent, ErrorResult& aRv) {
  if (!XRE_IsParentProcess()) {
    aRv.ThrowNotSupportedError("Parent process only");
    return nullptr;
  }
  nsCOMPtr<nsIGlobalObject> global = do_QueryInterface(aGlobal.GetAsSupports());
  RefPtr<Promise> promise = Promise::Create(global, aRv);
  if (aRv.Failed()) {
    return nullptr;
  }
  RefPtr<ContentParent> contentParent =
      aTarget.mWindowGlobal->GetContentParent();
  if (!contentParent) {
    aRv.ThrowInvalidStateError("Listener is not in a remote process");
    return nullptr;
  }
  auto data = MakeRefPtr<dom::ipc::StructuredCloneData>();
  data->Write(aGlobal.Context(), aDetails, aRv);
  if (aRv.Failed()) {
    return nullptr;
  }
  NativeDispatcher* dispatcher = NativeDispatcher::Get();
  RefPtr<WebRequestEventsParent> actor = dispatcher->ActorFor(contentParent);
  if (!actor) {
    aRv.ThrowOperationError("Failed to connect to the extension process");
    return nullptr;
  }
  dispatcher->QueueClonedEvent(
      actor, aTarget.mChildId, aTarget.mListenerId, aEventName, data,
      aWantsReply ? promise.get() : nullptr, aWantsReply && aUrgent);
  if (!aWantsReply) {
    promise->MaybeResolveWithUndefined();
  }
  return promise.forget();
}

}  // namespace mozilla::extensions
