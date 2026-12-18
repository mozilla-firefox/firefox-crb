/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_layers_NativeLayerAndroid_h
#define mozilla_layers_NativeLayerAndroid_h

#include <jni.h>

#include <unordered_set>
#include <vector>

#include "mozilla/gfx/Matrix.h"
#include "mozilla/gfx/Types.h"
#include "mozilla/layers/AndroidSurfaceControlSubmitter.h"
#include "mozilla/layers/NativeLayer.h"
#include "mozilla/layers/SurfacePoolAndroid.h"

namespace mozilla::layers {

class NativeLayerAndroid;

// Presents its layers as child ASurfaceControls of the window's root control.
// All methods run on the render thread.
class NativeLayerRootAndroid final : public NativeLayerRoot {
 public:
  NativeLayerRootAndroid();

  already_AddRefed<NativeLayer> CreateLayer(
      const gfx::IntSize& aSize, bool aIsOpaque,
      SurfacePoolHandle* aSurfacePoolHandle) override;
  already_AddRefed<NativeLayer> CreateLayerForExternalTexture(
      bool aIsOpaque) override;
  // Layers are only set with SetLayers(); both of these fail the root.
  void AppendLayer(NativeLayer* aLayer) override;
  void RemoveLayer(NativeLayer* aLayer) override;
  void SetLayers(const nsTArray<RefPtr<NativeLayer>>& aLayers) override;
  bool CommitToScreen() override;

  // True if a frame can be drawn and submitted now.
  bool CanDraw();
  // True after an error, until the next successful Resume().
  bool HasFailed();
  // Shown below all layers, such as before the first frame is presented.
  void SetClearColor(const gfx::DeviceColor& aColor);

  bool IsPaused() const { return mPaused; }

  // Pause() detaches all controls from the window. Resume() creates them again
  // for aSurface, the android.view.Surface of the window.
  bool Resume(jobject aSurface);
  void Pause();
  void Shutdown();
  // Discards the uncommitted surfaces of all layers.
  void CancelFrame();

 private:
  friend class NativeLayerAndroid;
  ~NativeLayerRootAndroid() override;
  bool ApplyClearColor();
  // All live layers, including those not currently in mDesired.
  std::unordered_set<NativeLayerAndroid*> mLayers;
  // Layers from the last SetLayers() and from the last successful commit.
  std::vector<RefPtr<NativeLayerAndroid>> mDesired;
  std::vector<RefPtr<NativeLayerAndroid>> mCommitted;
  RefPtr<AndroidSurfaceControl::Surface> mRootSurface;
  RefPtr<AndroidSurfaceControl::Surface> mClearColorSurface;
  Maybe<gfx::DeviceColor> mClearColor;
  UniquePtr<AndroidSurfaceControlSubmitter> mSubmitter;
  ANativeWindow* mWindow = nullptr;
  bool mPaused = true;
  bool mFailed = false;
  bool mShutdown = false;
};

// A layer backed by one ASurfaceControl. It is drawn with GL into
// AHardwareBuffers and always re-rendered whole.
class NativeLayerAndroid final : public NativeLayer {
 public:
  NativeLayerAndroid* AsNativeLayerAndroid() override { return this; }

  gfx::IntSize GetSize() override { return mSize; }

  bool IsOpaque() override { return mOpaque; }

  void SetPosition(const gfx::IntPoint& aPosition) override {
    mPosition = aPosition;
  }

  gfx::IntPoint GetPosition() override { return mPosition; }

  void SetTransform(const gfx::Matrix4x4& aTransform) override {
    mTransform = aTransform;
  }

  gfx::Matrix4x4 GetTransform() override { return mTransform; }

  gfx::IntRect GetRect() override { return gfx::IntRect(mPosition, mSize); }

  void SetClipRect(const Maybe<gfx::IntRect>& aClip) override { mClip = aClip; }

  Maybe<gfx::IntRect> ClipRect() override { return mClip; }

  // ASurfaceControl does not support rounded clips. WebRender passes a clip
  // without radii when there is none.
  void SetRoundedClipRect(const Maybe<gfx::RoundedRect>& aClip) override {
    MOZ_ASSERT(aClip.isNothing() || aClip->corners.IsEmpty());
  }

  Maybe<gfx::RoundedRect> RoundedClipRect() override { return Nothing(); }

  gfx::IntRect CurrentSurfaceDisplayRect() override { return mDisplayRect; }

  void SetSurfaceIsFlipped(bool aFlipped) override { mFlipped = aFlipped; }

  bool SurfaceIsFlipped() override { return mFlipped; }

  void SetSamplingFilter(gfx::SamplingFilter aFilter) override {
    mFilter = aFilter;
  }

  gfx::SamplingFilter SamplingFilter() override { return mFilter; }

  RefPtr<gfx::DrawTarget> NextSurfaceAsDrawTarget(
      const gfx::IntRect& aDisplayRect, const gfx::IntRegion& aUpdateRegion,
      gfx::BackendType aBackendType) override {
    return nullptr;
  }

  // Partial updates are not supported: aUpdateRegion must cover the layer.
  Maybe<GLuint> NextSurfaceAsFramebuffer(const gfx::IntRect& aDisplayRect,
                                         const gfx::IntRegion& aUpdateRegion,
                                         bool aNeedsDepth) override;
  void NotifySurfaceReady() override;
  void DiscardBackbuffers() override;
  // External images are not supported and fail the root.
  void AttachExternalImage(wr::RenderTextureHost* aExternalImage) override;

  RefPtr<GpuFence> GetGpuFence() override { return nullptr; }

 private:
  friend class NativeLayerRootAndroid;
  NativeLayerAndroid(NativeLayerRootAndroid* aRoot, const gfx::IntSize& aSize,
                     bool aOpaque, SurfacePoolHandleAndroid* aPool);
  ~NativeLayerAndroid() override;
  bool InitControls(AndroidSurfaceControl::Surface* aParent);
  void ResetControls();
  struct Geometry;
  // Nothing if the layer's transform cannot be expressed as an ASurfaceControl
  // geometry. aDisplay is the part of the buffer to show.
  Maybe<Geometry> ComputeGeometry(const gfx::IntRect& aDisplay) const;
  void Configure(AndroidSurfaceControl::Transaction& aTx, int32_t aOrder,
                 const Geometry& aGeometry);
  // Discards both the in-progress and the not yet committed surface.
  void CancelDrawing();
  NativeLayerRootAndroid* mRoot;
  const gfx::IntSize mSize;
  const bool mOpaque;
  const RefPtr<SurfacePoolHandleAndroid> mPool;
  RefPtr<AndroidSurfaceControl::Surface> mSurface;
  UniquePtr<NativeLayerAndroidSurfaceProducer> mProducer;
  // Drawn surface waiting to be submitted by the next CommitToScreen().
  UniquePtr<NativeLayerAndroidSurfaceProducer::DrawnSurface> mPending;
  gfx::IntPoint mPosition;
  gfx::Matrix4x4 mTransform;
  Maybe<gfx::IntRect> mClip;
  // Display rect of the last committed surface.
  gfx::IntRect mDisplayRect;
  gfx::SamplingFilter mFilter = gfx::SamplingFilter::LINEAR;
  bool mFlipped = false;
  // True between NextSurfaceAsFramebuffer() and NotifySurfaceReady().
  bool mDrawing = false;
};

}  // namespace mozilla::layers

#endif  // mozilla_layers_NativeLayerAndroid_h
