/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "SurfacePoolAndroid.h"

#include <errno.h>
#include <poll.h>

#include <memory>
#include <utility>

#include "GLContext.h"
#include "GLContextEGL.h"
#include "MozFramebuffer.h"
#include "ScopedGLHelpers.h"
#include "mozilla/Assertions.h"
#include "mozilla/layers/AndroidHardwareBuffer.h"
#include "mozilla/webrender/RenderThread.h"

namespace mozilla::layers {

struct SurfacePoolAndroid::GLResources {
  explicit GLResources(gl::GLContext* aGL) : mGL(aGL) {}
  ~GLResources() {
    // MozFramebuffer borrows the texture. Delete the framebuffer first.
    mFramebuffer = nullptr;
    if (mTexture && mGL->MakeCurrent()) {
      mGL->fDeleteTextures(1, &mTexture);
    }
  }
  const RefPtr<gl::GLContext> mGL;
  GLuint mTexture = 0;
  UniquePtr<gl::MozFramebuffer> mFramebuffer;
};

struct SurfacePoolAndroid::Entry {
  Entry(AndroidHardwareBuffer* aBuffer, gl::GLContext* aGL)
      : mBuffer(aBuffer), mGL(aGL) {}
  const RefPtr<AndroidHardwareBuffer> mBuffer;
  const RefPtr<gl::GLContext> mGL;
  UniquePtr<GLResources> mResources;
  UniqueFileHandle mUsageFence;
  bool mCanRecycle = true;
};

RefPtr<SurfacePool> SurfacePool::Create(size_t aPoolSizeLimit) {
  return new SurfacePoolAndroid(aPoolSizeLimit);
}

SurfacePoolAndroid::SurfacePoolAndroid(size_t aPoolSizeLimit)
    : mPoolSizeLimit(aPoolSizeLimit) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
}

SurfacePoolAndroid::~SurfacePoolAndroid() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
}

RefPtr<SurfacePoolHandle> SurfacePoolAndroid::GetHandleForGL(
    gl::GLContext* aGL) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (!aGL || aGL->GetContextType() != gl::GLContextType::EGL ||
      aGL->IsDestroyed()) {
    return nullptr;
  }
  auto* egl = gl::GLContextEGL::Cast(aGL);
  if (!egl->mEgl->HasKHRImageBase() ||
      !egl->mEgl->mLib->IsExtensionSupported(
          gl::EGLLibExtension::ANDROID_get_native_client_buffer) ||
      !aGL->IsExtensionSupported(gl::GLContext::OES_EGL_image)) {
    return nullptr;
  }
  ++mHandleCounts[aGL];
  return new SurfacePoolHandleAndroid(this, aGL);
}

void SurfacePoolAndroid::DestroyGLResourcesForContext(gl::GLContext* aGL) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (!aGL) {
    return;
  }
  const bool canDelete =
      aGL->IsContextLost() || aGL->IsDestroyed() || aGL->MakeCurrent();
  for (auto& pair : mInUse) {
    auto& entry = *pair.second;
    if (entry.mGL == aGL) {
      entry.mCanRecycle = false;
      if (canDelete) {
        entry.mResources = nullptr;
      }
    }
  }
  if (canDelete) {
    for (auto it = mDiscarded.begin(); it != mDiscarded.end();) {
      if ((*it)->mGL == aGL) {
        it = mDiscarded.erase(it);
      } else {
        ++it;
      }
    }
  }
  for (auto* entries : {&mAvailable, &mPending}) {
    for (auto it = entries->begin(); it != entries->end();) {
      if ((*it)->mGL == aGL) {
        DiscardEntry(std::move(*it));
        it = entries->erase(it);
      } else {
        ++it;
      }
    }
  }
}

void SurfacePoolAndroid::ReleaseHandle(gl::GLContext* aGL) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  auto it = mHandleCounts.find(aGL);
  MOZ_RELEASE_ASSERT(it != mHandleCounts.end() && it->second);
  if (!--it->second) {
    DestroyGLResourcesForContext(aGL);
    mHandleCounts.erase(it);
  }
}

RefPtr<AndroidHardwareBuffer> SurfacePoolAndroid::ObtainBuffer(
    const gfx::IntSize& aSize, gl::GLContext* aGL) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (aSize.IsEmpty() || aGL->IsDestroyed()) {
    return nullptr;
  }
  UniquePtr<Entry> entry;
  for (auto it = mAvailable.begin(); it != mAvailable.end(); ++it) {
    if ((*it)->mBuffer->mSize == aSize && (*it)->mGL == aGL) {
      entry = std::move(*it);
      mAvailable.erase(it);
      break;
    }
  }
  if (!entry) {
    RefPtr<AndroidHardwareBuffer> buffer =
        AndroidHardwareBuffer::CreateForSurfaceControl(aSize);
    if (!buffer) {
      return nullptr;
    }
    entry = std::make_unique<Entry>(buffer, aGL);
  }
  RefPtr<AndroidHardwareBuffer> buffer = entry->mBuffer;
  mInUse.emplace(buffer.get(), std::move(entry));
  return buffer;
}

Maybe<GLuint> SurfacePoolAndroid::GetFramebuffer(AndroidHardwareBuffer* aBuffer,
                                                 gl::GLContext* aGL,
                                                 bool aNeedsDepthBuffer) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  auto it = mInUse.find(aBuffer);
  if (it == mInUse.end() || it->second->mGL != aGL ||
      !it->second->mCanRecycle || !aGL->MakeCurrent()) {
    return Nothing();
  }
  auto& entry = *it->second;
  if (!entry.mResources) {
    auto resources = std::make_unique<GLResources>(aGL);
    gl::ScopedEGLImageForAndroidHardwareBuffer image(
        gl::GLContextEGL::Cast(aGL), aBuffer);
    if (!image.Image()) {
      return Nothing();
    }
    GLenum error;
    {
      // Preserve errors from the caller and consume every error from our own
      // allocation/import, including a failed texture allocation.
      gl::GLContext::LocalErrorScope errorScope(*aGL);
      aGL->fGenTextures(1, &resources->mTexture);
      if (resources->mTexture) {
        gl::ScopedBindTexture bind(aGL, resources->mTexture);
        aGL->fTexParameteri(LOCAL_GL_TEXTURE_2D, LOCAL_GL_TEXTURE_MIN_FILTER,
                            LOCAL_GL_LINEAR);
        aGL->fTexParameteri(LOCAL_GL_TEXTURE_2D, LOCAL_GL_TEXTURE_MAG_FILTER,
                            LOCAL_GL_LINEAR);
        aGL->fTexParameteri(LOCAL_GL_TEXTURE_2D, LOCAL_GL_TEXTURE_WRAP_S,
                            LOCAL_GL_CLAMP_TO_EDGE);
        aGL->fTexParameteri(LOCAL_GL_TEXTURE_2D, LOCAL_GL_TEXTURE_WRAP_T,
                            LOCAL_GL_CLAMP_TO_EDGE);
        aGL->fEGLImageTargetTexture2D(LOCAL_GL_TEXTURE_2D, image.Image());
      }
      error = errorScope.GetError();
    }
    // LocalErrorScope reports context loss as NO_ERROR. Never cache resources
    // from an import that lost the context.
    if (error != LOCAL_GL_NO_ERROR || !resources->mTexture ||
        aGL->IsContextLost()) {
      return Nothing();
    }
    entry.mResources = std::move(resources);
  }
  auto& resources = *entry.mResources;
  if (!resources.mFramebuffer ||
      (aNeedsDepthBuffer && !resources.mFramebuffer->HasDepth())) {
    auto fb = gl::MozFramebuffer::CreateForBacking(
        aGL, aBuffer->mSize, 0, aNeedsDepthBuffer, aNeedsDepthBuffer,
        LOCAL_GL_TEXTURE_2D, resources.mTexture,
        gl::MozFramebuffer::ColorBackingOwnership::Borrowed);
    if (!fb || (aNeedsDepthBuffer && (!fb->HasDepth() || !fb->HasStencil()))) {
      return Nothing();
    }
    resources.mFramebuffer = std::move(fb);
  }
  return Some(resources.mFramebuffer->mFB);
}

void SurfacePoolAndroid::ReturnBuffer(AndroidHardwareBuffer* aBuffer,
                                      gl::GLContext* aGL,
                                      UniqueFileHandle&& aUsageFence) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  auto it = mInUse.find(aBuffer);
  MOZ_RELEASE_ASSERT(it != mInUse.end() && it->second->mGL == aGL);
  auto entry = std::move(it->second);
  mInUse.erase(it);
  entry->mUsageFence = std::move(aUsageFence);
  if (!entry->mCanRecycle) {
    DiscardEntry(std::move(entry));
    return;
  }
  if (entry->mUsageFence) {
    mPending.push_back(std::move(entry));
  } else {
    mAvailable.push_back(std::move(entry));
  }
}

void SurfacePoolAndroid::DiscardBuffer(AndroidHardwareBuffer* aBuffer,
                                       gl::GLContext* aGL) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  auto it = mInUse.find(aBuffer);
  MOZ_RELEASE_ASSERT(it != mInUse.end() && it->second->mGL == aGL);
  auto entry = std::move(it->second);
  mInUse.erase(it);
  DiscardEntry(std::move(entry));
}

void SurfacePoolAndroid::DiscardEntry(UniquePtr<Entry> aEntry) {
  auto* aGL = aEntry->mGL.get();
  if (aEntry->mResources && !aGL->IsContextLost() && !aGL->IsDestroyed() &&
      !aGL->MakeCurrent()) {
    // Do not drop the GL names on a transient MakeCurrent failure. Retain this
    // checkout for deletion once the context can be used again, never for
    // reuse.
    aEntry->mCanRecycle = false;
    mDiscarded.push_back(std::move(aEntry));
  }
}

void SurfacePoolAndroid::CollectPendingBuffers() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  // Context cleanup invalidates checked-out FBOs immediately, but may have to
  // keep their GL names until a transient MakeCurrent failure is resolved.
  for (auto& pair : mInUse) {
    auto& entry = *pair.second;
    auto* gl = entry.mGL.get();
    if (!entry.mCanRecycle && entry.mResources &&
        (gl->IsContextLost() || gl->IsDestroyed() || gl->MakeCurrent())) {
      entry.mResources = nullptr;
    }
  }
  for (auto it = mDiscarded.begin(); it != mDiscarded.end();) {
    auto* gl = (*it)->mGL.get();
    if (gl->IsContextLost() || gl->IsDestroyed() || gl->MakeCurrent()) {
      it = mDiscarded.erase(it);
    } else {
      ++it;
    }
  }
  for (auto it = mPending.begin(); it != mPending.end();) {
    pollfd fd = {(*it)->mUsageFence.get(), POLLIN, 0};
    const int result = poll(&fd, 1, 0);
    if (!result || (result < 0 && errno == EINTR)) {
      ++it;
      continue;
    }
    if (result > 0 && (fd.revents & POLLIN) &&
        !(fd.revents & (POLLERR | POLLHUP | POLLNVAL))) {
      (*it)->mUsageFence = nullptr;
      mAvailable.push_back(std::move(*it));
    } else {
      DiscardEntry(std::move(*it));
    }
    // Failed/invalid fences must never make a buffer eligible for reuse.
    it = mPending.erase(it);
  }
}

void SurfacePoolAndroid::EnforcePoolSizeLimit() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (mAvailable.size() > mPoolSizeLimit) {
    const size_t count = mAvailable.size() - mPoolSizeLimit;
    for (size_t i = 0; i < count; ++i) {
      DiscardEntry(std::move(mAvailable[i]));
    }
    mAvailable.erase(mAvailable.begin(), mAvailable.end() - mPoolSizeLimit);
  }
}

SurfacePoolHandleAndroid::SurfacePoolHandleAndroid(SurfacePoolAndroid* aPool,
                                                   gl::GLContext* aGL)
    : mPool(aPool), mGL(aGL) {}

SurfacePoolHandleAndroid::~SurfacePoolHandleAndroid() {
  mPool->ReleaseHandle(mGL);
}

RefPtr<SurfacePool> SurfacePoolHandleAndroid::Pool() { return mPool; }

RefPtr<AndroidHardwareBuffer> SurfacePoolHandleAndroid::ObtainBufferFromPool(
    const gfx::IntSize& aSize) {
  return mPool->ObtainBuffer(aSize, mGL);
}

Maybe<GLuint> SurfacePoolHandleAndroid::GetFramebufferForBuffer(
    AndroidHardwareBuffer* aBuffer, bool aNeedsDepthBuffer) {
  return mPool->GetFramebuffer(aBuffer, mGL, aNeedsDepthBuffer);
}

void SurfacePoolHandleAndroid::ReturnBufferToPool(
    AndroidHardwareBuffer* aBuffer, UniqueFileHandle&& aUsageFence) {
  mPool->ReturnBuffer(aBuffer, mGL, std::move(aUsageFence));
}

void SurfacePoolHandleAndroid::DiscardBuffer(AndroidHardwareBuffer* aBuffer) {
  mPool->DiscardBuffer(aBuffer, mGL);
}

void SurfacePoolHandleAndroid::CollectUnusedBuffers() {
  mPool->CollectPendingBuffers();
  mPool->EnforcePoolSizeLimit();
}

// WebRender's callbacks cannot report MakeCurrent failure. Do context-changing
// maintenance outside rendering, at the compositor's frame boundaries.
void SurfacePoolHandleAndroid::OnBeginFrame() {}
void SurfacePoolHandleAndroid::OnEndFrame() {}

}  // namespace mozilla::layers
