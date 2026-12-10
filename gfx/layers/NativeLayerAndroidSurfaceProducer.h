/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_layers_NativeLayerAndroidSurfaceProducer_h
#define mozilla_layers_NativeLayerAndroidSurfaceProducer_h

#include "GLTypes.h"
#include "mozilla/Maybe.h"
#include "mozilla/RefPtr.h"
#include "mozilla/UniquePtr.h"
#include "mozilla/UniquePtrExtensions.h"
#include "mozilla/gfx/Rect.h"

namespace mozilla::layers {

class AndroidHardwareBuffer;
class SurfacePoolHandleAndroid;

// Render-thread-only drawing state for NativeLayerAndroid. Once handed off,
// surfaces are owned by AndroidSurfaceControlSubmitter.
class NativeLayerAndroidSurfaceProducer final {
 public:
  // Owns a pool checkout. Before handoff, destruction recycles the buffer with
  // its acquire fence as usage fence. After handoff, destruction discards it
  // unless ReturnToPool() was called.
  class DrawnSurface final {
   public:
    ~DrawnSurface();
    DrawnSurface(const DrawnSurface&) = delete;
    DrawnSurface& operator=(const DrawnSurface&) = delete;

    // Only use this buffer externally after TakeFrontSurface().
    AndroidHardwareBuffer* Buffer() const { return mBuffer.get(); }
    const gfx::IntRect& DisplayRect() const { return mDisplayRect; }

    // Called once by the submission owner to pass the fence to SurfaceControl.
    UniqueFileHandle TakeAcquireFence();
    // Empty on failure.
    UniqueFileHandle DuplicateAcquireFence() const;

    // aUsageFence must cover all outstanding rendering and submissions of the
    // buffer; invalid means none remain. After a tracking failure, destroy the
    // surface instead so that the buffer is discarded.
    void ReturnToPool(UniqueFileHandle&& aUsageFence);

   private:
    friend class NativeLayerAndroidSurfaceProducer;
    DrawnSurface(SurfacePoolHandleAndroid* aPool,
                 AndroidHardwareBuffer* aBuffer,
                 const gfx::IntRect& aDisplayRect,
                 UniqueFileHandle&& aAcquireFence);
    const RefPtr<SurfacePoolHandleAndroid> mPool;
    RefPtr<AndroidHardwareBuffer> mBuffer;
    const gfx::IntRect mDisplayRect;
    UniqueFileHandle mAcquireFence;
    bool mWasHandedOff = false;
  };

  NativeLayerAndroidSurfaceProducer(const gfx::IntSize& aSize,
                                    SurfacePoolHandleAndroid* aPool);
  ~NativeLayerAndroidSurfaceProducer();
  NativeLayerAndroidSurfaceProducer(const NativeLayerAndroidSurfaceProducer&) =
      delete;
  NativeLayerAndroidSurfaceProducer& operator=(
      const NativeLayerAndroidSurfaceProducer&) = delete;

  const DrawnSurface* FrontSurface() const { return mFrontSurface.get(); }

  Maybe<GLuint> NextSurfaceAsFramebuffer(const gfx::IntRect& aDisplayRect,
                                         bool aNeedsDepth);

  // Flushes rendering and exports the acquire fence, then replaces the front
  // surface. On failure only the in-progress buffer is discarded.
  bool NotifySurfaceReady();
  void DiscardInProgressSurface();

  // Transfers the front surface to the submission owner; the handler never
  // recycles it afterwards.
  UniquePtr<DrawnSurface> TakeFrontSurface();

 private:
  const gfx::IntSize mSize;
  const RefPtr<SurfacePoolHandleAndroid> mPool;
  RefPtr<AndroidHardwareBuffer> mInProgressBuffer;
  gfx::IntRect mInProgressDisplayRect;
  UniquePtr<DrawnSurface> mFrontSurface;
};

}  // namespace mozilla::layers

#endif  // mozilla_layers_NativeLayerAndroidSurfaceProducer_h
