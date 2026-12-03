/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "NativeLayerAndroidSurfaceHandler.h"

#include <utility>

#include "GLContext.h"
#include "GLContextEGL.h"
#include "mozilla/Assertions.h"
#include "mozilla/layers/AndroidHardwareBuffer.h"
#include "mozilla/layers/SurfacePoolAndroid.h"
#include "mozilla/webrender/RenderThread.h"

namespace mozilla::layers {

NativeLayerAndroidSurfaceHandler::Surface::Surface(
    SurfacePoolHandleAndroid* aPool, AndroidHardwareBuffer* aBuffer,
    const gfx::IntRect& aDisplayRect, UniqueFileHandle&& aAcquireFence)
    : mPool(aPool),
      mBuffer(aBuffer),
      mDisplayRect(aDisplayRect),
      mAcquireFence(std::move(aAcquireFence)) {}

NativeLayerAndroidSurfaceHandler::Surface::~Surface() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (!mBuffer) {
    return;
  }
  if (mWasHandedOff) {
    mPool->DiscardBuffer(mBuffer);
  } else {
    mPool->ReturnBufferToPool(mBuffer, std::move(mAcquireFence));
  }
}

UniqueFileHandle NativeLayerAndroidSurfaceHandler::Surface::TakeAcquireFence() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  MOZ_RELEASE_ASSERT(mWasHandedOff && mBuffer && mAcquireFence);
  return std::move(mAcquireFence);
}

UniqueFileHandle
NativeLayerAndroidSurfaceHandler::Surface::DuplicateAcquireFence() const {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  MOZ_RELEASE_ASSERT(mBuffer && mAcquireFence);
  return DuplicateFileHandle(mAcquireFence);
}

void NativeLayerAndroidSurfaceHandler::Surface::ReturnToPool(
    UniqueFileHandle&& aUsageFence) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  MOZ_RELEASE_ASSERT(mWasHandedOff && mBuffer && !mAcquireFence);
  mPool->ReturnBufferToPool(mBuffer, std::move(aUsageFence));
  mBuffer = nullptr;
}

NativeLayerAndroidSurfaceHandler::NativeLayerAndroidSurfaceHandler(
    const gfx::IntSize& aSize, SurfacePoolHandleAndroid* aPool)
    : mSize(aSize), mPool(aPool) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  MOZ_RELEASE_ASSERT(mPool && !mSize.IsEmpty());
}

NativeLayerAndroidSurfaceHandler::~NativeLayerAndroidSurfaceHandler() {
  DiscardInProgressSurface();
}

Maybe<GLuint> NativeLayerAndroidSurfaceHandler::NextSurfaceAsFramebuffer(
    const gfx::IntRect& aDisplayRect, bool aNeedsDepth) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (mInProgressBuffer) {
    return Nothing();
  }
  const gfx::IntRect bounds(gfx::IntPoint(), mSize);
  if (aDisplayRect.IsEmpty() || !bounds.Contains(aDisplayRect)) {
    return Nothing();
  }
  auto* gl = mPool->gl();
  const auto& egl = gl::GLContextEGL::Cast(gl)->mEgl;
  if (gl->IsContextLost() ||
      !egl->IsExtensionSupported(gl::EGLExtension::KHR_fence_sync) ||
      !egl->IsExtensionSupported(gl::EGLExtension::ANDROID_native_fence_sync)) {
    return Nothing();
  }
  RefPtr<AndroidHardwareBuffer> buffer = mPool->ObtainBufferFromPool(mSize);
  if (!buffer) {
    return Nothing();
  }
  const auto fb = mPool->GetFramebufferForBuffer(buffer, aNeedsDepth);
  if (!fb) {
    mPool->DiscardBuffer(buffer);
    return Nothing();
  }
  mInProgressBuffer = std::move(buffer);
  mInProgressDisplayRect = aDisplayRect;
  return fb;
}

bool NativeLayerAndroidSurfaceHandler::NotifySurfaceReady() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  MOZ_RELEASE_ASSERT(mInProgressBuffer);
  auto* gl = mPool->gl();
  if (!mPool->GetFramebufferForBuffer(mInProgressBuffer, false)) {
    DiscardInProgressSurface();
    return false;
  }
  const auto& egl = gl::GLContextEGL::Cast(gl)->mEgl;
  const auto sync =
      egl->fCreateSyncKHR(LOCAL_EGL_SYNC_NATIVE_FENCE_ANDROID, nullptr);
  if (!sync) {
    DiscardInProgressSurface();
    return false;
  }

  GLenum error;
  {
    gl::GLContext::LocalErrorScope errorScope(*gl);
    gl->fFlush();
    error = errorScope.GetError();
  }
  UniqueFileHandle acquireFence;
  if (error == LOCAL_GL_NO_ERROR && !gl->IsContextLost()) {
    acquireFence = UniqueFileHandle(egl->fDupNativeFenceFDANDROID(sync));
  }
  const bool destroyed = egl->fDestroySync(sync);
  if (!acquireFence || !destroyed) {
    DiscardInProgressSurface();
    return false;
  }

  UniquePtr<Surface> front(new Surface(mPool, mInProgressBuffer,
                                       mInProgressDisplayRect,
                                       std::move(acquireFence)));
  mInProgressBuffer = nullptr;
  mInProgressDisplayRect = gfx::IntRect();
  mFrontSurface = std::move(front);
  return true;
}

void NativeLayerAndroidSurfaceHandler::DiscardInProgressSurface() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (mInProgressBuffer) {
    mPool->DiscardBuffer(mInProgressBuffer);
    mInProgressBuffer = nullptr;
  }
  mInProgressDisplayRect = gfx::IntRect();
}

UniquePtr<NativeLayerAndroidSurfaceHandler::Surface>
NativeLayerAndroidSurfaceHandler::TakeFrontSurface() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (mFrontSurface) {
    mFrontSurface->mWasHandedOff = true;
  }
  return std::move(mFrontSurface);
}

}  // namespace mozilla::layers
