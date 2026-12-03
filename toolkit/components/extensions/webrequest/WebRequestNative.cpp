/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/extensions/WebRequestNative.h"

#include "mozilla/ClearOnShutdown.h"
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
#include "nsQueryObject.h"
#include "nsTHashMap.h"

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

/* static */
WebRequestTabData WebRequestTabs::Get(WebRequestInfo& aInfo) {
  MOZ_ASSERT(NS_IsMainThread());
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

}  // namespace mozilla::extensions
