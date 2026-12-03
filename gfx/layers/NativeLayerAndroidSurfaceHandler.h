/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_layers_NativeLayerAndroidSurfaceHandler_h
#define mozilla_layers_NativeLayerAndroidSurfaceHandler_h

#include "GLTypes.h"
#include "mozilla/Maybe.h"
#include "mozilla/RefPtr.h"
#include "mozilla/UniquePtr.h"
#include "mozilla/UniquePtrExtensions.h"
#include "mozilla/gfx/Rect.h"
#include "nsRegion.h"

namespace mozilla::layers {

class AndroidHardwareBuffer;
class SurfacePoolHandleAndroid;

// Render-thread-only drawing state for NativeLayerAndroid. Submitted
// surfaces are owned separately by the transaction history, not by this class.
// Partial GPU redraws require a full valid source FBO from the current lease.
class NativeLayerAndroidSurfaceHandler final {
 public:
  // Owns a pool checkout. If never handed to the submission path, destruction
  // recycles it with its rendering fence. After handoff, destruction discards
  // it unless the submission owner explicitly returns it with a usage fence.
  class Surface final {
   public:
    ~Surface();
    Surface(const Surface&) = delete;
    Surface& operator=(const Surface&) = delete;

    // Only use this buffer externally after TakeFrontSurface().
    AndroidHardwareBuffer* Buffer() const { return mBuffer.get(); }
    const gfx::IntRect& DisplayRect() const { return mDisplayRect; }

    // Called exactly once by the submission owner, which transfers this fence
    // to SurfaceControl. An export failure never produces a ready Surface.
    UniqueFileHandle TakeAcquireFence();
    // Fallibly retain completion, including reads performed before drawing.
    // This can be called before handoff to protect a partial-copy source.
    UniqueFileHandle DuplicateAcquireFence() const;

    // Called only after the owner stops using this surface and accounts for
    // ALL outstanding rendering/submissions. An invalid usage fence means all
    // accesses have already finished. Failed submission/fence tracking should
    // simply destroy this object, discarding its buffer rather than recycling.
    void ReturnToPool(UniqueFileHandle&& aUsageFence);

   private:
    friend class NativeLayerAndroidSurfaceHandler;
    Surface(SurfacePoolHandleAndroid* aPool, AndroidHardwareBuffer* aBuffer,
            const gfx::IntRect& aDisplayRect, UniqueFileHandle&& aAcquireFence);
    const RefPtr<SurfacePoolHandleAndroid> mPool;
    RefPtr<AndroidHardwareBuffer> mBuffer;
    const gfx::IntRect mDisplayRect;
    UniqueFileHandle mAcquireFence;
    bool mWasHandedOff = false;
  };

  NativeLayerAndroidSurfaceHandler(const gfx::IntSize& aSize,
                                   SurfacePoolHandleAndroid* aPool);
  ~NativeLayerAndroidSurfaceHandler();
  NativeLayerAndroidSurfaceHandler(const NativeLayerAndroidSurfaceHandler&) =
      delete;
  NativeLayerAndroidSurfaceHandler& operator=(
      const NativeLayerAndroidSurfaceHandler&) = delete;

  gfx::IntSize Size() const { return mSize; }
  const Surface* FrontSurface() const { return mFrontSurface.get(); }

  // Partial updates need aSourceFB with full valid contents in this context.
  // Copy it before the caller draws. aDisplayRect must be nonempty and inside
  // the buffer bounds. Reject unsupported requests before changing the ready
  // front. After success, draw to the returned FBO, unbind it, then call either
  // NotifySurfaceReady() or DiscardInProgressSurface() before requesting again.
  Maybe<GLuint> NextSurfaceAsFramebuffer(
      const gfx::IntRect& aDisplayRect, const gfx::IntRegion& aUpdateRegion,
      bool aNeedsDepth, const Maybe<GLuint>& aSourceFB = Nothing());

  // Flush rendering and export a native acquire fence before replacing the
  // ready front. On failure, discard only the in-progress buffer; the previous
  // ready front (and any previously submitted surface) remains unchanged.
  bool NotifySurfaceReady();
  void DiscardInProgressSurface();

  // Transfer the ready front to the submission/history owner. The
  // handler never recycles it after this point. Taking it does not affect any
  // already submitted surface or SurfaceControl transaction.
  UniquePtr<Surface> TakeFrontSurface();

 private:
  const gfx::IntSize mSize;
  const RefPtr<SurfacePoolHandleAndroid> mPool;
  RefPtr<AndroidHardwareBuffer> mInProgressBuffer;
  gfx::IntRect mInProgressDisplayRect;
  UniquePtr<Surface> mFrontSurface;
};

}  // namespace mozilla::layers
#endif
