/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
#ifndef mozilla_layers_NativeLayerAndroid_h
#define mozilla_layers_NativeLayerAndroid_h
#include <unordered_set>
#include <vector>

#include "mozilla/gfx/Matrix.h"
#include "mozilla/gfx/Types.h"
#include "mozilla/layers/AndroidSurfaceControlSubmission.h"
#include "mozilla/layers/NativeLayer.h"
#include "mozilla/layers/SurfacePoolAndroid.h"

namespace mozilla::layers {
class NativeLayerAndroid;

// All methods run on the render thread.
class NativeLayerRootAndroid final : public NativeLayerRoot {
 public:
  NativeLayerRootAndroid();

  already_AddRefed<NativeLayer> CreateLayer(const gfx::IntSize&, bool,
                                            SurfacePoolHandle*) override;
  already_AddRefed<NativeLayer> CreateLayerForExternalTexture(bool) override;
  void AppendLayer(NativeLayer*) override;
  void RemoveLayer(NativeLayer*) override;
  void SetLayers(const nsTArray<RefPtr<NativeLayer>>&) override;
  bool CommitToScreen() override;
  bool CanDraw();
  bool HasFailed();
  // Shown below all layers, such as before the first frame is presented.
  void SetClearColor(const gfx::DeviceColor& aColor);

  bool IsPaused() const { return mPaused; }

  bool Resume(ANativeWindow*);
  void Pause();
  void Shutdown();
  void CancelFrame();

 private:
  friend class NativeLayerAndroid;
  ~NativeLayerRootAndroid() override;
  bool ApplyClearColor();
  std::unordered_set<NativeLayerAndroid*> mLayers;
  std::vector<RefPtr<NativeLayerAndroid>> mDesired, mCommitted;
  RefPtr<AndroidSurfaceControl::Surface> mRootSurface;
  RefPtr<AndroidSurfaceControl::Surface> mClearColorSurface;
  Maybe<gfx::DeviceColor> mClearColor;
  UniquePtr<AndroidSurfaceControlSubmission> mSubmission;
  ANativeWindow* mWindow = nullptr;
  bool mPaused = true;
  bool mFailed = false;
  bool mShutdown = false;
};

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

  void SetRoundedClipRect(const Maybe<gfx::RoundedRect>& aClip) override {
    mRoundedClip = aClip;
  }

  Maybe<gfx::RoundedRect> RoundedClipRect() override { return mRoundedClip; }

  gfx::IntRect CurrentSurfaceDisplayRect() override { return mDisplayRect; }

  void SetSurfaceIsFlipped(bool aFlipped) override { mFlipped = aFlipped; }

  bool SurfaceIsFlipped() override { return mFlipped; }

  void SetSamplingFilter(gfx::SamplingFilter aFilter) override {
    mFilter = aFilter;
  }

  gfx::SamplingFilter SamplingFilter() override { return mFilter; }

  RefPtr<gfx::DrawTarget> NextSurfaceAsDrawTarget(const gfx::IntRect&,
                                                  const gfx::IntRegion&,
                                                  gfx::BackendType) override {
    return nullptr;
  }

  // Partial updates are not supported: the update region must cover the layer.
  Maybe<GLuint> NextSurfaceAsFramebuffer(const gfx::IntRect&,
                                         const gfx::IntRegion&, bool) override;
  void NotifySurfaceReady() override;
  void DiscardBackbuffers() override;
  void AttachExternalImage(wr::RenderTextureHost*) override;

  RefPtr<GpuFence> GetGpuFence() override { return nullptr; }

 private:
  friend class NativeLayerRootAndroid;
  NativeLayerAndroid(NativeLayerRootAndroid*, const gfx::IntSize&, bool,
                     SurfacePoolHandleAndroid*);
  ~NativeLayerAndroid() override;
  bool InitControls(AndroidSurfaceControl::Surface*);
  void ResetControls();
  struct Geometry;
  // Nothing if the layer's transform cannot be expressed as an ASurfaceControl
  // geometry. aDisplay is the part of the buffer to show.
  Maybe<Geometry> ComputeGeometry(const gfx::IntRect& aDisplay) const;
  void Configure(AndroidSurfaceControl::Transaction&, int32_t, const Geometry&);
  void CancelDrawing();
  NativeLayerRootAndroid* mRoot;
  const gfx::IntSize mSize;
  const bool mOpaque;
  const RefPtr<SurfacePoolHandleAndroid> mPool;
  RefPtr<AndroidSurfaceControl::Surface> mSurface;
  UniquePtr<NativeLayerAndroidSurfaceHandler> mHandler;
  UniquePtr<NativeLayerAndroidSurfaceHandler::Surface> mPending;
  gfx::IntPoint mPosition;
  gfx::Matrix4x4 mTransform;
  Maybe<gfx::IntRect> mClip;
  Maybe<gfx::RoundedRect> mRoundedClip;
  gfx::IntRect mDisplayRect;
  gfx::SamplingFilter mFilter = gfx::SamplingFilter::LINEAR;
  bool mFlipped = false;
  bool mDrawing = false;
};
}  // namespace mozilla::layers
#endif
