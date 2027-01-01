/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 sw=2 et tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_GamepadHapticEffect_h_
#define mozilla_dom_GamepadHapticEffect_h_

#include <stdint.h>

#include <algorithm>
#include <cmath>

#include "mozilla/Maybe.h"
#include "mozilla/dom/GamepadHapticActuatorBinding.h"

namespace mozilla::dom {

// Upper bound on a haptic effect's startDelay plus duration (the spec's
// recommended maximum effect duration).  Bounds the backends' timers (whose
// delays are uint32_t) and prevents content from leaving the motors running
// indefinitely.
constexpr uint32_t kMaxHapticDurationMs = 5000;

// A magnitude clamped to [0, 1] on construction; NaN becomes 0.
class HapticMagnitude {
 public:
  HapticMagnitude() = default;
  explicit HapticMagnitude(double aValue)
      : mValue(std::isnan(aValue) ? 0.0 : std::clamp(aValue, 0.0, 1.0)) {}

  static bool IsValid(double aValue) { return aValue >= 0.0 && aValue <= 1.0; }

  double Value() const { return mValue; }

 private:
  double mValue = 0.0;
};

// A haptic effect as the platform backends play it: magnitudes in [0, 1],
// startDelay plus duration capped at kMaxHapticDurationMs, and the trigger
// magnitudes zero unless the type is trigger-rumble.  The constructor enforces
// this, and the IPC deserializer goes through it, so it also holds for effects
// sent by a compromised content process.
class GamepadHapticEffect {
 public:
  GamepadHapticEffect() = default;
  GamepadHapticEffect(GamepadHapticEffectType aType, uint64_t aDuration,
                      uint64_t aStartDelay, double aStrongMagnitude,
                      double aWeakMagnitude, double aLeftTrigger,
                      double aRightTrigger)
      : mType(aType),
        mDurationMs(std::min<uint64_t>(
            aDuration,
            kMaxHapticDurationMs -
                std::min<uint64_t>(aStartDelay, kMaxHapticDurationMs))),
        mStartDelayMs(std::min<uint64_t>(aStartDelay, kMaxHapticDurationMs)),
        mStrongMagnitude(aStrongMagnitude),
        mWeakMagnitude(aWeakMagnitude) {
    if (aType == GamepadHapticEffectType::Trigger_rumble) {
      mLeftTrigger = HapticMagnitude(aLeftTrigger);
      mRightTrigger = HapticMagnitude(aRightTrigger);
    }
  }

  // Returns Nothing if aParams does not describe a valid effect of type aType.
  //
  // A "valid dual-rumble effect" must have a valid duration, a valid
  // startDelay, and both the strongMagnitude and the weakMagnitude in the range
  // [0 .. 1].  A "valid trigger-rumble effect" additionally requires the
  // leftTrigger and the rightTrigger to be in [0 .. 1].  duration and
  // startDelay are unsigned long long and so are always valid.  (What "valid"
  // means here is under discussion upstream; see
  // https://github.com/w3c/gamepad/issues/229.)
  static Maybe<GamepadHapticEffect> FromParameters(
      GamepadHapticEffectType aType, const GamepadEffectParameters& aParams) {
    bool valid = HapticMagnitude::IsValid(aParams.mStrongMagnitude) &&
                 HapticMagnitude::IsValid(aParams.mWeakMagnitude);
    if (aType == GamepadHapticEffectType::Trigger_rumble) {
      valid = valid && HapticMagnitude::IsValid(aParams.mLeftTrigger) &&
              HapticMagnitude::IsValid(aParams.mRightTrigger);
    }
    if (!valid) {
      return Nothing();
    }
    return Some(GamepadHapticEffect(
        aType, aParams.mDuration, aParams.mStartDelay, aParams.mStrongMagnitude,
        aParams.mWeakMagnitude, aParams.mLeftTrigger, aParams.mRightTrigger));
  }

  GamepadHapticEffectType Type() const { return mType; }
  uint32_t DurationMs() const { return mDurationMs; }
  uint32_t StartDelayMs() const { return mStartDelayMs; }
  double StrongMagnitude() const { return mStrongMagnitude.Value(); }
  double WeakMagnitude() const { return mWeakMagnitude.Value(); }
  double LeftTrigger() const { return mLeftTrigger.Value(); }
  double RightTrigger() const { return mRightTrigger.Value(); }

 private:
  GamepadHapticEffectType mType = GamepadHapticEffectType::Dual_rumble;
  uint32_t mDurationMs = 0;
  uint32_t mStartDelayMs = 0;
  HapticMagnitude mStrongMagnitude;
  HapticMagnitude mWeakMagnitude;
  HapticMagnitude mLeftTrigger;
  HapticMagnitude mRightTrigger;
};

}  // namespace mozilla::dom

#endif  // mozilla_dom_GamepadHapticEffect_h_
