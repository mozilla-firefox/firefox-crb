/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_wr_RenderCompositorAndroid_h
#define mozilla_wr_RenderCompositorAndroid_h

#include <deque>
#include <list>

#include "mozilla/layers/NativeLayerAndroid.h"
#include "mozilla/webrender/RenderCompositorLayerNative.h"

namespace mozilla::wr {

// WebRender layer compositor that presents each NativeLayer as an
// ASurfaceControl. It renders the whole layer on every update and does not
// give external surfaces their own layer: they are drawn into the content
// layer (see GetWindowProperties()).
class RenderCompositorAndroid final : public RenderCompositorLayerNativeOGL {
 public:
  static UniquePtr<RenderCompositor> Create(
      const RefPtr<widget::CompositorWidget>& aWidget, nsACString& aError);
  RenderCompositorAndroid(const RefPtr<widget::CompositorWidget>& aWidget,
                          RefPtr<gl::GLContext>&& aGL,
                          layers::NativeLayerRootAndroid* aRoot);
  ~RenderCompositorAndroid() override;

  // Frame lifecycle. BeginFrame() fails without an error while too many frames
  // are in flight; NeedsRenderRetry() then asks for another attempt.
  bool BeginFrame() override;
  bool NeedsRenderRetry() const override { return mRetry; }
  bool MakeCurrent() override;
  void CancelFrame() override;
  void Pause() override;
  bool Resume() override;
  bool IsPaused() override { return mAndroidRoot->IsPaused(); }
  bool WaitForGPU() override { return true; }

  // Completion is tracked per frame with the fences of mGPUFrames.
  RenderedFrameId GetLastCompletedFrameId() override;
  RenderedFrameId UpdateFrameId() override;

  layers::WebRenderCompositor CompositorType() const override {
    return layers::WebRenderCompositor::DRAW;
  }

  uint32_t GetMaxPartialPresentRects() override { return 0; }
  bool RequestFullRender() override { return mRequestFullRender; }
  bool SupportAsyncScreenshot() override { return false; }

  void GetCompositorCapabilities(CompositorCapabilities* aCaps) override;
  void GetWindowProperties(WindowProperties* aProperties) override;
  void CompositorEndFrame() override;
  void SetClearColor(wr::ColorF aColor) override;
  // External surfaces are unsupported and fail the compositor.
  void CreateExternalSurface(NativeSurfaceId aId, bool aIsOpaque) override;
  void AttachExternalImage(NativeSurfaceId aId,
                           ExternalImageId aExternalImage) override;
  void MaybeWaitingForPendingReadFence(RenderTextureHost* aTexture) override;
  RefPtr<layers::Fence> GetAndResetReadFence() override;

 protected:
  void DoSwap() override;

 private:
  // Reports NEW_SURFACE to the RenderThread once, which recreates the
  // compositor.
  void ReportFailure();
  bool CollectUnusedBuffersAndMakeCurrent();
  // Waits for all submitted GL work and marks every frame as completed.
  bool FinishReads();

  // A frame rendered by the GPU, completed once mWriteFence signals.
  struct GPUFrame {
    RenderedFrameId mId;
    UniqueFileHandle mWriteFence;
  };

  // BeginFrame() does not start a frame while this many are still in flight.
  static constexpr size_t kMaxPendingGPUFrames = 3;

  RefPtr<layers::NativeLayerRootAndroid> mAndroidRoot;
  // Signals when the last frame's GL reads of external textures are done.
  RefPtr<layers::Fence> mReadFence;
  std::deque<GPUFrame> mGPUFrames;
  // Image reader textures to give mReadFence to in GetAndResetReadFence().
  std::list<RefPtr<RenderTextureHost>> mReadTextures;
  // Id of the latest frame that was or is being rendered.
  RenderedFrameId mGPUFrameId{2};
  // Id of the latest frame known to be completed by the GPU.
  RenderedFrameId mCompletedId{1};
  // True until a frame is committed after Pause()/Resume(), since the window
  // content is lost then.
  bool mRequestFullRender = true;
  // BeginFrame() failed temporarily; see NeedsRenderRetry().
  bool mRetry = false;
  // ReportFailure() was called, or the compositor is being destroyed.
  bool mFailed = false;
  // True between a successful BeginFrame() and DoSwap() or CancelFrame().
  bool mFrameInProgress = false;
  // Set by the first failed Resume() to let the widget replace the surface
  // before the compositor is recreated.
  bool mHandlingNewSurfaceError = false;
};

}  // namespace mozilla::wr

#endif  // mozilla_wr_RenderCompositorAndroid_h
