/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_layers_SurfacePoolAndroid_h
#define mozilla_layers_SurfacePoolAndroid_h

#include <unordered_map>
#include <vector>

#include "mozilla/Maybe.h"
#include "mozilla/UniquePtr.h"
#include "mozilla/UniquePtrExtensions.h"
#include "mozilla/gfx/Point.h"
#include "mozilla/layers/SurfacePool.h"

namespace mozilla::layers {

class AndroidHardwareBuffer;
class SurfacePoolHandleAndroid;

// Returns a native fence that signals once all GL commands submitted so far to
// aGL (which must be current) have completed. Empty on failure.
UniqueFileHandle CreateNativeFenceForGL(gl::GLContext* aGL);

// Render-thread-only pool of GPU-renderable SurfaceControl buffers. A buffer
// stays bound to one GLContext. Tracking other users of a buffer and merging
// their fences is up to the caller.
class SurfacePoolAndroid final : public SurfacePool {
 public:
  RefPtr<SurfacePoolHandle> GetHandleForGL(gl::GLContext* aGL) override;
  void DestroyGLResourcesForContext(gl::GLContext* aGL) override;

 private:
  friend class SurfacePoolHandleAndroid;
  friend RefPtr<SurfacePool> SurfacePool::Create(size_t aPoolSizeLimit);
  explicit SurfacePoolAndroid(size_t aPoolSizeLimit);
  ~SurfacePoolAndroid() override;

  struct GLResources;
  struct Entry;
  RefPtr<AndroidHardwareBuffer> ObtainBuffer(const gfx::IntSize& aSize,
                                             gl::GLContext* aGL);
  // Wraps aBuffer in a GL texture. Null on failure.
  static UniquePtr<GLResources> CreateResources(AndroidHardwareBuffer* aBuffer,
                                                gl::GLContext* aGL);
  Maybe<GLuint> GetFramebuffer(AndroidHardwareBuffer* aBuffer,
                               gl::GLContext* aGL, bool aNeedsDepthBuffer);
  void ReturnBuffer(AndroidHardwareBuffer* aBuffer, gl::GLContext* aGL,
                    UniqueFileHandle&& aUsageFence);
  void DiscardBuffer(AndroidHardwareBuffer* aBuffer, gl::GLContext* aGL);
  void DiscardEntry(UniquePtr<Entry> aEntry);
  void CollectPendingBuffers();
  void EnforcePoolSizeLimit();
  void ReleaseHandle(gl::GLContext* aGL);

  const size_t mPoolSizeLimit;
  std::unordered_map<gl::GLContext*, size_t> mHandleCounts;
  std::unordered_map<AndroidHardwareBuffer*, UniquePtr<Entry>> mInUse;
  std::vector<UniquePtr<Entry>> mPending;
  std::vector<UniquePtr<Entry>> mAvailable;
  // Discarded entries that still need a current context to delete their GL
  // resources.
  std::vector<UniquePtr<Entry>> mDiscarded;
};

class SurfacePoolHandleAndroid final : public SurfacePoolHandle {
 public:
  SurfacePoolHandleAndroid* AsSurfacePoolHandleAndroid() override {
    return this;
  }
  RefPtr<SurfacePool> Pool() override;
  gl::GLContext* gl() const { return mGL.get(); }
  RefPtr<AndroidHardwareBuffer> ObtainBufferFromPool(const gfx::IntSize& aSize);
  Maybe<GLuint> GetFramebufferForBuffer(AndroidHardwareBuffer* aBuffer,
                                        bool aNeedsDepthBuffer);

  // aUsageFence must signal once the GPU has finished writing the buffer and
  // SurfaceControl has finished reading it; invalid means neither is
  // outstanding. If a fence could not
  // be exported or merged, call DiscardBuffer() instead. The pool polls the
  // fence and never blocks.
  void ReturnBufferToPool(AndroidHardwareBuffer* aBuffer,
                          UniqueFileHandle&& aUsageFence);
  void DiscardBuffer(AndroidHardwareBuffer* aBuffer);
  // May make another entry's GL context current. Call it outside WebRender,
  // then make the compositor context current again.
  void CollectUnusedBuffers();
  void OnBeginFrame() override;
  void OnEndFrame() override;

 private:
  friend class SurfacePoolAndroid;
  SurfacePoolHandleAndroid(SurfacePoolAndroid* aPool, gl::GLContext* aGL);
  ~SurfacePoolHandleAndroid() override;
  const RefPtr<SurfacePoolAndroid> mPool;
  const RefPtr<gl::GLContext> mGL;
};

}  // namespace mozilla::layers

#endif  // mozilla_layers_SurfacePoolAndroid_h
