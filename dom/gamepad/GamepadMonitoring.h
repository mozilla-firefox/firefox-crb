/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_GamepadMonitoring_h_
#define mozilla_dom_GamepadMonitoring_h_
#include "mozilla/Tainting.h"
#include "mozilla/dom/GamepadHandle.h"
#include "mozilla/dom/GamepadHapticEffect.h"

namespace mozilla::dom {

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
                             const GamepadHapticEffect& aEffect,
                             uint64_t aToken);
void StopGamepadHapticEffect(const Tainted<GamepadHandle>& aHandle,
                             const Tainted<uint32_t>& aHapticIndex,
                             uint64_t aToken);

}  // namespace mozilla::dom

#endif
