/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "RenderCompositorAndroid.h"

#include <android/native_window_jni.h>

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
  // Returning nullptr lets RenderCompositor::Create() fall back to another
  // compositor. This one needs an EGL context, native fence syncs to track the
  // GPU work of each frame, and a surface pool for that context.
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
      mAndroidRoot(aRoot) {
  // The initial WebRender clear color on Android, used until it is set.
  mAndroidRoot->SetClearColor(gfx::DeviceColor(1.0f, 1.0f, 1.0f, 1.0f));
}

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
  // Layers are rendered into AHardwareBuffers, so no window surface is bound.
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
  // Retire the frames that the GPU has finished; this can also fail.
  GetLastCompletedFrameId();
  if (mFailed) {
    return false;
  }
  // Too many frames in flight is not an error: ask the RenderThread to retry
  // later. An error of the root is reported instead.
  if (!mAndroidRoot->CanDraw() || mGPUFrames.size() >= kMaxPendingGPUFrames) {
    if (mAndroidRoot->HasFailed()) {
      ReportFailure();
    } else {
      mRetry = true;
    }
    return false;
  }
  if (!CollectUnusedBuffersAndMakeCurrent() ||
      !RenderCompositorLayerNativeOGL::BeginFrame()) {
    return false;
  }
  // Destroying surface textures may select another GL context.
  java::GeckoSurfaceTexture::DestroyUnused((int64_t)gl());
  if (!MakeCurrent()) {
    return false;
  }
  mFrameInProgress = true;
  return true;
}

void RenderCompositorAndroid::CancelFrame() {
  // Wait for the GL commands already issued for this frame, so that the
  // buffers and textures that they use can be released.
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
  // compositor recreation, like RenderCompositorEGL. The first failure only
  // sets mHandlingNewSurfaceError; a failure while it is set is reported.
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
  // Get the ANativeWindow of the widget's current Surface. The root keeps its
  // own reference, so ours is released right after Resume().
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

void RenderCompositorAndroid::GetWindowProperties(
    WindowProperties* aProperties) {
  RenderCompositorLayerNativeOGL::GetWindowProperties(aProperties);
  // WebRender does not create external layers (or the rounded clips that only
  // apply to them) when the window is in screenshot mode. It draws external
  // surfaces into the content layer instead.
  aProperties->enable_screenshot = true;
}

void RenderCompositorAndroid::SetClearColor(wr::ColorF aColor) {
  mAndroidRoot->SetClearColor(
      gfx::DeviceColor(aColor.r, aColor.g, aColor.b, aColor.a));
}

void RenderCompositorAndroid::CompositorEndFrame() {
  // Present the layers of this frame. CommitToScreen() can also decline
  // without failing, in which case the next frame is again a full render.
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

// Blocks until the GPU has finished all submitted GL work. Used when a fence
// cannot be created or when a frame is cancelled.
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

void RenderCompositorAndroid::DoSwap() {
  mGPUFrameId = mLatestRenderFrameId;
  mReadFence = nullptr;
  mFrameInProgress = false;
  if (!CollectUnusedBuffersAndMakeCurrent()) {
    return;
  }
  // The native fence signals when the GPU has executed this frame. One copy is
  // the write fence that tracks the frame's rendering (see
  // GetLastCompletedFrameId()), the other becomes mReadFence, which tells
  // external textures that the GPU is done reading them. Without a fence, wait
  // for the GPU instead.
  auto nativeFence = layers::CreateNativeFenceForGL(mGL);
  auto writeFence =
      nativeFence ? DuplicateFileHandle(nativeFence) : UniqueFileHandle();
  if (!nativeFence || !writeFence) {
    FinishReads();
    return;
  }
  mGPUFrames.push_back({mGPUFrameId, std::move(writeFence)});
  mReadFence = new layers::FenceFileHandle(std::move(nativeFence));
}

// Frames complete in order, so stop at the first one that is still pending.
RenderedFrameId RenderCompositorAndroid::GetLastCompletedFrameId() {
  while (!mGPUFrames.empty()) {
    auto& frame = mGPUFrames.front();
    const auto state = layers::PollFence(frame.mWriteFence);
    if (state == layers::FenceState::Pending) {
      break;
    }
    if (state == layers::FenceState::Error) {
      ReportFailure();
      break;
    }
    mCompletedId = frame.mId;
    mGPUFrames.pop_front();
  }
  return mCompletedId;
}

RenderedFrameId RenderCompositorAndroid::UpdateFrameId() {
  auto id = RenderCompositor::UpdateFrameId();
  mGPUFrameId = id;
  if (!mFailed) {
    // Without frames in flight there is nothing to wait for, so the new id is
    // already completed. Otherwise it is completed together with the newest
    // frame in flight.
    if (mGPUFrames.empty()) {
      mCompletedId = id;
    } else {
      mGPUFrames.back().mId = id;
    }
  }
  return id;
}

// Image reader images may only be reused once the GPU has finished reading
// them. Remember the textures used by this frame; GetAndResetReadFence() hands
// them the fence of the frame.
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
