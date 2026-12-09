/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_layers_AndroidSurfaceControl_h
#define mozilla_layers_AndroidSurfaceControl_h

#include <android/native_window.h>
#include <android/surface_control.h>

#include <functional>

#include "mozilla/Maybe.h"
#include "mozilla/RefPtr.h"
#include "mozilla/UniquePtr.h"
#include "mozilla/UniquePtrExtensions.h"
#include "mozilla/gfx/Rect.h"
#include "nsISupportsImpl.h"
#include "nsTArray.h"

namespace mozilla::layers {

enum class FenceState { Pending, Signaled, Error };

// Non-blocking check of a sync fence. An empty fence counts as signaled.
FenceState PollFence(const UniqueFileHandle& aFence);

// Thin wrapper over the NDK SurfaceControl API, resolved dynamically.
class AndroidSurfaceControl final {
 public:
  class Surface final {
   public:
    NS_INLINE_DECL_THREADSAFE_REFCOUNTING(Surface)

    static already_AddRefed<Surface> Create(ANativeWindow* aParent);
    static already_AddRefed<Surface> Create(Surface* aParent);

    ASurfaceControl* GetNativeSurface() const { return mSurface; }

   private:
    explicit Surface(ASurfaceControl* aSurface);
    // Releasing this reference does not detach the surface from its parent.
    // The owner must explicitly reparent it to null when removing it.
    ~Surface();

    ASurfaceControl* const mSurface;
  };

  struct SurfaceStats {
    // Only an identity for matching a submitted change; never dereference it.
    ASurfaceControl* mSurface = nullptr;
    // Must signal before the previous buffer is reused. Invalid means there is
    // no fence only if TransactionStats::mFencesValid.
    UniqueFileHandle mPreviousReleaseFence;
  };

  struct TransactionStats {
    // False if reading a fence failed, in which case buffers must not be
    // recycled.
    bool mFencesValid = true;
    nsTArray<SurfaceStats> mSurfaceStats;
    // Keeps the surfaces behind SurfaceStats::mSurface alive while the result
    // is dispatched to another thread.
    nsTArray<RefPtr<Surface>> mSurfaces;
  };

  using CompleteCallback = std::function<void(UniquePtr<TransactionStats>)>;

  class Transaction final {
   public:
    static Maybe<Transaction> Create();
    ~Transaction();

    Transaction(const Transaction&) = delete;
    Transaction& operator=(const Transaction&) = delete;
    Transaction(Transaction&& aOther);

    // Draws aSource, a rect of the buffer, in aDestination, a rect in the
    // parent's space. aTransform is an ANATIVEWINDOW_TRANSFORM_* value.
    void SetGeometry(Surface* aSurface, const gfx::IntRect& aSource,
                     const gfx::IntRect& aDestination, int32_t aTransform);
    void SetVisibility(Surface* aSurface, bool aVisible);
    void SetZOrder(Surface* aSurface, int32_t aZOrder);
    // Consumes aAcquireFence. A null buffer clears the current buffer.
    void SetBuffer(Surface* aSurface, AHardwareBuffer* aBuffer,
                   UniqueFileHandle&& aAcquireFence);
    void SetParent(Surface* aSurface, Surface* aParent);
    void SetOpaque(Surface* aSurface, bool aOpaque);
    // Declares the buffer's color space as sRGB, so that the system does not
    // have to guess it. The layers are rendered as sRGB; HDR is not supported.
    // SetColor() also uses sRGB.
    void SetSrgbDataSpace(Surface* aSurface);
    // Fills the surface with a color, which replaces its buffer.
    void SetColor(Surface* aSurface, float aR, float aG, float aB, float aA);
    void SetDamageRect(Surface* aSurface, const gfx::IntRect& aRect);

    // The callback can run on any thread, including after compositor teardown.
    // It must not access render-thread resources without dispatching
    // explicitly.
    void SetOnCompleteCallback(CompleteCallback&& aCallback);
    void Apply();

   private:
    explicit Transaction(ASurfaceTransaction* aTransaction);
    void TrackSurface(Surface* aSurface);
    void Destroy();

    ASurfaceTransaction* mTransaction = nullptr;
    CompleteCallback mOnCompleteCallback;
    nsTArray<RefPtr<Surface>> mSurfaces;
    // Android 13 may install a listener in setBuffer() that is only released
    // when the transaction is applied, so a pending buffer is applied on
    // destruction.
    bool mHasPendingBuffer = false;
  };
};

}  // namespace mozilla::layers

#endif  // mozilla_layers_AndroidSurfaceControl_h
