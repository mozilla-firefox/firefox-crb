/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */
#include "GamepadEventChannelParent.h"

#include "GamepadPlatformService.h"
#include "mozilla/dom/GamepadMonitoring.h"
#include "mozilla/ipc/BackgroundParent.h"
#include "nsThreadUtils.h"

namespace mozilla::dom {

using namespace mozilla::ipc;

namespace {

class SendGamepadUpdateRunnable final : public Runnable {
 private:
  ~SendGamepadUpdateRunnable() = default;
  RefPtr<GamepadEventChannelParent> mParent;
  GamepadChangeEvent mEvent;

 public:
  SendGamepadUpdateRunnable(GamepadEventChannelParent* aParent,
                            GamepadChangeEvent aEvent)
      : Runnable("dom::SendGamepadUpdateRunnable"),
        mParent(aParent),
        mEvent(aEvent) {
    MOZ_ASSERT(mParent);
  }
  NS_IMETHOD Run() override {
    AssertIsOnBackgroundThread();
    (void)mParent->SendGamepadUpdate(mEvent);
    return NS_OK;
  }
};

}  // namespace

already_AddRefed<GamepadEventChannelParent>
GamepadEventChannelParent::Create() {
  return RefPtr<GamepadEventChannelParent>(new GamepadEventChannelParent())
      .forget();
}

GamepadEventChannelParent::GamepadEventChannelParent() : mIsShutdown{false} {
  MOZ_DIAGNOSTIC_ASSERT(IsOnBackgroundThread());

  mBackgroundEventTarget = GetCurrentSerialEventTarget();

  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  MOZ_ASSERT(service);

  service->AddChannelParent(this);
}

void GamepadEventChannelParent::ActorDestroy(ActorDestroyReason aWhy) {
  MOZ_DIAGNOSTIC_ASSERT(IsOnBackgroundThread());
  MOZ_DIAGNOSTIC_ASSERT(!mIsShutdown);

  mIsShutdown = true;

  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  MOZ_ASSERT(service);
  service->RemoveChannelParent(this);
}

mozilla::ipc::IPCResult GamepadEventChannelParent::RecvVibrateHaptic(
    const Tainted<GamepadHandle>& aHandle,
    const Tainted<uint32_t>& aHapticIndex, const Tainted<double>& aIntensity,
    const Tainted<double>& aDuration, const uint32_t& aPromiseID) {
  // Route the legacy pulse() through the dual-rumble backend, driving both
  // motors at the requested intensity. pulse() resolves its (boolean) promise
  // immediately, so we pass kNoHapticToken and reply now rather than on
  // completion.
  const double intensity = ClampHapticMagnitude(
      MOZ_NO_VALIDATE(aIntensity, "Clamped to [0, 1] here."));
  const double duration =
      MOZ_NO_VALIDATE(aDuration, "Clamped to [0, kMaxHapticDurationMs] here.");
  const uint64_t durationMs =
      std::isnan(duration) ? 0
                           : static_cast<uint64_t>(std::clamp(
                                 duration, 0.0, double(kMaxHapticDurationMs)));
  PlayGamepadHapticEffect(aHandle, aHapticIndex,
                          GamepadHapticEffectType::Dual_rumble, durationMs, 0,
                          intensity, intensity, 0.0, 0.0, kNoHapticToken);

  if (SendReplyGamepadPromise(aPromiseID)) {
    return IPC_OK();
  }

  return IPC_FAIL(this, "SendReplyGamepadPromise fail.");
}

mozilla::ipc::IPCResult GamepadEventChannelParent::RecvStopVibrateHaptic(
    const Tainted<GamepadHandle>& aHandle) {
  StopGamepadHapticEffect(aHandle, Tainted<uint32_t>(0), kNoHapticToken);
  return IPC_OK();
}

mozilla::ipc::IPCResult GamepadEventChannelParent::RecvLightIndicatorColor(
    const Tainted<GamepadHandle>& aHandle,
    const Tainted<uint32_t>& aLightColorIndex, const uint8_t& aRed,
    const uint8_t& aGreen, const uint8_t& aBlue, const uint32_t& aPromiseID) {
  SetGamepadLightIndicatorColor(aHandle, aLightColorIndex, aRed, aGreen, aBlue);

  if (SendReplyGamepadPromise(aPromiseID)) {
    return IPC_OK();
  }

  return IPC_FAIL(this, "SendReplyGamepadPromise fail.");
}

mozilla::ipc::IPCResult GamepadEventChannelParent::RecvPlayHaptic(
    const Tainted<GamepadHandle>& aHandle,
    const Tainted<uint32_t>& aHapticIndex,
    const GamepadHapticEffectType& aEffectType, const uint64_t& aDuration,
    const uint64_t& aStartDelay, const double& aStrongMagnitude,
    const double& aWeakMagnitude, const double& aLeftTrigger,
    const double& aRightTrigger, const uint32_t& aPromiseID) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  MOZ_ASSERT(service);

  uint64_t token = service->RegisterHapticPromise(this, aPromiseID);
  PlayGamepadHapticEffect(aHandle, aHapticIndex, aEffectType, aDuration,
                          aStartDelay, aStrongMagnitude, aWeakMagnitude,
                          aLeftTrigger, aRightTrigger, token);
  return IPC_OK();
}

mozilla::ipc::IPCResult GamepadEventChannelParent::RecvResetHaptic(
    const Tainted<GamepadHandle>& aHandle,
    const Tainted<uint32_t>& aHapticIndex, const uint32_t& aPromiseID) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  MOZ_ASSERT(service);

  uint64_t token = service->RegisterHapticPromise(this, aPromiseID);
  StopGamepadHapticEffect(aHandle, aHapticIndex, token);
  return IPC_OK();
}

void GamepadEventChannelParent::DispatchHapticsResult(
    uint32_t aPromiseID, GamepadHapticsResult aResult) {
  mBackgroundEventTarget->Dispatch(
      NS_NewRunnableFunction("GamepadEventChannelParent::DispatchHapticsResult",
                             [self = RefPtr{this}, aPromiseID, aResult]() {
                               if (!self->mIsShutdown) {
                                 (void)self->SendReplyGamepadHapticsResult(
                                     aPromiseID, aResult);
                               }
                             }),
      NS_DISPATCH_NORMAL);
}

mozilla::ipc::IPCResult GamepadEventChannelParent::RecvRequestAllGamepads(
    RequestAllGamepadsResolver&& aResolver) {
  RefPtr<GamepadPlatformService> service =
      GamepadPlatformService::GetParentService();
  MOZ_ASSERT(service);

  aResolver(service->GetAllGamePads());
  return IPC_OK();
}

void GamepadEventChannelParent::DispatchUpdateEvent(
    const GamepadChangeEvent& aEvent) {
  mBackgroundEventTarget->Dispatch(new SendGamepadUpdateRunnable(this, aEvent),
                                   NS_DISPATCH_NORMAL);
}

}  // namespace mozilla::dom
