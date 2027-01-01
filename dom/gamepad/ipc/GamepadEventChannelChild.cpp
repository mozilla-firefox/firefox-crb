/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */
#include "GamepadEventChannelChild.h"

#include "mozilla/dom/GamepadManager.h"
#include "mozilla/dom/Promise.h"

namespace mozilla::dom {

namespace {

class GamepadUpdateRunnable final : public Runnable {
 public:
  explicit GamepadUpdateRunnable(const GamepadChangeEvent& aGamepadEvent)
      : Runnable("dom::GamepadUpdateRunnable"), mEvent(aGamepadEvent) {}
  NS_IMETHOD Run() override {
    RefPtr<GamepadManager> svc(GamepadManager::GetService());
    if (svc) {
      svc->Update(mEvent);
    }
    return NS_OK;
  }

 protected:
  GamepadChangeEvent mEvent;
};

}  // namespace

already_AddRefed<GamepadEventChannelChild> GamepadEventChannelChild::Create() {
  return RefPtr<GamepadEventChannelChild>(new GamepadEventChannelChild())
      .forget();
}

mozilla::ipc::IPCResult GamepadEventChannelChild::RecvGamepadUpdate(
    const GamepadChangeEvent& aGamepadEvent) {
  DebugOnly<nsresult> rv =
      NS_DispatchToMainThread(new GamepadUpdateRunnable(aGamepadEvent));
  NS_WARNING_ASSERTION(NS_SUCCEEDED(rv), "NS_DispatchToMainThread failed");
  return IPC_OK();
}

void GamepadEventChannelChild::AddPromise(const uint32_t& aID,
                                          dom::Promise* aPromise) {
  MOZ_ASSERT(!mPromiseList.Contains(aID));
  mPromiseList.InsertOrUpdate(aID, RefPtr{aPromise});
}

void GamepadEventChannelChild::AddHapticsPromise(
    uint32_t aID, dom::Promise* aPromise,
    GamepadHapticsResult aResultIfDestroyed) {
  MOZ_ASSERT(!mHapticsPromises.Contains(aID));
  mHapticsPromises.InsertOrUpdate(
      aID, HapticsPromise{RefPtr{aPromise}, aResultIfDestroyed});
}

void GamepadEventChannelChild::ActorDestroy(ActorDestroyReason aWhy) {
  // Nothing will reply once the channel is gone (e.g. the last gamepad
  // listener went away while an effect was playing), so settle the pending
  // playEffect()/reset() promises now.
  auto promises = std::move(mHapticsPromises);
  for (const auto& promise : promises.Values()) {
    promise.mPromise->MaybeResolve(promise.mResultIfDestroyed);
  }
}

mozilla::ipc::IPCResult GamepadEventChannelChild::RecvReplyGamepadPromise(
    const uint32_t& aPromiseID) {
  RefPtr<dom::Promise> p;
  if (!mPromiseList.Get(aPromiseID, getter_AddRefs(p))) {
    MOZ_CRASH("We should always have a promise.");
  }

  p->MaybeResolve(true);
  mPromiseList.Remove(aPromiseID);
  return IPC_OK();
}

mozilla::ipc::IPCResult GamepadEventChannelChild::RecvReplyGamepadHapticsResult(
    const uint32_t& aPromiseID, const GamepadHapticsResult& aResult) {
  auto p = mHapticsPromises.Extract(aPromiseID);
  if (!p) {
    return IPC_FAIL(this, "Unknown haptics promise ID");
  }
  p->mPromise->MaybeResolve(aResult);
  return IPC_OK();
}

}  // namespace mozilla::dom
