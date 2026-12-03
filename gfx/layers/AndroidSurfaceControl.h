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
  static bool IsSupported();
  static bool SupportsLayerGeometry();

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
    // An identity for matching the previous buffer to a submitted transaction.
    ASurfaceControl* mSurface = nullptr;
    // A valid fd must signal before the previous buffer can be reused. An
    // invalid fd means no outstanding release fence only when the enclosing
    // TransactionStats::mFencesValid is true.
    UniqueFileHandle mPreviousReleaseFence;
  };

  struct TransactionStats {
    // A negative fence fd may also mean duplication failed. Consumers must
    // refuse recycling if extraction failed, rather than treat it as no fence.
    bool mFencesValid = true;
    int64_t mLatchTime = 0;
    UniqueFileHandle mPresentFence;
    nsTArray<SurfaceStats> mSurfaceStats;
    // Keep the submitted surfaces alive when the result is dispatched to
    // another thread. The raw SurfaceStats identities must not be dereferenced.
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
    Transaction& operator=(Transaction&& aOther);

    void SetCrop(Surface* aSurface, const gfx::IntRect& aCrop);
    void SetPosition(Surface* aSurface, int32_t aX, int32_t aY);
    void SetScale(Surface* aSurface, float aX, float aY);
    void SetBufferTransform(Surface* aSurface, int32_t aTransform);
    void SetVisibility(Surface* aSurface, bool aVisible);
    void SetZOrder(Surface* aSurface, int32_t aZOrder);
    // Consumes aAcquireFence. A null buffer clears the current buffer.
    void SetBuffer(Surface* aSurface, AHardwareBuffer* aBuffer,
                   UniqueFileHandle&& aAcquireFence);
    void SetParent(Surface* aSurface, Surface* aParent);
    void SetOpaque(Surface* aSurface, bool aOpaque);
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
    // Android 13 may install a listener internally in setBuffer(). Submit such
    // a transaction before deleting it so that the listener can be released.
    // Callers should explicitly Apply(); a pending buffer is also submitted
    // when the transaction is destroyed or replaced by move assignment.
    bool mHasPendingBuffer = false;
  };
};

}  // namespace mozilla::layers

#endif  // mozilla_layers_AndroidSurfaceControl_h
