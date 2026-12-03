/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_extensions_WebRequestInfo_h
#define mozilla_extensions_WebRequestInfo_h

#include "mozilla/Maybe.h"
#include "mozilla/dom/ChannelWrapperBinding.h"
#include "mozilla/extensions/MatchPattern.h"
#include "nsCOMPtr.h"
#include "nsIChannel.h"
#include "nsILoadInfo.h"

class mozIThirdPartyUtil;
class nsIHttpChannel;

namespace mozilla::extensions {

class WebExtensionPolicyCore;

dom::MozContentPolicyType ContentPolicyTypeFor(ExtContentPolicyType aType);

enum class WebRequestEvent : uint8_t {
  BeforeRequest,
  BeforeSendHeaders,
  SendHeaders,
  HeadersReceived,
  AuthRequired,
  BeforeRedirect,
  ResponseStarted,
  Completed,
  ErrorOccurred,
};

// Logs an error about an extension's webRequest result to the console.
void LogWebRequestError(const nsAString& aMessage);
void LogWebRequestError(const nsACString& aMessage);
// The name of aRv, like the message of a JS exception for it.
nsCString WebRequestErrorName(nsresult aRv);

// "onBeforeRequest" and so on.
Maybe<WebRequestEvent> WebRequestEventFromName(const nsACString& aName);
const char* WebRequestEventName(WebRequestEvent aEvent);

// What webRequest reads from a channel and its LoadInfo: the URLs, the frame
// ids and document ids of the context that made the request, and whether a
// listener filter matches it. Uses no main-thread objects, so it works on the
// channel's thread, whichever that is.
class WebRequestInfo {
 public:
  explicit WebRequestInfo(nsIChannel* aChannel);

  // State that webRequest keeps on the channel, in its properties, so that
  // every reader sees the same values and they stay across redirects.

  // The webRequest request id. Allocated on first use.
  static uint64_t RequestIdFor(nsIChannel* aChannel);
  // Whether the response came from the cache.
  static bool FromCache(nsIChannel* aChannel);
  static void SetFromCache(nsIChannel* aChannel, bool aFromCache);
  // The Content-Type response header that an extension set, which is
  // reported instead of the channel's. Void if none.
  static void GetOverriddenContentType(nsIChannel* aChannel,
                                       nsACString& aValue);
  static void SetOverriddenContentType(nsIChannel* aChannel,
                                       const nsACString& aValue);
  // Sets a response header. Content-Type is set as the channel's content
  // type, and reported instead of the received header.
  static nsresult SetResponseHeader(nsIHttpChannel* aChannel,
                                    const nsACString& aName,
                                    const nsACString& aValue, bool aMerge);

  nsIChannel* Channel() const { return mChannel; }
  nsILoadInfo* LoadInfo() const { return mLoadInfo; }

  dom::MozContentPolicyType Type() const;
  // The channel's browserId, or for requests from workers the browserId of
  // the associated browsing context. 0 if none.
  uint64_t BrowserId() const;
  bool IsPrivate() const;

  // The final URL, with view-source: removed, and ws: or wss: for WebSocket
  // requests.
  const URLInfo& FinalURL();
  already_AddRefed<nsIURI> DocumentURI() const;
  already_AddRefed<nsIURI> OriginURI() const;
  const URLInfo* DocumentURL();

  // False for restricted URLs and requests from restricted or system
  // documents.
  bool CanModify();

  // Whether a listener with this filter, of this extension, gets events for
  // the request. aIsProxy: for the proxy phase of the request, where
  // extensions with the proxy permission may access all URLs.
  bool Matches(const Maybe<Span<const dom::MozContentPolicyType>>& aTypes,
               const MatchPatternSetCore* aUrls, const Maybe<bool>& aIncognito,
               const WebExtensionPolicyCore* aPolicy, bool aIsProxy);

  // The frame ids are 0 for the top-level frame and -1 if unknown. They are
  // computed from the ancestor ids that the parent records in the LoadInfo.
  int64_t FrameId() const;
  int64_t ParentFrameId() const;
  uint64_t DocumentInnerWindowId() const;
  uint64_t ParentDocumentInnerWindowId() const;
  // HTTP details; empty or 0 for other channels, or before they are known.
  void GetMethod(nsACString& aRetVal) const;
  uint32_t StatusCode() const;
  void GetStatusLine(nsACString& aRetVal) const;
  uint64_t RequestSize() const;
  uint64_t ResponseSize() const;
  // Void if unknown.
  void GetRemoteAddress(nsACString& aRetVal) const;
  // NS_ERROR_UNEXPECTED for other channels than HTTP, and
  // NS_ERROR_NOT_AVAILABLE before the response for the response headers.
  // An overridden Content-Type replaces the channel's.
  nsresult GetRequestHeaders(nsTArray<dom::MozHTTPHeader>& aRetVal) const;
  nsresult GetResponseHeaders(nsTArray<dom::MozHTTPHeader>& aRetVal) const;
  // Null without a proxy.
  nsresult GetProxyInfo(dom::Nullable<dom::MozProxyInfo>& aRetVal) const;
  nsresult GetUrlClassification(dom::MozUrlClassification& aRetVal) const;
  // True if aThirdPartyUtil is null or fails.
  bool ThirdParty(mozIThirdPartyUtil* aThirdPartyUtil) const;

  // The details of aEvent for the listeners. aRequestId is RequestIdFor()
  // the channel.
  nsresult FillEventDetails(WebRequestEvent aEvent,
                            mozIThirdPartyUtil* aThirdPartyUtil,
                            const dom::MozWebRequestDetailsOptions& aOptions,
                            dom::MozWebRequestEventDetails& aOut);

  // Returns Nothing() when the request has no browsing context.
  Result<Maybe<nsTArray<dom::MozFrameAncestorInfo>>, nsresult> FrameAncestors();

 private:
  uint64_t BrowsingContextId() const;
  uint64_t ContextBrowsingContextId() const;
  const nsTArray<uint64_t>& ContextAncestors() const;
  uint64_t TopBrowsingContextId() const;
  int64_t NormalizeFrameId(uint64_t aId) const;

  nsCOMPtr<nsIChannel> mChannel;
  nsCOMPtr<nsIHttpChannel> mHttpChannel;
  nsCOMPtr<nsILoadInfo> mLoadInfo;
  Maybe<URLInfo> mFinalURL;
  Maybe<URLInfo> mDocumentURL;
  bool mDocumentURLChecked = false;
};

}  // namespace mozilla::extensions

#endif  // mozilla_extensions_WebRequestInfo_h
