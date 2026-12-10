/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/dom/GamepadHapticActuator.h"

#include "mozilla/dom/BindingUtils.h"
#include "mozilla/dom/Document.h"
#include "mozilla/dom/GamepadManager.h"
#include "mozilla/dom/GamepadPlatformService.h"
#include "mozilla/dom/Promise-inl.h"
#include "mozilla/dom/Promise.h"
#include "nsPIDOMWindow.h"
#include "nsThreadUtils.h"

namespace mozilla::dom {

NS_IMPL_CYCLE_COLLECTING_ADDREF(GamepadHapticActuator)
NS_IMPL_CYCLE_COLLECTING_RELEASE(GamepadHapticActuator)

NS_INTERFACE_MAP_BEGIN_CYCLE_COLLECTION(GamepadHapticActuator)
  NS_WRAPPERCACHE_INTERFACE_MAP_ENTRY
  NS_INTERFACE_MAP_ENTRY(nsISupports)
NS_INTERFACE_MAP_END

NS_IMPL_CYCLE_COLLECTION_WRAPPERCACHE(GamepadHapticActuator, mParent,
                                      mPlayingEffectPromise)

GamepadHapticActuator::GamepadHapticActuator(nsIGlobalObject* aParent,
                                             GamepadHandle aGamepadHandle,
                                             uint32_t aIndex,
                                             uint32_t aSupportedEffects)
    : mParent(aParent),
      mGamepadHandle(aGamepadHandle),
      mType(GamepadHapticActuatorType::Vibration),
      mIndex(aIndex) {
  SetSupportedEffects(aSupportedEffects);
}

GamepadHapticActuator::~GamepadHapticActuator() = default;

/* virtual */
JSObject* GamepadHapticActuator::WrapObject(JSContext* aCx,
                                            JS::Handle<JSObject*> aGivenProto) {
  return GamepadHapticActuator_Binding::Wrap(aCx, this, aGivenProto);
}

nsIGlobalObject* GamepadHapticActuator::GetParentObject() const {
  return mParent;
}

#define CLAMP(f, min, max) (((f) < min) ? min : (((f) > max) ? max : (f)))

already_AddRefed<Promise> GamepadHapticActuator::Pulse(double aValue,
                                                       double aDuration,
                                                       ErrorResult& aRv) {
  RefPtr<GamepadManager> gamepadManager(GamepadManager::GetService());
  MOZ_ASSERT(gamepadManager);

  // Clamp intensity aValue to be 0~1.
  double value = CLAMP(aValue, 0, 1);
  // aDuration should be always positive.
  double duration = CLAMP(aDuration, 0, aDuration);

  switch (mType) {
    case GamepadHapticActuatorType::Vibration: {
      RefPtr<Promise> promise = gamepadManager->VibrateHaptic(
          mGamepadHandle, mIndex, value, duration, GetParentObject(), aRv);
      if (!promise) {
        return nullptr;
      }
      return promise.forget();
    }
    default: {
      // We need to implement other types of haptic
      MOZ_ASSERT(false);
      return nullptr;
    }
  }
}

// https://w3c.github.io/gamepad/#dom-gamepadhapticactuator-effects
void GamepadHapticActuator::GetEffects(
    nsTArray<GamepadHapticEffectType>& aResult) const {
  // The effects getter steps are: Return this.[[effects]].
  aResult = mEffects.Clone();
}

void GamepadHapticActuator::QueueResolvePreempted(
    already_AddRefed<Promise> aEffectPromise) {
  // Queue a global task on the gamepad task source with the relevant global
  // object of this to resolve effectPromise with "preempted".
  RefPtr<Promise> effectPromise = aEffectPromise;
  (void)mParent->Dispatch(NS_NewRunnableFunction(
      "GamepadHapticActuator::QueueResolvePreempted",
      [effectPromise = std::move(effectPromise)]() {
        effectPromise->MaybeResolve(GamepadHapticsResult::Preempted);
      }));
}

// https://w3c.github.io/gamepad/#dom-gamepadhapticactuator-playeffect
// The playEffect() method steps, called with GamepadHapticEffectType type and
// GamepadEffectParameters params, are:
already_AddRefed<Promise> GamepadHapticActuator::PlayEffect(
    GamepadHapticEffectType aType, const GamepadEffectParameters& aParams,
    ErrorResult& aRv) {
  RefPtr<Promise> promise = Promise::CreateInfallible(GetParentObject());

  // Step 1. If params does not describe a valid effect of type type, return a
  //   promise rejected with a TypeError.
  //
  // NOTE: a "valid dual-rumble effect" must have a valid duration, a valid
  // startDelay, and both the strongMagnitude and the weakMagnitude in the range
  // [0 .. 1]. A "valid trigger-rumble effect" additionally requires the
  // leftTrigger and the rightTrigger to be in [0 .. 1]. duration and startDelay
  // are unsigned long long and so are always valid. (What "valid" means here is
  // under discussion upstream; see https://github.com/w3c/gamepad/issues/229.)
  auto inRange = [](double aValue) { return aValue >= 0.0 && aValue <= 1.0; };
  bool valid =
      inRange(aParams.mStrongMagnitude) && inRange(aParams.mWeakMagnitude);
  if (aType == GamepadHapticEffectType::Trigger_rumble) {
    valid = valid && inRange(aParams.mLeftTrigger) &&
            inRange(aParams.mRightTrigger);
  }
  if (!valid) {
    promise->MaybeRejectWithTypeError(
        "Effect magnitudes must be in the range [0, 1]");
    return promise.forget();
  }

  // Step 2. Let document be the current settings object's relevant global
  //   object's associated Document.
  // Step 3. If document is null or document is not fully active or document's
  //   visibility state is "hidden", return a promise rejected with an
  //   "InvalidStateError" DOMException.
  nsPIDOMWindowInner* window = GetParentObject()->GetAsInnerWindow();
  Document* doc = window ? window->GetExtantDoc() : nullptr;
  if (!doc || !doc->IsFullyActive() || doc->Hidden()) {
    promise->MaybeRejectWithInvalidStateError(
        "Document is null, not fully active, or hidden");
    return promise.forget();
  }

  // Step 4. If this.[[playingEffectPromise]] is not null:
  // Step 4.1. Let effectPromise be this.[[playingEffectPromise]].
  // Step 4.2. Set this.[[playingEffectPromise]] to null.
  // Step 4.3. Queue a global task on the gamepad task source with the relevant
  //   global object of this to resolve effectPromise with "preempted".
  if (mPlayingEffectPromise) {
    QueueResolvePreempted(mPlayingEffectPromise.forget());
  }

  // Step 5. If this GamepadHapticActuator cannot play effects with type type,
  //   return a promise rejected with reason NotSupportedError.
  //
  // Per spec, a GamepadHapticActuator can "play effects with type" type if type
  // can be found in its [[effects]] list.
  if (!mEffects.Contains(aType)) {
    promise->MaybeRejectWithNotSupportedError(
        "The actuator cannot play effects of this type");
    return promise.forget();
  }

  RefPtr<GamepadManager> gamepadManager(GamepadManager::GetService());
  if (!gamepadManager) {
    promise->MaybeRejectWithInvalidStateError("Gamepad service is shut down");
    return promise.forget();
  }

  // Step 6. Let [[playingEffectPromise]] be a new promise.
  // Step 7. Let playEffectTimestamp be the current high resolution time given
  //   the document's relevant global object.
  // Step 8. Do the following steps in parallel:
  // Step 8.1. Issue a haptic effect to the actuator with type, params, and the
  //   playEffectTimestamp.
  // Step 8.2. When the effect completes, if this.[[playingEffectPromise]] is
  //   not null, queue a global task on the gamepad task source with the
  //   relevant global object of this to run the following steps:
  // Step 8.2.1. If this.[[playingEffectPromise]] is null, abort these steps.
  // Step 8.2.2. Resolve this.[[playingEffectPromise]] with "complete".
  // Step 8.2.3. Set this.[[playingEffectPromise]] to null.
  //
  // NOTE: step 7 and step 8.1 (the timestamp, the startDelay, and issuing the
  // effect "in parallel") are carried out by the platform backend in the parent
  // process; on completion the parent resolves effectDone over IPC (see
  // GamepadEventChannelChild::RecvReplyGamepadHapticsResult).  Its reaction
  // runs step 8.2, so a completion that arrives after a later playEffect() or
  // reset() preempted this effect is ignored.
  RefPtr<Promise> effectDone = Promise::CreateInfallible(GetParentObject());
  gamepadManager->PlayHapticEffect(
      mGamepadHandle, mIndex, aType, aParams.mDuration, aParams.mStartDelay,
      aParams.mStrongMagnitude, aParams.mWeakMagnitude, aParams.mLeftTrigger,
      aParams.mRightTrigger, effectDone);
  mPlayingEffectPromise = promise;

  auto completeIfCurrent = [](JSContext*, JS::Handle<JS::Value> aResult,
                              ErrorResult&, GamepadHapticActuator* aSelf,
                              Promise* aPromise) {
    if (aSelf->mPlayingEffectPromise != aPromise) {
      return;
    }
    aSelf->mPlayingEffectPromise = nullptr;
    aPromise->MaybeResolve(aResult);
  };
  effectDone->AddCallbacksWithCycleCollectedArgs(
      completeIfCurrent, completeIfCurrent, RefPtr{this}, RefPtr{promise});

  // Step 9. Return [[playingEffectPromise]].
  return promise.forget();
}

// https://w3c.github.io/gamepad/#dom-gamepadhapticactuator-reset
// The reset() method steps are:
already_AddRefed<Promise> GamepadHapticActuator::Reset(ErrorResult& aRv) {
  RefPtr<Promise> promise = Promise::CreateInfallible(GetParentObject());

  // Step 1. Let document be the current settings object's relevant global
  //   object's associated Document.
  // Step 2. If document is null or document is not fully active or document's
  //   visibility state is "hidden", return a promise rejected with an
  //   "InvalidStateError" DOMException.
  nsPIDOMWindowInner* window = GetParentObject()->GetAsInnerWindow();
  Document* doc = window ? window->GetExtantDoc() : nullptr;
  if (!doc || !doc->IsFullyActive() || doc->Hidden()) {
    promise->MaybeRejectWithInvalidStateError(
        "Document is null, not fully active, or hidden");
    return promise.forget();
  }

  // Step 3. Let resetResultPromise be a new promise.

  // Step 4. If this.[[playingEffectPromise]] is not null, do the following
  //   steps in parallel:
  // Step 4.1. Let effectPromise be this.[[playingEffectPromise]].
  // Step 4.2. Stop haptic effects on this's gamepad's actuator.
  // Step 4.3. If the effect has been successfully stopped, do:
  // Step 4.3.1. If effectPromise and this.[[playingEffectPromise]] are still
  //   the same, set this.[[playingEffectPromise]] to null.
  // Step 4.3.2. Queue a global task on the gamepad task source with the
  //   relevant global object of this to resolve effectPromise with "preempted".
  // Step 4.4. Resolve resetResultPromise with "complete".
  //
  // NOTE: step 4.2 ("stop haptic effects", in parallel) and step 4.4 are done
  // by the platform backend: ResetHaptic issues the stop, and the parent
  // resolves resetResultPromise with "complete" over IPC. Our backend always
  // stops successfully, so step 4.3 runs unconditionally.
  RefPtr<GamepadManager> gamepadManager(GamepadManager::GetService());
  if (!gamepadManager) {
    promise->MaybeRejectWithInvalidStateError("Gamepad service is shut down");
    return promise.forget();
  }
  gamepadManager->ResetHaptic(mGamepadHandle, mIndex, promise);

  if (mPlayingEffectPromise) {
    QueueResolvePreempted(mPlayingEffectPromise.forget());
  }

  // Step 5. Return resetResultPromise.
  return promise.forget();
}

// https://w3c.github.io/gamepad/#handling-visibility-change
void GamepadHapticActuator::HandleVisibilityHidden() {
  // Step 1. If actuator.[[playingEffectPromise]] is null, abort these steps.
  if (!mPlayingEffectPromise) {
    return;
  }
  // Step 2. Queue a global task on the gamepad task source with the relevant
  //   global object of actuator to run the following steps:
  // Step 2.1. If actuator.[[playingEffectPromise]] is null, abort these steps.
  // Step 2.2. Resolve actuator.[[playingEffectPromise]] with "preempted".
  // Step 2.3. Set actuator.[[playingEffectPromise]] to null.
  //
  // NOTE: this deliberately differs from the spec: the promise is moved out
  // now, as playEffect() step 4 does when preempting, so the task resolves the
  // effect that was playing when the document was hidden rather than whatever
  // is playing when the task runs.  See w3c/gamepad#200.
  QueueResolvePreempted(mPlayingEffectPromise.forget());
  // Step 3. Stop haptic effects on actuator.
  if (RefPtr<GamepadManager> gamepadManager = GamepadManager::GetService()) {
    gamepadManager->StopHaptics(mGamepadHandle);
  }
}

GamepadHapticActuatorType GamepadHapticActuator::Type() const { return mType; }

void GamepadHapticActuator::Set(const GamepadHapticActuator* aOther) {
  mGamepadHandle = aOther->mGamepadHandle;
  mType = aOther->mType;
  mIndex = aOther->mIndex;
}

// https://w3c.github.io/gamepad/#constructing-a-gamepadhapticactuator
// For each enum value type of GamepadHapticEffectType, if the user agent can
// send a command to initiate effects of that type on that actuator, append
// type to gamepadHapticActuator.[[effects]].
void GamepadHapticActuator::SetSupportedEffects(uint32_t aSupportedEffects) {
  mEffects.Clear();
  for (GamepadHapticEffectType type :
       MakeWebIDLEnumeratedRange<GamepadHapticEffectType>()) {
    if (aSupportedEffects & GamepadHapticEffectTypeBit(type)) {
      mEffects.AppendElement(type);
    }
  }
  // Invalidate the [Cached] effects value: this can be called after content
  // has already read .effects, when the backend reports capability after the
  // gamepad was added.
  GamepadHapticActuator_Binding::ClearCachedEffectsValue(this);
}

}  // namespace mozilla::dom
