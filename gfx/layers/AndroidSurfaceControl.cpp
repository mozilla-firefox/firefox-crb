/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "AndroidSurfaceControl.h"

#include <dlfcn.h>
#include <errno.h>
#include <poll.h>

#include <memory>
#include <utility>

#include "mozilla/Assertions.h"

namespace mozilla::layers {
namespace {

struct SurfaceControlApi final {
  using CreateFromWindowFn = ASurfaceControl* (*)(ANativeWindow*, const char*);
  using CreateSurfaceFn = ASurfaceControl* (*)(ASurfaceControl*, const char*);
  using ReleaseSurfaceFn = void (*)(ASurfaceControl*);

  using CreateTransactionFn = ASurfaceTransaction* (*)();
  using DeleteTransactionFn = void (*)(ASurfaceTransaction*);
  using ApplyFn = void (*)(ASurfaceTransaction*);
  using OnCompleteFn = void (*)(void*, ASurfaceTransactionStats*);
  using SetOnCompleteFn = void (*)(ASurfaceTransaction*, void*, OnCompleteFn);
  using ReparentFn = void (*)(ASurfaceTransaction*, ASurfaceControl*,
                              ASurfaceControl*);
  using SetVisibilityFn = void (*)(ASurfaceTransaction*, ASurfaceControl*,
                                   int8_t);
  using SetZOrderFn = void (*)(ASurfaceTransaction*, ASurfaceControl*, int32_t);
  using SetBufferFn = void (*)(ASurfaceTransaction*, ASurfaceControl*,
                               AHardwareBuffer*, int);
  using SetTransparencyFn = void (*)(ASurfaceTransaction*, ASurfaceControl*,
                                     int8_t);
  using SetDamageRegionFn = void (*)(ASurfaceTransaction*, ASurfaceControl*,
                                     const ARect*, uint32_t);

  using GetLatchTimeFn = int64_t (*)(ASurfaceTransactionStats*);
  using GetPresentFenceFn = int (*)(ASurfaceTransactionStats*);
  using GetSurfacesFn = void (*)(ASurfaceTransactionStats*, ASurfaceControl***,
                                 size_t*);
  using ReleaseSurfacesFn = void (*)(ASurfaceControl**);
  using GetPreviousReleaseFenceFn = int (*)(ASurfaceTransactionStats*,
                                            ASurfaceControl*);

  using SetCropFn = void (*)(ASurfaceTransaction*, ASurfaceControl*,
                             const ARect&);
  using SetPositionFn = void (*)(ASurfaceTransaction*, ASurfaceControl*,
                                 int32_t, int32_t);
  using SetScaleFn = void (*)(ASurfaceTransaction*, ASurfaceControl*, float,
                              float);
  using SetBufferTransformFn = void (*)(ASurfaceTransaction*, ASurfaceControl*,
                                        int32_t);

  CreateFromWindowFn mCreateFromWindow = nullptr;
  CreateSurfaceFn mCreateSurface = nullptr;
  ReleaseSurfaceFn mReleaseSurface = nullptr;
  CreateTransactionFn mCreateTransaction = nullptr;
  DeleteTransactionFn mDeleteTransaction = nullptr;
  ApplyFn mApply = nullptr;
  SetOnCompleteFn mSetOnComplete = nullptr;
  ReparentFn mReparent = nullptr;
  SetVisibilityFn mSetVisibility = nullptr;
  SetZOrderFn mSetZOrder = nullptr;
  SetBufferFn mSetBuffer = nullptr;
  SetTransparencyFn mSetTransparency = nullptr;
  SetDamageRegionFn mSetDamageRegion = nullptr;
  GetLatchTimeFn mGetLatchTime = nullptr;
  GetPresentFenceFn mGetPresentFence = nullptr;
  GetSurfacesFn mGetSurfaces = nullptr;
  ReleaseSurfacesFn mReleaseSurfaces = nullptr;
  GetPreviousReleaseFenceFn mGetPreviousReleaseFence = nullptr;
  SetCropFn mSetCrop = nullptr;
  SetPositionFn mSetPosition = nullptr;
  SetScaleFn mSetScale = nullptr;
  SetBufferTransformFn mSetBufferTransform = nullptr;

  template <typename T>
  static bool LoadSymbol(void* aLibrary, const char* aName, T& aFunction) {
    aFunction = reinterpret_cast<T>(dlsym(aLibrary, aName));
    return aFunction != nullptr;
  }

  bool Load() {
    void* library = dlopen("libandroid.so", RTLD_LAZY | RTLD_LOCAL);
    if (!library) {
      return false;
    }

    const bool loaded =
        LoadSymbol(library, "ASurfaceControl_createFromWindow",
                   mCreateFromWindow) &&
        LoadSymbol(library, "ASurfaceControl_create", mCreateSurface) &&
        LoadSymbol(library, "ASurfaceControl_release", mReleaseSurface) &&
        LoadSymbol(library, "ASurfaceTransaction_create", mCreateTransaction) &&
        LoadSymbol(library, "ASurfaceTransaction_delete", mDeleteTransaction) &&
        LoadSymbol(library, "ASurfaceTransaction_apply", mApply) &&
        LoadSymbol(library, "ASurfaceTransaction_setOnComplete",
                   mSetOnComplete) &&
        LoadSymbol(library, "ASurfaceTransaction_reparent", mReparent) &&
        LoadSymbol(library, "ASurfaceTransaction_setVisibility",
                   mSetVisibility) &&
        LoadSymbol(library, "ASurfaceTransaction_setZOrder", mSetZOrder) &&
        LoadSymbol(library, "ASurfaceTransaction_setBuffer", mSetBuffer) &&
        LoadSymbol(library, "ASurfaceTransaction_setBufferTransparency",
                   mSetTransparency) &&
        LoadSymbol(library, "ASurfaceTransaction_setDamageRegion",
                   mSetDamageRegion) &&
        LoadSymbol(library, "ASurfaceTransactionStats_getLatchTime",
                   mGetLatchTime) &&
        LoadSymbol(library, "ASurfaceTransactionStats_getPresentFenceFd",
                   mGetPresentFence) &&
        LoadSymbol(library, "ASurfaceTransactionStats_getASurfaceControls",
                   mGetSurfaces) &&
        LoadSymbol(library, "ASurfaceTransactionStats_releaseASurfaceControls",
                   mReleaseSurfaces) &&
        LoadSymbol(library,
                   "ASurfaceTransactionStats_getPreviousReleaseFenceFd",
                   mGetPreviousReleaseFence);
    if (loaded) {
      LoadSymbol(library, "ASurfaceTransaction_setCrop", mSetCrop);
      LoadSymbol(library, "ASurfaceTransaction_setPosition", mSetPosition);
      LoadSymbol(library, "ASurfaceTransaction_setScale", mSetScale);
      LoadSymbol(library, "ASurfaceTransaction_setBufferTransform",
                 mSetBufferTransform);
    }
    if (!loaded) {
      dlclose(library);
    }
    return loaded;
  }

  static const SurfaceControlApi* Get() {
    static const SurfaceControlApi* const api = []() -> SurfaceControlApi* {
      auto candidate = std::make_unique<SurfaceControlApi>();
      return candidate->Load() ? candidate.release() : nullptr;
    }();
    return api;
  }
};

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
  const auto* api = SurfaceControlApi::Get();

  result->mLatchTime = api->mGetLatchTime(aStats);
  result->mPresentFence = ReadSurfaceControlFence(
      [&] { return api->mGetPresentFence(aStats); }, result->mFencesValid);
  ASurfaceControl** surfaces = nullptr;
  size_t count = 0;
  api->mGetSurfaces(aStats, &surfaces, &count);
  for (size_t i = 0; i < count; ++i) {
    AndroidSurfaceControl::SurfaceStats stats;
    stats.mSurface = surfaces[i];
    stats.mPreviousReleaseFence = ReadSurfaceControlFence(
        [&] { return api->mGetPreviousReleaseFence(aStats, surfaces[i]); },
        result->mFencesValid);
    result->mSurfaceStats.AppendElement(std::move(stats));
  }
  api->mReleaseSurfaces(surfaces);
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
bool AndroidSurfaceControl::IsSupported() {
  return SurfaceControlApi::Get() != nullptr;
}

bool AndroidSurfaceControl::SupportsLayerGeometry() {
  const auto* api = SurfaceControlApi::Get();
  return api && api->mSetCrop && api->mSetPosition && api->mSetScale &&
         api->mSetBufferTransform;
}

/* static */
already_AddRefed<AndroidSurfaceControl::Surface>
AndroidSurfaceControl::Surface::Create(ANativeWindow* aParent) {
  const auto* api = SurfaceControlApi::Get();
  if (!api || !aParent) {
    return nullptr;
  }
  auto* nativeSurface = api->mCreateFromWindow(aParent, "GeckoRootSurface");
  if (!nativeSurface) {
    return nullptr;
  }
  RefPtr<Surface> surface = new Surface(nativeSurface);
  return surface.forget();
}

/* static */
already_AddRefed<AndroidSurfaceControl::Surface>
AndroidSurfaceControl::Surface::Create(Surface* aParent) {
  const auto* api = SurfaceControlApi::Get();
  if (!api || !aParent) {
    return nullptr;
  }
  auto* nativeSurface =
      api->mCreateSurface(aParent->GetNativeSurface(), "GeckoChildSurface");
  if (!nativeSurface) {
    return nullptr;
  }
  RefPtr<Surface> surface = new Surface(nativeSurface);
  return surface.forget();
}

AndroidSurfaceControl::Surface::Surface(ASurfaceControl* aSurface)
    : mSurface(aSurface) {
  MOZ_ASSERT(mSurface);
}

AndroidSurfaceControl::Surface::~Surface() {
  SurfaceControlApi::Get()->mReleaseSurface(mSurface);
}

/* static */
Maybe<AndroidSurfaceControl::Transaction>
AndroidSurfaceControl::Transaction::Create() {
  const auto* api = SurfaceControlApi::Get();
  if (!api) {
    return Nothing();
  }
  auto* transaction = api->mCreateTransaction();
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

AndroidSurfaceControl::Transaction&
AndroidSurfaceControl::Transaction::operator=(Transaction&& aOther) {
  if (this != &aOther) {
    Destroy();
    mTransaction = std::exchange(aOther.mTransaction, nullptr);
    mOnCompleteCallback = std::move(aOther.mOnCompleteCallback);
    mSurfaces = std::move(aOther.mSurfaces);
    mHasPendingBuffer = std::exchange(aOther.mHasPendingBuffer, false);
  }
  return *this;
}

AndroidSurfaceControl::Transaction::~Transaction() { Destroy(); }

void AndroidSurfaceControl::Transaction::Destroy() {
  if (!mTransaction) {
    return;
  }
  if (mHasPendingBuffer) {
    Apply();
  }
  SurfaceControlApi::Get()->mDeleteTransaction(mTransaction);
  mTransaction = nullptr;
}

void AndroidSurfaceControl::Transaction::TrackSurface(Surface* aSurface) {
  MOZ_ASSERT(mTransaction);
  MOZ_ASSERT(aSurface);
  if (!mSurfaces.Contains(aSurface)) {
    mSurfaces.AppendElement(aSurface);
  }
}

void AndroidSurfaceControl::Transaction::SetCrop(Surface* aSurface,
                                                 const gfx::IntRect& aCrop) {
  MOZ_RELEASE_ASSERT(SupportsLayerGeometry());
  TrackSurface(aSurface);
  SurfaceControlApi::Get()->mSetCrop(mTransaction, aSurface->GetNativeSurface(),
                                     SurfaceControlRectToARect(aCrop));
}
void AndroidSurfaceControl::Transaction::SetPosition(Surface* aSurface,
                                                     int32_t aX, int32_t aY) {
  MOZ_RELEASE_ASSERT(SupportsLayerGeometry());
  TrackSurface(aSurface);
  SurfaceControlApi::Get()->mSetPosition(mTransaction,
                                         aSurface->GetNativeSurface(), aX, aY);
}
void AndroidSurfaceControl::Transaction::SetScale(Surface* aSurface, float aX,
                                                  float aY) {
  MOZ_RELEASE_ASSERT(SupportsLayerGeometry());
  TrackSurface(aSurface);
  SurfaceControlApi::Get()->mSetScale(mTransaction,
                                      aSurface->GetNativeSurface(), aX, aY);
}
void AndroidSurfaceControl::Transaction::SetBufferTransform(
    Surface* aSurface, int32_t aTransform) {
  MOZ_RELEASE_ASSERT(SupportsLayerGeometry());
  TrackSurface(aSurface);
  SurfaceControlApi::Get()->mSetBufferTransform(
      mTransaction, aSurface->GetNativeSurface(), aTransform);
}

void AndroidSurfaceControl::Transaction::SetVisibility(Surface* aSurface,
                                                       bool aVisible) {
  TrackSurface(aSurface);
  SurfaceControlApi::Get()->mSetVisibility(
      mTransaction, aSurface->GetNativeSurface(),
      aVisible ? ASURFACE_TRANSACTION_VISIBILITY_SHOW
               : ASURFACE_TRANSACTION_VISIBILITY_HIDE);
}

void AndroidSurfaceControl::Transaction::SetZOrder(Surface* aSurface,
                                                   int32_t aZOrder) {
  TrackSurface(aSurface);
  SurfaceControlApi::Get()->mSetZOrder(mTransaction,
                                       aSurface->GetNativeSurface(), aZOrder);
}

void AndroidSurfaceControl::Transaction::SetBuffer(
    Surface* aSurface, AHardwareBuffer* aBuffer,
    UniqueFileHandle&& aAcquireFence) {
  TrackSurface(aSurface);
  SurfaceControlApi::Get()->mSetBuffer(mTransaction,
                                       aSurface->GetNativeSurface(), aBuffer,
                                       aAcquireFence.release());
  mHasPendingBuffer = true;
}

void AndroidSurfaceControl::Transaction::SetParent(Surface* aSurface,
                                                   Surface* aParent) {
  TrackSurface(aSurface);
  if (aParent) {
    TrackSurface(aParent);
  }
  SurfaceControlApi::Get()->mReparent(
      mTransaction, aSurface->GetNativeSurface(),
      aParent ? aParent->GetNativeSurface() : nullptr);
}

void AndroidSurfaceControl::Transaction::SetOpaque(Surface* aSurface,
                                                   bool aOpaque) {
  TrackSurface(aSurface);
  SurfaceControlApi::Get()->mSetTransparency(
      mTransaction, aSurface->GetNativeSurface(),
      aOpaque ? ASURFACE_TRANSACTION_TRANSPARENCY_OPAQUE
              : ASURFACE_TRANSACTION_TRANSPARENCY_TRANSLUCENT);
}

void AndroidSurfaceControl::Transaction::SetDamageRect(
    Surface* aSurface, const gfx::IntRect& aRect) {
  TrackSurface(aSurface);
  const auto rect = SurfaceControlRectToARect(aRect);
  SurfaceControlApi::Get()->mSetDamageRegion(
      mTransaction, aSurface->GetNativeSurface(), &rect, 1);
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
  const auto* api = SurfaceControlApi::Get();
  if (mOnCompleteCallback) {
    auto context = std::make_unique<SurfaceControlCompletionContext>();
    context->mCallback = std::move(mOnCompleteCallback);
    context->mSurfaces = std::move(mSurfaces);
    api->mSetOnComplete(mTransaction, context.release(),
                        OnSurfaceControlTransactionCompleted);
  }
  api->mApply(mTransaction);
  mHasPendingBuffer = false;
  mSurfaces.Clear();
}

}  // namespace mozilla::layers
