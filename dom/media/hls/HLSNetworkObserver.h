/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef HLSNetworkObserver_h_
#define HLSNetworkObserver_h_

#include <cstdint>
#include <functional>

#include "mozilla/DefineEnum.h"
#include "mozilla/Maybe.h"
#include "nsCOMPtr.h"
#include "nsIObserver.h"

class nsIObserverService;

namespace mozilla {

// Mirrored by HlsBandwidthMeter's MODE_* constants.
MOZ_DEFINE_ENUM_CLASS_WITH_TOSTRING(HLSNetworkMode,
                                    (Disconnected, Unknown, Ethernet, Usb, Wifi,
                                     Wimax, Mobile));

// Main thread only. The owner must call Stop() before releasing its callback
// target; observer registrations keep this helper alive, not the owner.
class HLSNetworkObserver final : public nsIObserver {
 public:
  NS_DECL_ISUPPORTS
  NS_DECL_NSIOBSERVER

  using ModeCallback = std::function<void(HLSNetworkMode)>;

  static Maybe<HLSNetworkMode> ReadMode();
  static HLSNetworkMode ToMode(uint32_t aLinkType, bool aConnectivity,
                               bool aOffline);

  explicit HLSNetworkObserver(nsIObserverService* aObserverService);

  nsresult Start(ModeCallback aCallback);
  void Stop();

 private:
  enum class State : uint8_t { Idle, Observing, Stopped };

  ~HLSNetworkObserver();

  nsCOMPtr<nsIObserverService> mObserverService;
  ModeCallback mCallback;
  State mState = State::Idle;
};

}  // namespace mozilla

#endif
