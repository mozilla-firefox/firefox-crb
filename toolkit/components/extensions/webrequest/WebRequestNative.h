/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_extensions_WebRequestNative_h
#define mozilla_extensions_WebRequestNative_h

#include "mozilla/dom/WebRequestNativeBinding.h"

namespace mozilla::extensions {

class ChannelWrapper;
class WebRequestInfo;

// The tab and window of a request's browser.
struct WebRequestTabData {
  int64_t mTabId = -1;
  int64_t mWindowId = -1;
};

// Tab data of browsers, keyed by browserId, from a JS provider. Parent process
// only.
class WebRequestTabs final {
 public:
  // Looks the browser up. On a cache miss, asks the provider on the main
  // thread; off the main thread, returns no tab and fills the cache
  // asynchronously.
  static WebRequestTabData Get(WebRequestInfo& aInfo);

  static void SetProvider(dom::WebRequestTabDataProvider* aProvider);
  // Main thread. Adds or updates one browser.
  static void Update(uint64_t aBrowserId);
  // Main thread. Drops one browser; the next lookup asks the provider again.
  static void Remove(uint64_t aBrowserId);
};

// ChannelWrapper reports "start", "stop" and "error" here for wrappers with
// native events (ChannelWrapper::SetNativeEvents). Main thread.
void WebRequestNativeOnChannelEvent(ChannelWrapper* aWrapper,
                                    const nsAString& aType);

// The WebRequestNative WebIDL namespace.
class WebRequestNative final {
 public:
  static void SetTabDataProvider(const dom::GlobalObject& aGlobal,
                                 dom::WebRequestTabDataProvider* aProvider);
  static void UpdateTabData(const dom::GlobalObject& aGlobal,
                            dom::Element& aBrowser);
  static void RemoveTabData(const dom::GlobalObject& aGlobal,
                            dom::Element& aBrowser);
  static void GetTabData(const dom::GlobalObject& aGlobal,
                         ChannelWrapper& aChannel,
                         dom::MozWebRequestTabData& aRetVal);

  static void SetListeners(
      const dom::GlobalObject& aGlobal, const nsACString& aEventName,
      const dom::Sequence<dom::MozWebRequestNativeListener>& aListeners,
      ErrorResult& aRv);
  static void SetSendHeadersFromJS(const dom::GlobalObject& aGlobal,
                                   bool aFromJS);
  static void DispatchChannelEvent(const dom::GlobalObject& aGlobal,
                                   ChannelWrapper& aChannel,
                                   const nsACString& aEventName,
                                   ErrorResult& aRv);
  static void SetDocumentIdKey(const dom::GlobalObject& aGlobal,
                               const dom::Sequence<uint8_t>& aKey,
                               ErrorResult& aRv);
  static already_AddRefed<dom::Promise> DispatchClonedEvent(
      const dom::GlobalObject& aGlobal,
      const dom::MozWebRequestNativeTarget& aTarget,
      const nsACString& aEventName, JS::Handle<JS::Value> aDetails,
      bool aWantsReply, bool aUrgent, ErrorResult& aRv);
  static void SetBatchHandler(const dom::GlobalObject& aGlobal,
                              dom::WebRequestNativeBatchHandler* aHandler);
  static void NativeListenerArgs(const dom::GlobalObject& aGlobal,
                                 int32_t aDetailsIndex,
                                 JS::Handle<JSObject*> aScope,
                                 JS::MutableHandle<JSObject*> aRetVal,
                                 ErrorResult& aRv);
  static void Respond(const dom::GlobalObject& aGlobal, uint64_t aEventId,
                      JS::Handle<JS::Value> aResult);
  static void RespondCloned(const dom::GlobalObject& aGlobal, uint64_t aEventId,
                            JS::Handle<JS::Value> aResult, ErrorResult& aRv);
};

}  // namespace mozilla::extensions

#endif  // mozilla_extensions_WebRequestNative_h
