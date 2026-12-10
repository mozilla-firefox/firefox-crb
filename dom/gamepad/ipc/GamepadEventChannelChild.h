/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
#ifndef DOM_GAMEPAD_IPC_GAMEPADEVENTCHANNELCHILD_H_
#define DOM_GAMEPAD_IPC_GAMEPADEVENTCHANNELCHILD_H_

#include "mozilla/dom/PGamepadEventChannelChild.h"
#include "nsRefPtrHashtable.h"
#include "nsTHashMap.h"

#ifndef mozilla_dom_GamepadEventChannelChild_h_
#  define mozilla_dom_GamepadEventChannelChild_h_

namespace mozilla::dom {

class GamepadEventChannelChild final : public PGamepadEventChannelChild {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(GamepadEventChannelChild, override)

  static already_AddRefed<GamepadEventChannelChild> Create();

  mozilla::ipc::IPCResult RecvGamepadUpdate(
      const GamepadChangeEvent& aGamepadEvent);
  mozilla::ipc::IPCResult RecvReplyGamepadPromise(const uint32_t& aPromiseID);
  mozilla::ipc::IPCResult RecvReplyGamepadHapticsResult(
      const uint32_t& aPromiseID, const GamepadHapticsResult& aResult);
  void AddPromise(const uint32_t& aID, dom::Promise* aPromise);
  // aResultIfDestroyed settles the promise if the actor goes away before the
  // parent replies.
  void AddHapticsPromise(uint32_t aID, dom::Promise* aPromise,
                         GamepadHapticsResult aResultIfDestroyed);
  void ActorDestroy(ActorDestroyReason aWhy) override;

  GamepadEventChannelChild(const GamepadEventChannelChild&) = delete;
  GamepadEventChannelChild(GamepadEventChannelChild&&) = delete;
  GamepadEventChannelChild& operator=(const GamepadEventChannelChild&) = delete;
  GamepadEventChannelChild& operator=(GamepadEventChannelChild&&) = delete;

 private:
  GamepadEventChannelChild() = default;
  ~GamepadEventChannelChild() = default;

  nsRefPtrHashtable<nsUint32HashKey, dom::Promise> mPromiseList;
  struct HapticsPromise {
    RefPtr<dom::Promise> mPromise;
    GamepadHapticsResult mResultIfDestroyed;
  };
  nsTHashMap<nsUint32HashKey, HapticsPromise> mHapticsPromises;
};

}  // namespace mozilla::dom

#endif

#endif  // DOM_GAMEPAD_IPC_GAMEPADEVENTCHANNELCHILD_H_
