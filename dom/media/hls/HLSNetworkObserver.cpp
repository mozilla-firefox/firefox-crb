/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "HLSNetworkObserver.h"

#include <cstring>
#include <utility>

#include "mozilla/RefPtr.h"
#include "mozilla/dom/ContentChild.h"
#include "nsIIOService.h"
#include "nsINetworkLinkService.h"
#include "nsIObserverService.h"
#include "nsNetUtil.h"
#include "nsThreadUtils.h"

namespace mozilla {

static constexpr char kHLSLinkTypeTopic[] =
    "contentchild:network-link-type-changed";

NS_IMPL_ISUPPORTS(HLSNetworkObserver, nsIObserver)

HLSNetworkMode HLSNetworkObserver::ToMode(uint32_t aLinkType,
                                          bool aConnectivity, bool aOffline) {
  // Connectivity tracks the physical link while offline tracks Gecko's offline
  // mode, which only mirrors connectivity when
  // network.offline-mirrors-connectivity is set, so both are needed.
  if (!aConnectivity || aOffline) {
    return HLSNetworkMode::Disconnected;
  }
  switch (aLinkType) {
    case nsINetworkLinkService::LINK_TYPE_ETHERNET:
      return HLSNetworkMode::Ethernet;
    case nsINetworkLinkService::LINK_TYPE_USB:
      return HLSNetworkMode::Usb;
    case nsINetworkLinkService::LINK_TYPE_WIFI:
      return HLSNetworkMode::Wifi;
    case nsINetworkLinkService::LINK_TYPE_WIMAX:
      return HLSNetworkMode::Wimax;
    case nsINetworkLinkService::LINK_TYPE_MOBILE:
      return HLSNetworkMode::Mobile;
    default:
      return HLSNetworkMode::Unknown;
  }
}

Maybe<HLSNetworkMode> HLSNetworkObserver::ReadMode() {
  MOZ_ASSERT(NS_IsMainThread());
  const auto* child = dom::ContentChild::GetSingleton();
  if (!child) {
    return Nothing();
  }
  nsCOMPtr<nsIIOService> io = do_GetIOService();
  if (!io) {
    return Nothing();
  }
  bool connectivity;
  bool offline;
  if (NS_FAILED(io->GetConnectivity(&connectivity)) ||
      NS_FAILED(io->GetOffline(&offline))) {
    return Nothing();
  }
  return Some(ToMode(child->NetworkLinkType(), connectivity, offline));
}

HLSNetworkObserver::HLSNetworkObserver(nsIObserverService* aObserverService)
    : mObserverService(aObserverService) {
  MOZ_ASSERT(NS_IsMainThread());
}

HLSNetworkObserver::~HLSNetworkObserver() {
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(mState != State::Observing);
}

nsresult HLSNetworkObserver::Start(ModeCallback aCallback) {
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(aCallback);
  if (mState != State::Idle || !mObserverService) {
    return NS_ERROR_NOT_AVAILABLE;
  }
  nsresult rv = mObserverService->AddObserver(this, kHLSLinkTypeTopic, false);
  if (NS_WARN_IF(NS_FAILED(rv))) {
    return rv;
  }
  rv = mObserverService->AddObserver(this, NS_IOSERVICE_OFFLINE_STATUS_TOPIC,
                                     false);
  if (NS_WARN_IF(NS_FAILED(rv))) {
    mObserverService->RemoveObserver(this, kHLSLinkTypeTopic);
    return rv;
  }
  mCallback = std::move(aCallback);
  mState = State::Observing;
  return NS_OK;
}

NS_IMETHODIMP HLSNetworkObserver::Observe(nsISupports*, const char* aTopic,
                                          const char16_t*) {
  MOZ_ASSERT(NS_IsMainThread());
  RefPtr<HLSNetworkObserver> self = this;
  if (mState != State::Observing ||
      (strcmp(aTopic, kHLSLinkTypeTopic) &&
       strcmp(aTopic, NS_IOSERVICE_OFFLINE_STATUS_TOPIC))) {
    return NS_OK;
  }
  auto mode = ReadMode();
  if (!mode) {
    return NS_OK;
  }
  const auto callback = mCallback;
  callback(*mode);
  return NS_OK;
}

void HLSNetworkObserver::Stop() {
  MOZ_ASSERT(NS_IsMainThread());
  RefPtr<HLSNetworkObserver> self = this;
  const bool wasObserving = mState == State::Observing;
  mState = State::Stopped;
  mCallback = nullptr;
  if (wasObserving) {
    mObserverService->RemoveObserver(this, kHLSLinkTypeTopic);
    mObserverService->RemoveObserver(this, NS_IOSERVICE_OFFLINE_STATUS_TOPIC);
  }
  mObserverService = nullptr;
}

}  // namespace mozilla
