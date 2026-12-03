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
class RenderCompositorAndroid final : public RenderCompositorLayerNativeOGL {
 public:
  static UniquePtr<RenderCompositor> Create(
      const RefPtr<widget::CompositorWidget>&, nsACString&);
  RenderCompositorAndroid(const RefPtr<widget::CompositorWidget>&,
                          RefPtr<gl::GLContext>&&,
                          layers::NativeLayerRootAndroid*);
  ~RenderCompositorAndroid() override;
  bool BeginFrame() override;
  bool BeginOffscreenFrame() override;
  RenderedFrameId EndOffscreenFrame() override;
  void CancelOffscreenFrame() override;

  bool NeedsRenderRetry() const override { return mRetry; }

  bool MakeCurrent() override;
  void CancelFrame() override;
  void Pause() override;
  bool Resume() override;

  bool IsPaused() override { return mAndroidRoot->IsPaused(); }

  bool WaitForGPU() override { return true; }

  RenderedFrameId GetLastCompletedFrameId() override;
  RenderedFrameId UpdateFrameId() override;

  layers::WebRenderCompositor CompositorType() const override {
    return layers::WebRenderCompositor::DRAW;
  }

  uint32_t GetMaxPartialPresentRects() override { return 1; }

  bool RequestFullRender() override { return mRequestFullRender; }

  bool SupportAsyncScreenshot() override { return true; }

  // The CPU snapshotter composites all layers; no single-layer fallback is
  // needed.
  bool EnableAsyncScreenshot() override { return true; }

  bool MaybeReadback(const gfx::IntSize&, const ImageFormat&,
                     const Range<uint8_t>&, bool*) override;
  bool CaptureScreenPixels(const gfx::IntRect&,
                           layers::AndroidHardwareBuffer*) override;

  void CompositorEndFrame() override;
  void BindSwapChain(NativeSurfaceId, const DeviceIntRect*, size_t) override;
  void CreateExternalSurface(NativeSurfaceId, bool) override;
  void AttachExternalImage(NativeSurfaceId, ExternalImageId) override;
  void GetCompositorCapabilities(CompositorCapabilities* aCaps) override;
  void MaybeWaitingForPendingReadFence(RenderTextureHost*) override;
  RefPtr<layers::Fence> GetAndResetReadFence() override;

 protected:
  void DoSwap() override;

 private:
  void ReportFailure();
  bool CollectUnusedBuffersAndMakeCurrent();
  // Requires our context to be current. Any export failure returns no fence.
  UniqueFileHandle CreateReadFence();
  bool FinishReads();
  RefPtr<layers::NativeLayerRootAndroid> mAndroidRoot;
  RefPtr<layers::Fence> mReadFence;

  struct GPUFrame {
    RenderedFrameId mId;
    UniqueFileHandle mFence;
  };

  // Keep older fences until polled, even when the latest frame is not ready.
  std::deque<GPUFrame> mGPUFrames;
  static constexpr size_t kMaxPendingGPUFrames = 3;
  std::list<RefPtr<RenderTextureHost>> mReadTextures;
  RenderedFrameId mGPUFrameId{2}, mCompletedId{1};
  bool mRequestFullRender = true;
  bool mRetry = false;
  bool mFailed = false;
  // Allow the widget to replace a bad surface after the first Resume failure.
  // Only a successful Resume resets this consecutive-failure state.
  bool mHandlingNewSurfaceError = false;
  // Submitted reads not yet covered by an exported fence or verified finish.
  bool mUnfencedWork = false;
  // Only a verified finish permits publishing an empty read fence.
  bool mReadsFinished = false;
};
}  // namespace mozilla::wr
#endif
