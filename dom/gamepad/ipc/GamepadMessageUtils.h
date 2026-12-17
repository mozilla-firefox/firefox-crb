/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_gamepad_GamepadMessageUtils_h
#define mozilla_dom_gamepad_GamepadMessageUtils_h

#include "ipc/EnumSerializer.h"
#include "ipc/IPCMessageUtils.h"
#include "mozilla/dom/BindingIPCUtils.h"
#include "mozilla/dom/GamepadBinding.h"
#include "mozilla/dom/GamepadHandle.h"
#include "mozilla/dom/GamepadHapticActuatorBinding.h"
#include "mozilla/dom/GamepadHapticEffect.h"
#include "mozilla/dom/GamepadLightIndicatorBinding.h"
#include "mozilla/dom/GamepadPoseState.h"
#include "mozilla/dom/GamepadTouchState.h"

namespace IPC {

template <>
struct ParamTraits<mozilla::dom::GamepadHapticEffectType>
    : public mozilla::dom::WebIDLEnumSerializer<
          mozilla::dom::GamepadHapticEffectType> {};

// Read goes through the GamepadHapticEffect constructor, so an effect from a
// compromised content process is sanitized the same way as one from
// GamepadHapticEffect::FromParameters.
template <>
struct ParamTraits<mozilla::dom::GamepadHapticEffect> {
  using paramType = mozilla::dom::GamepadHapticEffect;

  static void Write(MessageWriter* aWriter, const paramType& aParam) {
    WriteParam(aWriter, aParam.Type());
    WriteParam(aWriter, aParam.DurationMs());
    WriteParam(aWriter, aParam.StartDelayMs());
    WriteParam(aWriter, aParam.StrongMagnitude());
    WriteParam(aWriter, aParam.WeakMagnitude());
    WriteParam(aWriter, aParam.LeftTrigger());
    WriteParam(aWriter, aParam.RightTrigger());
  }

  static bool Read(MessageReader* aReader, paramType* aResult) {
    mozilla::dom::GamepadHapticEffectType type;
    uint32_t durationMs;
    uint32_t startDelayMs;
    double strong;
    double weak;
    double leftTrigger;
    double rightTrigger;
    if (!ReadParam(aReader, &type) || !ReadParam(aReader, &durationMs) ||
        !ReadParam(aReader, &startDelayMs) || !ReadParam(aReader, &strong) ||
        !ReadParam(aReader, &weak) || !ReadParam(aReader, &leftTrigger) ||
        !ReadParam(aReader, &rightTrigger)) {
      return false;
    }
    *aResult = paramType(type, durationMs, startDelayMs, strong, weak,
                         leftTrigger, rightTrigger);
    return true;
  }
};

template <>
struct ParamTraits<mozilla::dom::GamepadHapticsResult>
    : public mozilla::dom::WebIDLEnumSerializer<
          mozilla::dom::GamepadHapticsResult> {};

template <>
struct ParamTraits<mozilla::dom::GamepadLightIndicatorType>
    : public mozilla::dom::WebIDLEnumSerializer<
          mozilla::dom::GamepadLightIndicatorType> {};

template <>
struct ParamTraits<mozilla::dom::GamepadMappingType>
    : public mozilla::dom::WebIDLEnumSerializer<
          mozilla::dom::GamepadMappingType> {};

// https://github.com/w3c/gamepad/pull/196
template <>
struct ParamTraits<mozilla::dom::GamepadButtonType>
    : public mozilla::dom::WebIDLEnumSerializer<
          mozilla::dom::GamepadButtonType> {};

template <>
struct ParamTraits<mozilla::dom::GamepadHand>
    : public mozilla::dom::WebIDLEnumSerializer<mozilla::dom::GamepadHand> {};

template <>
struct ParamTraits<mozilla::dom::GamepadCapabilityFlags>
    : public BitFlagsEnumSerializer<
          mozilla::dom::GamepadCapabilityFlags,
          mozilla::dom::GamepadCapabilityFlags::Cap_All> {};

DEFINE_IPC_SERIALIZER_WITH_FIELDS(mozilla::dom::GamepadTouchState, touchId,
                                  surfaceId, position, surfaceDimensions,
                                  isSurfaceDimensionsValid);

template <>
struct ParamTraits<mozilla::dom::GamepadHandleKind>
    : public ContiguousEnumSerializerInclusive<
          mozilla::dom::GamepadHandleKind,
          mozilla::dom::GamepadHandleKind::GamepadPlatformManager,
          mozilla::dom::GamepadHandleKind::VR> {};

DEFINE_IPC_SERIALIZER_WITH_FIELDS(mozilla::dom::GamepadHandle, mValue, mKind);

}  // namespace IPC

#endif  // mozilla_dom_gamepad_GamepadMessageUtils_h
