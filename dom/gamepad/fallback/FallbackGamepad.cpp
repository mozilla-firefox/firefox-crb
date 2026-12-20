/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include <stdint.h>

#include "mozilla/Tainting.h"
#include "mozilla/dom/GamepadHandle.h"
#include "mozilla/dom/GamepadPlatformService.h"

namespace mozilla {
namespace dom {

void StartGamepadMonitoring() {}

void StopGamepadMonitoring() {}

void SetGamepadLightIndicatorColor(const Tainted<GamepadHandle>&,
                                   const Tainted<uint32_t>&, const uint8_t&,
                                   const uint8_t&, const uint8_t&) {}

void PlayGamepadHapticEffect(const Tainted<GamepadHandle>&,
                             const Tainted<uint32_t>&, GamepadHapticEffectType,
                             uint64_t, uint64_t, double, double, double, double,
                             uint64_t aToken) {
  RefPtr<GamepadPlatformService> svc =
      GamepadPlatformService::GetParentService();
  if (svc) {
    svc->ResolveHapticPromise(aToken, GamepadHapticsResult::Complete);
  }
}

void StopGamepadHapticEffect(const Tainted<GamepadHandle>&,
                             const Tainted<uint32_t>&, uint64_t aToken) {
  RefPtr<GamepadPlatformService> svc =
      GamepadPlatformService::GetParentService();
  if (svc) {
    svc->ResolveHapticPromise(aToken, GamepadHapticsResult::Complete);
  }
}

}  // namespace dom
}  // namespace mozilla
