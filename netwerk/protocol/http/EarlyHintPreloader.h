/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_net_EarlyHintPreloader_h
#define mozilla_net_EarlyHintPreloader_h

#include <functional>

#include "NeckoCommon.h"
#include "mozilla/Maybe.h"
#include "mozilla/PreloadHashKey.h"
#include "mozilla/Result.h"
#include "mozilla/UniquePtr.h"
#include "mozilla/dom/ClientInfo.h"
#include "mozilla/dom/FetchPriority.h"
#include "mozilla/dom/ipc/IdType.h"
#include "mozilla/net/NeckoChannelParams.h"
#include "nsHashtablesFwd.h"
#include "nsIChannelEventSink.h"
#include "nsIInterfaceRequestor.h"
#include "nsIMultiPartChannel.h"
#include "nsIRedirectResultListener.h"
#include "nsIStreamListener.h"
#include "nsITimer.h"
#include "nsNetUtil.h"

class nsAttrValue;
class nsICookieJarSettings;
class nsILoadContext;
class nsIPrincipal;
class nsIReferrerInfo;

namespace mozilla::dom {
class CanonicalBrowsingContext;
}

namespace mozilla::net {

class EarlyHintPreloader;
class EarlyHintConnectArgs;
class ParentChannelListener;
struct LinkHeader;

// class keeping track of all ongoing early hints
class OngoingEarlyHints final {
 public:
  NS_INLINE_DECL_REFCOUNTING(OngoingEarlyHints)

  OngoingEarlyHints() = default;

  // returns whether a preload with that key already existed
  bool Contains(const PreloadHashKey& aKey);
  bool Add(const PreloadHashKey& aKey, RefPtr<EarlyHintPreloader> aPreloader);

  void CancelAll(const nsACString& aReason);

  // Starts the preloads that were created with aDeferOpen, dropping those
  // that the policies in aPolicyClientInfo don't allow, or all of them if it
  // is null.
  void OpenDeferred(const Maybe<dom::ClientInfo>* aPolicyClientInfo);

  // Registers all channels and returns the connect args of those content
  // asks for by id.  Preloads the parent found in the document are instead
  // matched by URL to the requests of the tab aBrowserId.
  void RegisterLinksAndGetConnectArgs(
      dom::ContentParentId aCpId, uint64_t aBrowserId,
      nsTArray<EarlyHintConnectArgs>& aOutLinks);

 private:
  ~OngoingEarlyHints() = default;

  // We need to do two things requiring two separate variables to keep track of
  // preloads:
  //  - deduplicate Link headers when starting preloads, therefore we store them
  //    hashset with PreloadHashKey to look up whether we started the preload
  //    already
  //  - pass link headers in order they were received when passing all started
  //    preloads to the content process, therefore we store them in a nsTArray
  nsTHashSet<PreloadHashKey> mStartedPreloads;
  nsTArray<RefPtr<EarlyHintPreloader>> mPreloaders;
};

class EarlyHintPreloader final : public nsIStreamListener,
                                 public nsIChannelEventSink,
                                 public nsIRedirectResultListener,
                                 public nsIInterfaceRequestor,
                                 public nsIMultiPartChannelListener,
                                 public nsINamed,
                                 public nsITimerCallback,
                                 public HttpChannelSecurityWarningReporter {
 public:
  NS_DECL_ISUPPORTS
  NS_DECL_NSIREQUESTOBSERVER
  NS_DECL_NSISTREAMLISTENER
  NS_DECL_NSICHANNELEVENTSINK
  NS_DECL_NSIREDIRECTRESULTLISTENER
  NS_DECL_NSIINTERFACEREQUESTOR
  NS_DECL_NSIMULTIPARTCHANNELLISTENER
  // required by NS_DECL_NSITIMERCALLBACK
  NS_DECL_NSINAMED
  NS_DECL_NSITIMERCALLBACK

  // Warnings reported before a consumer connects are kept and passed on to it,
  // as the console of the document isn't known yet.
  [[nodiscard]] nsresult ReportSecurityMessage(
      const nsAString& aMessageTag, const nsAString& aMessageCategory) override;
  [[nodiscard]] nsresult LogBlockedCORSRequest(const nsAString& aMessage,
                                               const nsACString& aCategory,
                                               bool aIsWarning) override;
  [[nodiscard]] nsresult LogMimeTypeMismatch(
      const nsACString& aMessageName, bool aWarning, const nsAString& aURL,
      const nsAString& aContentType) override;

 public:
  // Returns a ClientInfo carrying the policies of the response's CSP and
  // Connection-Allowlist headers, for checking preloads against them, or
  // Nothing() if the response has neither.
  static Result<Maybe<dom::ClientInfo>, nsresult> PolicyClientInfo(
      nsIPrincipal* aPrincipal, nsIURI* aBaseURI, const nsACString& aCSPHeader,
      const nsACString& aConnectionAllowlistHeader);

  // Create and insert a preload into OngoingEarlyHints if the same preload
  // wasn't already issued and the LinkHeader can be parsed correctly.  With
  // aDeferOpen, aPolicyClientInfo is ignored and
  // OngoingEarlyHints::OpenDeferred starts it.
  static void MaybeCreateAndInsertPreload(
      OngoingEarlyHints* aOngoingEarlyHints, const LinkHeader& aHeader,
      nsIURI* aBaseURI, nsIPrincipal* aPrincipal,
      nsICookieJarSettings* aCookieJarSettings,
      const nsACString& aReferrerPolicy,
      const Maybe<dom::ClientInfo>& aPolicyClientInfo,
      uint64_t aBrowsingContextID,
      dom::CanonicalBrowsingContext* aLoadingBrowsingContext,
      bool aIsModulepreload, bool aBlocking, const nsAString& aInitiatorType,
      bool aDeferOpen);

  // register Channel to EarlyHintRegistrar. Returns true and sets connect args
  // if successful
  bool Register(dom::ContentParentId aCpId, EarlyHintConnectArgs& aOut);

  // Allows EarlyHintRegistrar to check if the correct content process accesses
  // this preload. Preventing compromised content processes to access Early Hint
  // preloads from other origins
  bool IsFromContentParent(dom::ContentParentId aCpId) const;

  // Whether the parent found the preload in the document rather than in a 103
  // response.
  bool IsDocumentHint() const { return !mInitiatorType.IsEmpty(); }

  // Returns true if the content channel request described by aURI and
  // aLoadInfo is the request this preload was started for.
  bool MatchesRequest(nsIURI* aURI, nsILoadInfo* aLoadInfo) const;

  // Content's load matched this preload, and will be linked to it.
  void SetClaimedByContent() { mClaimedByContent = true; }

  // Should be called by the preloader service when the preload is not
  // needed after all, because the final response returns a non-2xx status
  // code. If aDeleteEntry is false, the calling function MUST make sure that
  // the EarlyHintPreloader is not in the EarlyHintRegistrar anymore. Because
  // after this function, the EarlyHintPreloader can't connect back to the
  // parent anymore.
  nsresult CancelChannel(nsresult aStatus, const nsACString& aReason,
                         bool aDeleteEntry);

  void OnParentReady(nsIParentChannel* aParent);

  bool IsOpenDeferred() const { return !!mOpenArgs; }
  // Whether this is a deferred preload of aURI that hasn't been opened yet.
  bool IsDeferredFor(nsIURI* aURI) const;
  // Content asked for the resource before this deferred preload was opened
  // and loads it itself, so the preload must not be opened.
  void MarkRequestedByContent() { mRequestedByContent = true; }
  bool RequestedByContent() const { return mRequestedByContent; }
  // Checks the load against the content policies and starts it.  Returns
  // false if it wasn't started.
  bool CheckPolicyAndOpen(const Maybe<dom::ClientInfo>& aPolicyClientInfo);

 private:
  void SetParentChannel();
  static void SetWarningReporterOn(
      nsIChannel* aChannel, HttpChannelSecurityWarningReporter* aReporter);
  void InvokeStreamListenerFunctions();

  EarlyHintPreloader();
  ~EarlyHintPreloader();

  static Maybe<PreloadHashKey> GenerateHashKey(ASDestination aAs, nsIURI* aURI,
                                               nsIPrincipal* aPrincipal,
                                               CORSMode corsMode,
                                               bool aIsModulepreload);

  static nsSecurityFlags ComputeSecurityFlags(CORSMode aCORSMode,
                                              ASDestination aAs);

  // call to start the preload
  nsresult OpenChannel(nsIURI* aURI, nsIPrincipal* aPrincipal,
                       nsSecurityFlags aSecurityFlags,
                       nsContentPolicyType aContentPolicyType,
                       nsIReferrerInfo* aReferrerInfo,
                       nsICookieJarSettings* aCookieJarSettings,
                       uint64_t aBrowsingContextID);
  void PriorizeAsPreload();
  static int32_t PriorityAdjustmentFor(ASDestination aDestination,
                                       bool aBlocking, bool aFromScriptElement,
                                       dom::FetchPriority aFetchPriority);
  void SetLinkHeader(const LinkHeader& aLinkHeader);
  static bool RedirectIsSameOrigin(nsIChannel* aOldChannel, nsIURI* aNewURI);
  // Preloads from the document are requests the document would make itself,
  // so they aren't marked as Early Hints unless a test needs to tell them
  // apart.
  bool MarkRequests() const;

  struct OpenArgs {
    nsCOMPtr<nsIURI> mURI;
    nsCOMPtr<nsIPrincipal> mPrincipal;
    nsSecurityFlags mSecurityFlags;
    nsContentPolicyType mContentPolicyType;
    nsCOMPtr<nsIReferrerInfo> mReferrerInfo;
    nsCOMPtr<nsICookieJarSettings> mCookieJarSettings;
    uint64_t mBrowsingContextID;
    nsCOMPtr<nsILoadInfo> mSecCheckLoadInfo;
  };
  // Set until the preload is started.
  UniquePtr<OpenArgs> mOpenArgs;

  nsCOMPtr<nsIChannel> mChannel;
  nsCOMPtr<nsIChannel> mRedirectChannel;
  nsCOMPtr<nsIURI> mURI;
  nsCOMPtr<nsILoadInfo> mLoadInfo;
  // For a preload from the document, the load info its policies were checked
  // with, to check redirects to another origin with.
  nsCOMPtr<nsILoadInfo> mPolicyLoadInfo;
  bool mClaimedByContent = false;

  dom::ContentParentId mCpId;
  EarlyHintConnectArgs mConnectArgs;

  // Copy behavior from DocumentLoadListener.h:
  // https://searchfox.org/mozilla-central/rev/c0bed29d643393af6ebe77aa31455f283f169202/netwerk/ipc/DocumentLoadListener.h#487-512
  // The set of nsIStreamListener functions that got called on this
  // listener, so that we can replay them onto the replacement channel's
  // listener. This should generally only be OnStartRequest, since we
  // Suspend() the channel at that point, but it can fail sometimes
  // so we have to support holding a list.
  nsTArray<StreamListenerFunction> mStreamListenerFunctions;

  // Set to true once OnStartRequest is called
  bool mOnStartRequestCalled = false;
  // Set to true if we suspended mChannel in the OnStartRequest call
  bool mSuspended = false;
  nsTArray<std::function<void(HttpChannelSecurityWarningReporter*)>>
      mPendingWarnings;
  // Prioritize like a render-blocking load of the document instead of a
  // preload.
  bool mBlocking = false;
  nsString mInitiatorType;
  // fetchpriority handling, as the document would apply it to the same load.
  dom::FetchPriority mFetchPriority = dom::FetchPriority::Auto;
  int32_t mPriorityAdjustment = 0;
  nsCOMPtr<nsIParentChannel> mParent;
  // Set to true after we've received the last OnStopRequest, and shouldn't
  // setup a reference from the ParentChannelListener to the replacement
  // channel.
  bool mIsFinished = false;

  RefPtr<ParentChannelListener> mParentListener;
  nsCOMPtr<nsITimer> mTimer;

  // Hold the load context to provide data to web extension and anti tracking.
  // See Bug 1836289 and Bug 1875268
  nsCOMPtr<nsILoadContext> mLoadContext;

 private:
  // IMPORTANT: when adding new values, always add them to the end, otherwise
  // it will mess up telemetry.
  enum EHPreloaderState : uint32_t {
    ePreloaderCreated = 0,
    ePreloaderOpened,
    ePreloaderUsed,
    ePreloaderCancelled,
    ePreloaderTimeout,
  };
  EHPreloaderState mState = ePreloaderCreated;
  bool mRequestedByContent = false;
  void SetState(EHPreloaderState aState) { mState = aState; }
};

inline nsISupports* ToSupports(EarlyHintPreloader* aObj) {
  return static_cast<nsIInterfaceRequestor*>(aObj);
}

}  // namespace mozilla::net

#endif  // mozilla_net_EarlyHintPreloader_h
