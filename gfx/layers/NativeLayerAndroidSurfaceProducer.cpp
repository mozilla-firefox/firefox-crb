/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "NativeLayerAndroidSurfaceProducer.h"

#include <utility>

#include "GLContext.h"
#include "mozilla/Assertions.h"
#include "mozilla/layers/AndroidHardwareBuffer.h"
#include "mozilla/layers/SurfacePoolAndroid.h"
#include "mozilla/webrender/RenderThread.h"

namespace mozilla::layers {

NativeLayerAndroidSurfaceProducer::DrawnSurface::DrawnSurface(
    SurfacePoolHandleAndroid* aPool, AndroidHardwareBuffer* aBuffer,
    const gfx::IntRect& aDisplayRect, UniqueFileHandle&& aAcquireFence)
    : mPool(aPool),
      mBuffer(aBuffer),
      mDisplayRect(aDisplayRect),
      mAcquireFence(std::move(aAcquireFence)) {}

NativeLayerAndroidSurfaceProducer::DrawnSurface::~DrawnSurface() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  // Already returned to the pool by ReturnToPool().
  if (!mBuffer) {
    return;
  }
  // After the handoff, SurfaceControl may still read the buffer and the usage
  // fence is unknown, so the buffer cannot be reused. Before it, only our own
  // rendering uses the buffer, which the acquire fence covers.
  if (mWasHandedOff) {
    mPool->DiscardBuffer(mBuffer);
  } else {
    mPool->ReturnBufferToPool(mBuffer, std::move(mAcquireFence));
  }
}

UniqueFileHandle
NativeLayerAndroidSurfaceProducer::DrawnSurface::TakeAcquireFence() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  MOZ_RELEASE_ASSERT(mWasHandedOff && mBuffer && mAcquireFence);
  return std::move(mAcquireFence);
}

UniqueFileHandle
NativeLayerAndroidSurfaceProducer::DrawnSurface::DuplicateAcquireFence() const {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  MOZ_RELEASE_ASSERT(mBuffer && mAcquireFence);
  return DuplicateFileHandle(mAcquireFence);
}

void NativeLayerAndroidSurfaceProducer::DrawnSurface::ReturnToPool(
    UniqueFileHandle&& aUsageFence) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  MOZ_RELEASE_ASSERT(mWasHandedOff && mBuffer && !mAcquireFence);
  mPool->ReturnBufferToPool(mBuffer, std::move(aUsageFence));
  mBuffer = nullptr;
}

NativeLayerAndroidSurfaceProducer::NativeLayerAndroidSurfaceProducer(
    const gfx::IntSize& aSize, SurfacePoolHandleAndroid* aPool)
    : mSize(aSize), mPool(aPool) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  MOZ_RELEASE_ASSERT(mPool && !mSize.IsEmpty());
}

NativeLayerAndroidSurfaceProducer::~NativeLayerAndroidSurfaceProducer() {
  DiscardInProgressSurface();
}

Maybe<GLuint> NativeLayerAndroidSurfaceProducer::NextSurfaceAsFramebuffer(
    const gfx::IntRect& aDisplayRect, bool aNeedsDepth) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  // The previous surface must be finished or discarded first.
  if (mInProgressBuffer) {
    return Nothing();
  }
  // The display rect is the part of the buffer that is shown.
  const gfx::IntRect bounds(gfx::IntPoint(), mSize);
  if (aDisplayRect.IsEmpty() || !bounds.Contains(aDisplayRect)) {
    return Nothing();
  }
  if (mPool->gl()->IsContextLost()) {
    return Nothing();
  }
  RefPtr<AndroidHardwareBuffer> buffer = mPool->ObtainBufferFromPool(mSize);
  if (!buffer) {
    return Nothing();
  }
  const auto fb = mPool->GetFramebufferForBuffer(buffer, aNeedsDepth);
  if (!fb) {
    mPool->DiscardBuffer(buffer);
    return Nothing();
  }
  mInProgressBuffer = std::move(buffer);
  mInProgressDisplayRect = aDisplayRect;
  return fb;
}

bool NativeLayerAndroidSurfaceProducer::NotifySurfaceReady() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  MOZ_RELEASE_ASSERT(mInProgressBuffer);
  // The native fence signals when the GL commands issued so far for the buffer
  // are done. Without one, the buffer cannot be handed to SurfaceControl.
  auto acquireFence = mPool->GetFramebufferForBuffer(mInProgressBuffer, false)
                          ? CreateNativeFenceForGL(mPool->gl())
                          : UniqueFileHandle();
  if (!acquireFence) {
    DiscardInProgressSurface();
    return false;
  }
  // The new surface replaces an older front surface that was never taken; it
  // is recycled by its destructor.
  mFrontSurface.reset(new DrawnSurface(mPool, mInProgressBuffer,
                                       mInProgressDisplayRect,
                                       std::move(acquireFence)));
  mInProgressBuffer = nullptr;
  mInProgressDisplayRect = gfx::IntRect();
  return true;
}

void NativeLayerAndroidSurfaceProducer::DiscardInProgressSurface() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (mInProgressBuffer) {
    mPool->DiscardBuffer(mInProgressBuffer);
    mInProgressBuffer = nullptr;
  }
  mInProgressDisplayRect = gfx::IntRect();
}

UniquePtr<NativeLayerAndroidSurfaceProducer::DrawnSurface>
NativeLayerAndroidSurfaceProducer::TakeFrontSurface() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (mFrontSurface) {
    mFrontSurface->mWasHandedOff = true;
  }
  return std::move(mFrontSurface);
}

}  // namespace mozilla::layers
