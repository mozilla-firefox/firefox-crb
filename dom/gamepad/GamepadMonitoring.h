/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_GamepadMonitoring_h_
#define mozilla_dom_GamepadMonitoring_h_
#include <algorithm>
#include <cmath>

#include "mozilla/Tainting.h"
#include "mozilla/dom/GamepadHandle.h"
#include "mozilla/dom/GamepadHapticActuatorBinding.h"

namespace mozilla::dom {

// Upper bound on a haptic effect's startDelay and duration. Bounds the
// backends' timers (whose delays are uint32_t) and prevents content from
// leaving the motors running indefinitely.
constexpr uint32_t kMaxHapticDurationMs = 5000;

// IPC doesn't validate doubles, so a compromised content process can send any
// magnitude, including NaN (which std::clamp passes through).
inline double ClampHapticMagnitude(double aMagnitude) {
  return std::isnan(aMagnitude) ? 0.0 : std::clamp(aMagnitude, 0.0, 1.0);
}

// Token passed to PlayGamepadHapticEffect/StopGamepadHapticEffect for the
// legacy pulse() path, which resolves its promise immediately and does not use
// the deferred-result registry. It is never returned by RegisterHapticPromise,
// so resolving it is a no-op.
constexpr uint64_t kNoHapticToken = UINT64_MAX;

// These functions are implemented in the platform specific service files
// (linux/LinuxGamepad.cpp, cocoa/CocoaGamepad.cpp, etc)
void StartGamepadMonitoring();
void StopGamepadMonitoring();
void SetGamepadLightIndicatorColor(const Tainted<GamepadHandle>& aGamepadHandle,
                                   const Tainted<uint32_t>& aLightColorIndex,
                                   const uint8_t& aRed, const uint8_t& aGreen,
                                   const uint8_t& aBlue);
void PlayGamepadHapticEffect(const Tainted<GamepadHandle>& aHandle,
                             const Tainted<uint32_t>& aHapticIndex,
                             GamepadHapticEffectType aEffectType,
                             uint64_t aDuration, uint64_t aStartDelay,
                             double aStrongMagnitude, double aWeakMagnitude,
                             double aLeftTrigger, double aRightTrigger,
                             uint64_t aToken);
void StopGamepadHapticEffect(const Tainted<GamepadHandle>& aHandle,
                             const Tainted<uint32_t>& aHapticIndex,
                             uint64_t aToken);

}  // namespace mozilla::dom

#endif
