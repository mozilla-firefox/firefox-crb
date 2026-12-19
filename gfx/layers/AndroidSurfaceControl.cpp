/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "AndroidSurfaceControl.h"

#include <errno.h>
#include <poll.h>

#include <memory>
#include <utility>

#include "mozilla/Assertions.h"

// The NDK functions are weak symbols that are only available since Android 10.
// Surface::Create() and Transaction::Create() check for it, so the other
// functions are only reachable on a supported device.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunguarded-availability"

namespace mozilla::layers {
namespace {

struct SurfaceControlCompletionContext final {
  AndroidSurfaceControl::CompleteCallback mCallback;
  nsTArray<RefPtr<AndroidSurfaceControl::Surface>> mSurfaces;
};

template <typename F>
UniqueFileHandle ReadSurfaceControlFence(F&& aGetFence, bool& aFencesValid) {
  errno = 0;
  const int fd = aGetFence();
  if (fd < 0) {
    if (errno && errno != EBADF) {
      aFencesValid = false;
    }
    return UniqueFileHandle();
  }
  return UniqueFileHandle(fd);
}

void OnSurfaceControlTransactionCompleted(void* aContext,
                                          ASurfaceTransactionStats* aStats) {
  UniquePtr<SurfaceControlCompletionContext> context(
      static_cast<SurfaceControlCompletionContext*>(aContext));
  auto result = std::make_unique<AndroidSurfaceControl::TransactionStats>();
  result->mSurfaces = std::move(context->mSurfaces);

  ASurfaceControl** surfaces = nullptr;
  size_t count = 0;
  ASurfaceTransactionStats_getASurfaceControls(aStats, &surfaces, &count);
  for (size_t i = 0; i < count; ++i) {
    AndroidSurfaceControl::SurfaceStats stats;
    stats.mSurface = surfaces[i];
    stats.mPreviousReadFence = ReadSurfaceControlFence(
        [&] {
          return ASurfaceTransactionStats_getPreviousReleaseFenceFd(
              aStats, surfaces[i]);
        },
        result->mFencesValid);
    result->mSurfaceStats.AppendElement(std::move(stats));
  }
  ASurfaceTransactionStats_releaseASurfaceControls(surfaces);
  context->mCallback(std::move(result));
}

ARect SurfaceControlRectToARect(const gfx::IntRect& aRect) {
  return {aRect.X(), aRect.Y(), aRect.XMost(), aRect.YMost()};
}

}  // namespace

FenceState PollFence(const UniqueFileHandle& aFence) {
  if (!aFence) {
    return FenceState::Signaled;
  }
  pollfd fd = {aFence.get(), POLLIN, 0};
  const int result = poll(&fd, 1, 0);
  if (!result || (result < 0 && errno == EINTR)) {
    return FenceState::Pending;
  }
  if (result > 0 && (fd.revents & POLLIN) &&
      !(fd.revents & (POLLERR | POLLHUP | POLLNVAL))) {
    return FenceState::Signaled;
  }
  return FenceState::Error;
}

/* static */
already_AddRefed<AndroidSurfaceControl::Surface>
AndroidSurfaceControl::Surface::Create(ANativeWindow* aParent) {
  if (!aParent) {
    return nullptr;
  }
  if (!__builtin_available(android 29, *)) {
    return nullptr;
  }
  auto* nativeSurface =
      ASurfaceControl_createFromWindow(aParent, "GeckoRootSurface");
  return nativeSurface ? do_AddRef(new Surface(nativeSurface)) : nullptr;
}

/* static */
already_AddRefed<AndroidSurfaceControl::Surface>
AndroidSurfaceControl::Surface::Create(Surface* aParent) {
  if (!aParent) {
    return nullptr;
  }
  if (!__builtin_available(android 29, *)) {
    return nullptr;
  }
  auto* nativeSurface =
      ASurfaceControl_create(aParent->GetNativeSurface(), "GeckoChildSurface");
  return nativeSurface ? do_AddRef(new Surface(nativeSurface)) : nullptr;
}

AndroidSurfaceControl::Surface::Surface(ASurfaceControl* aSurface)
    : mSurface(aSurface) {
  MOZ_ASSERT(mSurface);
}

AndroidSurfaceControl::Surface::~Surface() {
  ASurfaceControl_release(mSurface);
}

/* static */
Maybe<AndroidSurfaceControl::Transaction>
AndroidSurfaceControl::Transaction::Create() {
  if (!__builtin_available(android 29, *)) {
    return Nothing();
  }
  auto* transaction = ASurfaceTransaction_create();
  if (!transaction) {
    return Nothing();
  }
  return Some(Transaction(transaction));
}

AndroidSurfaceControl::Transaction::Transaction(
    ASurfaceTransaction* aTransaction)
    : mTransaction(aTransaction) {
  MOZ_ASSERT(mTransaction);
}

AndroidSurfaceControl::Transaction::Transaction(Transaction&& aOther)
    : mTransaction(std::exchange(aOther.mTransaction, nullptr)),
      mOnCompleteCallback(std::move(aOther.mOnCompleteCallback)),
      mSurfaces(std::move(aOther.mSurfaces)),
      mHasPendingBuffer(std::exchange(aOther.mHasPendingBuffer, false)) {}

AndroidSurfaceControl::Transaction::~Transaction() { Destroy(); }

void AndroidSurfaceControl::Transaction::Destroy() {
  if (!mTransaction) {
    return;
  }
  if (mHasPendingBuffer) {
    Apply();
  }
  ASurfaceTransaction_delete(mTransaction);
  mTransaction = nullptr;
}

void AndroidSurfaceControl::Transaction::TrackSurface(Surface* aSurface) {
  MOZ_ASSERT(mTransaction);
  MOZ_ASSERT(aSurface);
  if (!mSurfaces.Contains(aSurface)) {
    mSurfaces.AppendElement(aSurface);
  }
}

void AndroidSurfaceControl::Transaction::SetGeometry(
    Surface* aSurface, const gfx::IntRect& aSource,
    const gfx::IntRect& aDestination, int32_t aTransform) {
  TrackSurface(aSurface);
  ASurfaceTransaction_setGeometry(mTransaction, aSurface->GetNativeSurface(),
                                  SurfaceControlRectToARect(aSource),
                                  SurfaceControlRectToARect(aDestination),
                                  aTransform);
}

void AndroidSurfaceControl::Transaction::SetVisibility(Surface* aSurface,
                                                       bool aVisible) {
  TrackSurface(aSurface);
  ASurfaceTransaction_setVisibility(mTransaction, aSurface->GetNativeSurface(),
                                    aVisible
                                        ? ASURFACE_TRANSACTION_VISIBILITY_SHOW
                                        : ASURFACE_TRANSACTION_VISIBILITY_HIDE);
}

void AndroidSurfaceControl::Transaction::SetZOrder(Surface* aSurface,
                                                   int32_t aZOrder) {
  TrackSurface(aSurface);
  ASurfaceTransaction_setZOrder(mTransaction, aSurface->GetNativeSurface(),
                                aZOrder);
}

void AndroidSurfaceControl::Transaction::SetBuffer(
    Surface* aSurface, AHardwareBuffer* aBuffer,
    UniqueFileHandle&& aAcquireFence) {
  TrackSurface(aSurface);
  ASurfaceTransaction_setBuffer(mTransaction, aSurface->GetNativeSurface(),
                                aBuffer, aAcquireFence.release());
  mHasPendingBuffer = true;
}

void AndroidSurfaceControl::Transaction::SetParent(Surface* aSurface,
                                                   Surface* aParent) {
  TrackSurface(aSurface);
  if (aParent) {
    TrackSurface(aParent);
  }
  ASurfaceTransaction_reparent(mTransaction, aSurface->GetNativeSurface(),
                               aParent ? aParent->GetNativeSurface() : nullptr);
}

void AndroidSurfaceControl::Transaction::SetOpaque(Surface* aSurface,
                                                   bool aOpaque) {
  TrackSurface(aSurface);
  ASurfaceTransaction_setBufferTransparency(
      mTransaction, aSurface->GetNativeSurface(),
      aOpaque ? ASURFACE_TRANSACTION_TRANSPARENCY_OPAQUE
              : ASURFACE_TRANSACTION_TRANSPARENCY_TRANSLUCENT);
}

void AndroidSurfaceControl::Transaction::SetSrgbDataSpace(Surface* aSurface) {
  TrackSurface(aSurface);
  ASurfaceTransaction_setBufferDataSpace(
      mTransaction, aSurface->GetNativeSurface(), ADATASPACE_SRGB);
}

void AndroidSurfaceControl::Transaction::SetDamageRect(
    Surface* aSurface, const gfx::IntRect& aRect) {
  TrackSurface(aSurface);
  const auto rect = SurfaceControlRectToARect(aRect);
  ASurfaceTransaction_setDamageRegion(mTransaction,
                                      aSurface->GetNativeSurface(), &rect, 1);
}

void AndroidSurfaceControl::Transaction::SetOnCompleteCallback(
    CompleteCallback&& aCallback) {
  MOZ_ASSERT(mTransaction);
  MOZ_ASSERT(!mOnCompleteCallback);
  MOZ_ASSERT(aCallback);
  mOnCompleteCallback = std::move(aCallback);
}

void AndroidSurfaceControl::Transaction::Apply() {
  MOZ_ASSERT(mTransaction);
  if (mOnCompleteCallback) {
    auto context = std::make_unique<SurfaceControlCompletionContext>();
    context->mCallback = std::move(mOnCompleteCallback);
    context->mSurfaces = std::move(mSurfaces);
    ASurfaceTransaction_setOnComplete(mTransaction, context.release(),
                                      OnSurfaceControlTransactionCompleted);
  }
  ASurfaceTransaction_apply(mTransaction);
  mHasPendingBuffer = false;
  mSurfaces.Clear();
}

}  // namespace mozilla::layers

#pragma clang diagnostic pop
