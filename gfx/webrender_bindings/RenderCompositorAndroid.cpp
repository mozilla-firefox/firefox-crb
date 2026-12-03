/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
#include "RenderCompositorAndroid.h"

#include <android/native_window_jni.h>
#include <errno.h>
#include <poll.h>

#include <algorithm>
#include <memory>

#include "GLContext.h"
#include "GLContextEGL.h"
#include "mozilla/java/GeckoSurfaceTextureWrappers.h"
#include "mozilla/layers/AndroidHardwareBuffer.h"
#include "mozilla/layers/AndroidImageReader.h"
#include "mozilla/layers/Fence.h"
#include "mozilla/webrender/RenderAndroidImageReaderImageTextureHost.h"
#include "mozilla/webrender/RenderTextureHost.h"
#include "mozilla/webrender/RenderThread.h"
#include "mozilla/widget/AndroidCompositorWidget.h"

namespace mozilla::wr {
bool RenderCompositorAndroid::MaybeReadback(const gfx::IntSize& aSize,
                                            const ImageFormat& aFormat,
                                            const Range<uint8_t>& aOutput,
                                            bool* aNeedsYFlip) {
  const bool success = RenderCompositorLayerNative::MaybeReadback(
      aSize, aFormat, aOutput, nullptr);
  // Snapshot pixels are already in window coordinates with a top-left origin.
  if (aNeedsYFlip) {
    *aNeedsYFlip = false;
  }
  return success;
}

bool RenderCompositorAndroid::CaptureScreenPixels(
    const gfx::IntRect& aSourceRect, layers::AndroidHardwareBuffer* aBuffer) {
  if (!aBuffer || aBuffer->mStride > uint32_t(INT32_MAX / 4)) {
    return false;
  }
  AHardwareBuffer_Desc desc{};
  AHardwareBuffer_describe(aBuffer->GetNativeBuffer(), &desc);
  const uint64_t usage = desc.usage & AHARDWAREBUFFER_USAGE_CPU_WRITE_MASK;
  if (!usage || (aBuffer->mFormat != gfx::SurfaceFormat::R8G8B8A8 &&
                 aBuffer->mFormat != gfx::SurfaceFormat::R8G8B8X8 &&
                 aBuffer->mFormat != gfx::SurfaceFormat::B8G8R8A8 &&
                 aBuffer->mFormat != gfx::SurfaceFormat::B8G8R8X8)) {
    return false;
  }
  auto source = mAndroidRoot->Snapshot(GetBufferSize().ToUnknownSize());
  // Snapshot may have selected another layer's producer context.
  if (!MakeCurrent() || !source) {
    return false;
  }
  auto frame = layers::AndroidSnapshotFrame::Resize(*source, aSourceRect,
                                                    aBuffer->mSize);
  if (!frame) {
    return false;
  }
  void* data = nullptr;
  if (aBuffer->Lock(usage, nullptr, &data)) {
    return false;
  }
  const bool copied =
      frame->CopyTo(static_cast<uint8_t*>(data), int32_t(aBuffer->mStride) * 4,
                    aBuffer->mSize, aBuffer->mFormat);
  // Unlock publishes the destination acquire fence through
  // AndroidHardwareBuffer.
  const int unlockResult = aBuffer->Unlock();
  return copied && !unlockResult;
}

UniquePtr<RenderCompositor> RenderCompositorAndroid::Create(
    const RefPtr<widget::CompositorWidget>& aWidget, nsACString& aError) {
  if (!layers::AndroidSurfaceControl::SupportsLayerGeometry()) {
    return nullptr;
  }
  RefPtr<gl::GLContext> gl = RenderThread::Get()->SingletonGL(aError);
  if (!gl || !gl->IsSupported(gl::GLFeature::framebuffer_blit) ||
      gl->GetContextType() != gl::GLContextType::EGL || !gl->MakeCurrent()) {
    return nullptr;
  }
  auto* egl = gl::GLContextEGL::Cast(gl)->mEgl.get();
  if (!egl->IsExtensionSupported(gl::EGLExtension::KHR_fence_sync) ||
      !egl->IsExtensionSupported(gl::EGLExtension::ANDROID_native_fence_sync)) {
    return nullptr;
  }
  auto pool = RenderThread::Get()->SharedSurfacePool();
  if (!pool || !pool->GetHandleForGL(gl)) {
    return nullptr;
  }
  RefPtr<layers::NativeLayerRootAndroid> root =
      new layers::NativeLayerRootAndroid();
  return std::make_unique<RenderCompositorAndroid>(aWidget, std::move(gl),
                                                   root);
}

RenderCompositorAndroid::RenderCompositorAndroid(
    const RefPtr<widget::CompositorWidget>& aWidget,
    RefPtr<gl::GLContext>&& aGL, layers::NativeLayerRootAndroid* aRoot)
    : RenderCompositorLayerNativeOGL(aWidget, std::move(aGL), aRoot),
      mAndroidRoot(aRoot) {}

RenderCompositorAndroid::~RenderCompositorAndroid() {
  // Do not report errors to the RenderThread while being destroyed.
  mFailed = true;
  CancelFrame();
  GetAndResetReadFence();
  for (auto& texture : mReadTextures) {
    // A failed finish must not release the last AImage when this compositor
    // goes away. Retain only the exact image, not a GL-owning texture host.
    texture->AsRenderAndroidImageReaderImageTextureHost()
        ->NotifyReadCompletionUnknown();
  }
  mAndroidRoot->Shutdown();
  if (MakeCurrent()) {
    java::GeckoSurfaceTexture::DestroyUnused((int64_t)gl());
  }
}

void RenderCompositorAndroid::ReportFailure() {
  if (mFailed) {
    return;
  }
  mFailed = true;
  RenderThread::Get()->HandleWebRenderError(WebRenderError::NEW_SURFACE);
}

bool RenderCompositorAndroid::MakeCurrent() {
  gl::GLContextEGL::Cast(mGL)->SetEGLSurfaceOverride(EGL_NO_SURFACE);
  return mGL->MakeCurrent();
}

bool RenderCompositorAndroid::CollectUnusedBuffersAndMakeCurrent() {
  mSurfacePoolHandle->AsSurfacePoolHandleAndroid()->CollectUnusedBuffers();
  // Maintenance may select another context. Restore ours before rendering or
  // creating a fence; callers can still abort at either frame boundary.
  if (!MakeCurrent() || mGL->IsContextLost()) {
    ReportFailure();
    return false;
  }
  return true;
}

bool RenderCompositorAndroid::BeginFrame() {
  static_assert(kMaxPendingGPUFrames <
                layers::AndroidImageReader::kMaxAcquiredImages);
  mRetry = false;
  if (IsPaused() || mFailed) {
    return false;
  }
  GetLastCompletedFrameId();
  if (mFailed) {
    return false;
  }
  if (mAndroidRoot->HasFailed()) {
    ReportFailure();
    return false;
  }
  if (!mAndroidRoot->CanDraw() || mGPUFrames.size() >= kMaxPendingGPUFrames) {
    if (mAndroidRoot->HasFailed()) {
      ReportFailure();
      return false;
    }
    mRetry = true;
    return false;
  }
  if (!CollectUnusedBuffersAndMakeCurrent() ||
      !RenderCompositorLayerNativeOGL::BeginFrame()) {
    return false;
  }
  java::GeckoSurfaceTexture::DestroyUnused((int64_t)gl());
  const bool drawing = MakeCurrent();
  mUnfencedWork |= drawing;
  return drawing;
}

bool RenderCompositorAndroid::BeginOffscreenFrame() {
  mRetry = false;
  GetLastCompletedFrameId();
  if (mFailed) {
    return false;
  }
  if (mGPUFrames.size() >= kMaxPendingGPUFrames) {
    mRetry = true;
    return false;
  }
  // No root transaction or window is needed, including while paused. Mark
  // work only at the rendering boundary; readback and teardown also
  // MakeCurrent.
  if (!CollectUnusedBuffersAndMakeCurrent()) {
    return false;
  }
  mUnfencedWork = true;
  return true;
}

RenderedFrameId RenderCompositorAndroid::EndOffscreenFrame() {
  // Bypass the no-work UpdateFrameId override: this frame needs its own fence.
  auto id = RenderCompositor::UpdateFrameId();
  DoSwap();
  return id;
}

void RenderCompositorAndroid::CancelOffscreenFrame() {
  CancelFrame();
  // RenderThread does not collect read fences for an aborted render. Deliver
  // the verified finish to its inputs here, retaining them if finish failed.
  GetAndResetReadFence();
}

void RenderCompositorAndroid::CancelFrame() {
  if (mUnfencedWork) {
    FinishReads();
  }
  mCurrentlyBoundNativeLayer = nullptr;
  mAndroidRoot->CancelFrame();
  mAddedLayers.Clear();
}

void RenderCompositorAndroid::Pause() {
  CancelFrame();
  mAndroidRoot->Pause();
  mRequestFullRender = true;
  mRetry = false;
}

bool RenderCompositorAndroid::Resume() {
  if (mFailed) {
    return false;
  }
  // Do not leave the old root active if the widget or replacement surface is
  // unavailable. Pause also accounts for any canceled GPU reads.
  Pause();
  if (mFailed) {
    return false;
  }
  const auto fail = [this]() {
    // Match the EGL compositor's recovery policy: give the widget one chance
    // to replace the surface, then request compositor recreation/fallback.
    if (mHandlingNewSurfaceError) {
      ReportFailure();
    } else {
      mHandlingNewSurfaceError = true;
    }
    return false;
  };
  if (!mWidget->OnResumeComposition()) {
    return fail();
  }
  const auto surface = mWidget->AsAndroid()->GetEGLNativeWindow();
  if (!surface) {
    return fail();
  }
  auto* window = ANativeWindow_fromSurface(jni::GetEnvForThread(),
                                           reinterpret_cast<jobject>(surface));
  if (!window) {
    return fail();
  }
  const bool resumed = mAndroidRoot->Resume(window);
  ANativeWindow_release(window);
  if (!resumed) {
    return fail();
  }
  mHandlingNewSurfaceError = false;
  mRequestFullRender = true;
  return true;
}

void RenderCompositorAndroid::GetCompositorCapabilities(
    CompositorCapabilities* aCaps) {
  RenderCompositorLayerNativeOGL::GetCompositorCapabilities(aCaps);
  aCaps->max_update_rects = 1;
}

void RenderCompositorAndroid::BindSwapChain(NativeSurfaceId aId,
                                            const DeviceIntRect* aDirtyRects,
                                            size_t aCount) {
  BindNativeLayer(aId);
  const auto size = mCurrentlyBoundNativeLayer->GetSize();
  const gfx::IntRect bounds(gfx::IntPoint(), size);
  gfx::IntRect dirty = bounds;
  if (aCount) {
    if (aCount != 1 || !aDirtyRects) {
      ReportFailure();
      return;
    }
    const auto& rect = aDirtyRects[0];
    const int32_t left = std::clamp(int32_t(rect.min.x), 0, size.width);
    const int32_t top = std::clamp(int32_t(rect.min.y), 0, size.height);
    const int32_t right = std::clamp(int32_t(rect.max.x), 0, size.width);
    const int32_t bottom = std::clamp(int32_t(rect.max.y), 0, size.height);
    if (right < left || bottom < top) {
      ReportFailure();
      return;
    }
    dirty = gfx::IntRect(left, top, right - left, bottom - top);
  }
  auto fbo = mCurrentlyBoundNativeLayer->NextSurfaceAsFramebuffer(
      bounds, gfx::IntRegion(dirty), true);
  mGL->fBindFramebuffer(LOCAL_GL_FRAMEBUFFER,
                        fbo.valueOr(mGL->GetDefaultFramebuffer()));
  if (!fbo) {
    ReportFailure();
  }
}

void RenderCompositorAndroid::CompositorEndFrame() {
  mAndroidRoot->SetLayers(mAddedLayers);
  if (mAndroidRoot->CommitToScreen()) {
    mRequestFullRender = false;
  } else if (mAndroidRoot->HasFailed()) {
    ReportFailure();
  }
  mSurfacePoolHandle->OnEndFrame();
}

void RenderCompositorAndroid::CreateExternalSurface(NativeSurfaceId, bool) {
  ReportFailure();
}

void RenderCompositorAndroid::AttachExternalImage(NativeSurfaceId,
                                                  ExternalImageId) {
  ReportFailure();
}

bool RenderCompositorAndroid::FinishReads() {
  // This error/cancellation fallback may publish an empty read fence only
  // after a verified finish. A transient current-context failure or context
  // loss must not be reported as completed input reads.
  if (!MakeCurrent()) {
    ReportFailure();
    return false;
  }
  GLenum error;
  {
    gl::GLContext::LocalErrorScope scope(*mGL);
    mGL->fFinish();
    error = scope.GetError();
  }
  if (error || mGL->IsContextLost()) {
    ReportFailure();
    return false;
  }
  mReadsFinished = true;
  mUnfencedWork = false;
  mGPUFrames.clear();
  mCompletedId = mGPUFrameId;
  mReadFence = new layers::FenceFileHandle(UniqueFileHandle());
  return true;
}

UniqueFileHandle RenderCompositorAndroid::CreateReadFence() {
  const auto& egl = gl::GLContextEGL::Cast(mGL)->mEgl;
  const auto sync =
      egl->fCreateSyncKHR(LOCAL_EGL_SYNC_NATIVE_FENCE_ANDROID, nullptr);
  if (!sync) {
    return UniqueFileHandle();
  }

  GLenum error;
  {
    gl::GLContext::LocalErrorScope scope(*mGL);
    mGL->fFlush();
    error = scope.GetError();
  }
  UniqueFileHandle fence;
  if (!error && !mGL->IsContextLost()) {
    // Flush before exporting a fence for the submitted GL reads.
    fence = UniqueFileHandle(egl->fDupNativeFenceFDANDROID(sync));
  }
  if (!egl->fDestroySync(sync)) {
    return UniqueFileHandle();
  }
  return fence;
}

void RenderCompositorAndroid::DoSwap() {
  mGPUFrameId = mLatestRenderFrameId;
  mReadsFinished = false;
  mReadFence = nullptr;
  // Rendering has returned from WebRender. Trim this frame's returned buffers
  // and select our context before creating its completion fence.
  if (!CollectUnusedBuffersAndMakeCurrent()) {
    // Leave reads pending for completion/recovery, without publishing a fence.
    return;
  }

  auto fence = CreateReadFence();
  if (!fence) {
    FinishReads();
    return;
  }
  auto gpuFence = DuplicateFileHandle(fence);
  if (!gpuFence) {
    FinishReads();
    return;
  }
  mGPUFrames.push_back({mGPUFrameId, std::move(gpuFence)});
  mUnfencedWork = false;
  mReadFence = new layers::FenceFileHandle(std::move(fence));
}

RenderedFrameId RenderCompositorAndroid::GetLastCompletedFrameId() {
  while (!mGPUFrames.empty()) {
    auto& frame = mGPUFrames.front();
    pollfd fd = {frame.mFence.get(), POLLIN, 0};
    const int result = poll(&fd, 1, 0);
    if (result > 0 && (fd.revents & POLLIN) &&
        !(fd.revents & (POLLERR | POLLHUP | POLLNVAL))) {
      mCompletedId = frame.mId;
      mGPUFrames.pop_front();
    } else {
      if ((result < 0 && errno != EINTR) ||
          (result > 0 && (fd.revents & (POLLERR | POLLHUP | POLLNVAL)))) {
        ReportFailure();
      }
      break;
    }
  }
  return mCompletedId;
}

RenderedFrameId RenderCompositorAndroid::UpdateFrameId() {
  auto id = RenderCompositor::UpdateFrameId();
  mGPUFrameId = id;
  // Skipped frames introduce no new GPU work. Tag the existing tail fence,
  // or complete immediately only if all earlier work is already accounted for.
  // Failed cancellation must keep its resources pending until recovery/reset.
  if (!mUnfencedWork && !mFailed) {
    if (mGPUFrames.empty()) {
      mCompletedId = id;
    } else {
      mGPUFrames.back().mId = id;
    }
  }
  return id;
}

void RenderCompositorAndroid::MaybeWaitingForPendingReadFence(
    RenderTextureHost* aTexture) {
  if (aTexture && aTexture->AsRenderAndroidImageReaderImageTextureHost()) {
    mReadTextures.emplace_back(aTexture);
  }
}

RefPtr<layers::Fence> RenderCompositorAndroid::GetAndResetReadFence() {
  if (mUnfencedWork && !FinishReads()) {
    // Keep texture references; neither a prior frame's fence nor an empty one
    // proves that the current reads finished.
    return nullptr;
  }
  if (mReadFence) {
    for (auto& texture : mReadTextures) {
      auto fd = mReadFence->AsFenceFileHandle()->DuplicateFileHandle();
      if (!fd && !mReadsFinished && !FinishReads()) {
        return nullptr;
      }
      texture->SetReadFenceFd(std::move(fd));
    }
  }
  mReadTextures.clear();
  return mReadFence.forget();
}
}  // namespace mozilla::wr
