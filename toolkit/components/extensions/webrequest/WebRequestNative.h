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
  // Main thread. Looks the browser up, and asks the provider on a cache miss.
  static WebRequestTabData Get(WebRequestInfo& aInfo);

  static void SetProvider(dom::WebRequestTabDataProvider* aProvider);
  // Main thread. Adds or updates one browser.
  static void Update(uint64_t aBrowserId);
  // Main thread. Drops one browser; the next lookup asks the provider again.
  static void Remove(uint64_t aBrowserId);
};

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
};

}  // namespace mozilla::extensions

#endif  // mozilla_extensions_WebRequestNative_h
