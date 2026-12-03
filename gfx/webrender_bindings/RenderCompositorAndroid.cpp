/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
#include "RenderCompositorAndroid.h"

#include <android/native_window_jni.h>
#include <errno.h>
#include <poll.h>

#include <memory>

#include "GLContext.h"
#include "GLContextEGL.h"
#include "mozilla/java/GeckoSurfaceTextureWrappers.h"
#include "mozilla/layers/Fence.h"
#include "mozilla/webrender/RenderAndroidImageReaderImageTextureHost.h"
#include "mozilla/webrender/RenderTextureHost.h"
#include "mozilla/webrender/RenderThread.h"
#include "mozilla/widget/AndroidCompositorWidget.h"

namespace mozilla::wr {

UniquePtr<RenderCompositor> RenderCompositorAndroid::Create(
    const RefPtr<widget::CompositorWidget>& aWidget, nsACString& aError) {
  if (!layers::AndroidSurfaceControl::SupportsLayerGeometry()) {
    return nullptr;
  }
  RefPtr<gl::GLContext> gl = RenderThread::Get()->SingletonGL(aError);
  if (!gl || gl->GetContextType() != gl::GLContextType::EGL ||
      !gl->MakeCurrent()) {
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
  // Collecting buffers may select another context.
  if (!MakeCurrent() || mGL->IsContextLost()) {
    ReportFailure();
    return false;
  }
  return true;
}

bool RenderCompositorAndroid::BeginFrame() {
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
  if (!MakeCurrent()) {
    return false;
  }
  mFrameInProgress = true;
  return true;
}

void RenderCompositorAndroid::CancelFrame() {
  if (mFrameInProgress) {
    FinishReads();
    mFrameInProgress = false;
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
  Pause();
  if (mFailed) {
    return false;
  }
  // Give the widget one chance to replace the surface before requesting
  // compositor recreation, like RenderCompositorEGL.
  const auto fail = [this]() {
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
  aCaps->max_update_rects = 0;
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
  mGPUFrames.clear();
  mCompletedId = mGPUFrameId;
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
    fence = UniqueFileHandle(egl->fDupNativeFenceFDANDROID(sync));
  }
  if (!egl->fDestroySync(sync)) {
    return UniqueFileHandle();
  }
  return fence;
}

void RenderCompositorAndroid::DoSwap() {
  mGPUFrameId = mLatestRenderFrameId;
  mReadFence = nullptr;
  mFrameInProgress = false;
  if (!CollectUnusedBuffersAndMakeCurrent()) {
    return;
  }
  auto fence = CreateReadFence();
  auto gpuFence = fence ? DuplicateFileHandle(fence) : UniqueFileHandle();
  if (!fence || !gpuFence) {
    FinishReads();
    return;
  }
  mGPUFrames.push_back({mGPUFrameId, std::move(gpuFence)});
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
      continue;
    }
    if ((result < 0 && errno != EINTR) ||
        (result > 0 && (fd.revents & (POLLERR | POLLHUP | POLLNVAL)))) {
      ReportFailure();
    }
    break;
  }
  return mCompletedId;
}

RenderedFrameId RenderCompositorAndroid::UpdateFrameId() {
  auto id = RenderCompositor::UpdateFrameId();
  mGPUFrameId = id;
  if (!mFailed) {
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
  if (mReadFence) {
    for (auto& texture : mReadTextures) {
      texture->SetReadFenceFd(
          mReadFence->AsFenceFileHandle()->DuplicateFileHandle());
    }
  }
  mReadTextures.clear();
  return mReadFence.forget();
}
}  // namespace mozilla::wr
