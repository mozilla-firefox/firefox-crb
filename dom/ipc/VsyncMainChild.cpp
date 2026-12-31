/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "VsyncMainChild.h"

#include "mozilla/SchedulerGroup.h"
#include "mozilla/VsyncDispatcher.h"
#include "nsThreadUtils.h"

#ifdef XP_MACOSX
#  include <pthread/qos.h>
#endif

namespace mozilla::dom {

#ifdef XP_MACOSX
static uint32_t sObservingCount = 0;
static bool sLowPriorityWithoutVsync = false;

static void UpdateMainThreadPriority() {
  pthread_set_qos_class_self_np(sLowPriorityWithoutVsync && !sObservingCount
                                    ? QOS_CLASS_BACKGROUND
                                    : QOS_CLASS_USER_INTERACTIVE,
                                0);
}

/* static */
void VsyncMainChild::SetLowPriorityWithoutVsync(bool aLowPriority) {
  MOZ_ASSERT(NS_IsMainThread());
  sLowPriorityWithoutVsync = aLowPriority;
  UpdateMainThreadPriority();
}
#endif

static void ChangeObservingCount(int32_t aChange) {
#ifdef XP_MACOSX
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(aChange > 0 || sObservingCount > 0);
  sObservingCount += aChange;
  if (sLowPriorityWithoutVsync) {
    UpdateMainThreadPriority();
  }
#endif
}

VsyncMainChild::VsyncMainChild()
    : mIsShutdown(false), mVsyncRate(TimeDuration::Forever()) {
  MOZ_ASSERT(NS_IsMainThread());
}

VsyncMainChild::~VsyncMainChild() { MOZ_ASSERT(NS_IsMainThread()); }

void VsyncMainChild::AddChildRefreshTimer(VsyncObserver* aVsyncObserver) {
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(!mObservers.Contains(aVsyncObserver));

  if (mIsShutdown) {
    return;
  }

  if (mObservers.IsEmpty()) {
    // Before asking for vsync, so that this thread can release it again.
    ChangeObservingCount(1);
    (void)PVsyncChild::SendObserve();
  }
  mObservers.AppendElement(std::move(aVsyncObserver));
}

void VsyncMainChild::RemoveChildRefreshTimer(VsyncObserver* aVsyncObserver) {
  MOZ_ASSERT(NS_IsMainThread());
  if (mIsShutdown) {
    return;
  }

  if (mObservers.RemoveElement(aVsyncObserver) && mObservers.IsEmpty()) {
    (void)PVsyncChild::SendUnobserve();
    ChangeObservingCount(-1);
  }
}

void VsyncMainChild::ActorDestroy(ActorDestroyReason aActorDestroyReason) {
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(!mIsShutdown);
  mIsShutdown = true;

  if (!mObservers.IsEmpty()) {
    (void)PVsyncChild::SendUnobserve();
    ChangeObservingCount(-1);
  }
  mObservers.Clear();
}

mozilla::ipc::IPCResult VsyncMainChild::RecvNotify(const VsyncEvent& aVsync,
                                                   const float& aVsyncRate) {
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(!mIsShutdown);

  mVsyncRate = TimeDuration::FromMilliseconds(aVsyncRate);

  for (RefPtr<VsyncObserver> observer : mObservers.ForwardRange()) {
    observer->NotifyVsync(aVsync);
  }
  return IPC_OK();
}

TimeDuration VsyncMainChild::GetVsyncRate() { return mVsyncRate; }

}  // namespace mozilla::dom
