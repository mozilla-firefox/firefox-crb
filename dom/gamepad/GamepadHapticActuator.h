/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_gamepad_GamepadHapticActuator_h
#define mozilla_dom_gamepad_GamepadHapticActuator_h

#include "mozilla/dom/Gamepad.h"
#include "mozilla/dom/GamepadHandle.h"
#include "mozilla/dom/GamepadHapticActuatorBinding.h"
#include "nsCOMPtr.h"
#include "nsWrapperCache.h"

class nsIGlobalObject;

namespace mozilla::dom {
class Promise;

class GamepadHapticActuator : public nsISupports, public nsWrapperCache {
 public:
  // |aSupportedEffects| is a GamepadHapticEffectTypeBit bitmask; it is 0 for
  // a gamepad without vibration support, whose vibrationActuator still exists
  // per spec with an empty effects list.
  GamepadHapticActuator(nsIGlobalObject* aParent, GamepadHandle aGamepadHandle,
                        uint32_t aIndex, uint32_t aSupportedEffects);

  NS_DECL_CYCLE_COLLECTING_ISUPPORTS
  NS_DECL_CYCLE_COLLECTION_WRAPPERCACHE_CLASS(GamepadHapticActuator)

  nsIGlobalObject* GetParentObject() const;

  virtual JSObject* WrapObject(JSContext* aCx,
                               JS::Handle<JSObject*> aGivenProto) override;

  already_AddRefed<Promise> Pulse(double aValue, double aDuration,
                                  ErrorResult& aRv);

  void GetEffects(nsTArray<GamepadHapticEffectType>& aResult) const;

  already_AddRefed<Promise> PlayEffect(GamepadHapticEffectType aType,
                                       const GamepadEffectParameters& aParams,
                                       ErrorResult& aRv);

  already_AddRefed<Promise> Reset(ErrorResult& aRv);

  GamepadHapticActuatorType Type() const;

  void Set(const GamepadHapticActuator* aOther);

  // Rebuild the effects list from |aSupportedEffects|, e.g. when the backend
  // reports haptic capability after the gamepad was added.
  void SetSupportedEffects(uint32_t aSupportedEffects);

  // Run the steps for the document's visibility state becoming "hidden".
  void HandleVisibilityHidden();

 private:
  virtual ~GamepadHapticActuator();

  // Queue a global task on the gamepad task source to resolve aEffectPromise
  // with "preempted", per the playEffect()/reset() algorithms.
  void QueueResolvePreempted(already_AddRefed<Promise> aEffectPromise);

 protected:
  nsCOMPtr<nsIGlobalObject> mParent;
  GamepadHandle mGamepadHandle;
  GamepadHapticActuatorType mType;
  uint32_t mIndex;
  // https://w3c.github.io/gamepad/#dfn-effects
  // The effects supported by the actuator.
  AutoTArray<GamepadHapticEffectType, 1> mEffects;
  // https://w3c.github.io/gamepad/#dfn-playingeffectpromise
  // The promise for the currently playing effect, or null if none is playing.
  RefPtr<Promise> mPlayingEffectPromise;
};

}  // namespace mozilla::dom

#endif  // mozilla_dom_gamepad_GamepadHapticActuator_h
