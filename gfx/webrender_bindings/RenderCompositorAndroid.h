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
      const RefPtr<widget::CompositorWidget>&, nsACString&);
  RenderCompositorAndroid(const RefPtr<widget::CompositorWidget>&,
                          RefPtr<gl::GLContext>&&,
                          layers::NativeLayerRootAndroid*);
  ~RenderCompositorAndroid() override;

  bool BeginFrame() override;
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

  uint32_t GetMaxPartialPresentRects() override { return 0; }
  bool RequestFullRender() override { return mRequestFullRender; }
  bool SupportAsyncScreenshot() override { return false; }

  void GetCompositorCapabilities(CompositorCapabilities* aCaps) override;
  void GetWindowProperties(WindowProperties* aProperties) override;
  void CompositorEndFrame() override;
  void SetClearColor(wr::ColorF aColor) override;
  void CreateExternalSurface(NativeSurfaceId, bool) override;
  void AttachExternalImage(NativeSurfaceId, ExternalImageId) override;
  void MaybeWaitingForPendingReadFence(RenderTextureHost*) override;
  RefPtr<layers::Fence> GetAndResetReadFence() override;

 protected:
  void DoSwap() override;

 private:
  void ReportFailure();
  bool CollectUnusedBuffersAndMakeCurrent();
  bool FinishReads();

  struct GPUFrame {
    RenderedFrameId mId;
    UniqueFileHandle mFence;
  };

  static constexpr size_t kMaxPendingGPUFrames = 3;

  RefPtr<layers::NativeLayerRootAndroid> mAndroidRoot;
  RefPtr<layers::Fence> mReadFence;
  std::deque<GPUFrame> mGPUFrames;
  std::list<RefPtr<RenderTextureHost>> mReadTextures;
  RenderedFrameId mGPUFrameId{2}, mCompletedId{1};
  bool mRequestFullRender = true;
  bool mRetry = false;
  bool mFailed = false;
  bool mFrameInProgress = false;
  bool mHandlingNewSurfaceError = false;
};
}  // namespace mozilla::wr
#endif
