/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_wr_GPUFrameFenceTracker_h
#define mozilla_wr_GPUFrameFenceTracker_h

#include <deque>
#include <list>

#include "mozilla/RefPtr.h"
#include "mozilla/UniquePtrExtensions.h"
#include "mozilla/layers/Fence.h"
#include "mozilla/webrender/WebRenderTypes.h"

namespace mozilla {

namespace gl {
class GLContext;
}

namespace wr {

class RenderTextureHost;

// Tracks the completion of the frames that the GPU renders, with a native
// fence for each. All methods must be called on the RenderThread.
class GPUFrameFenceTracker final {
 public:
  // Number of frames whose fence has not signaled yet.
  size_t PendingCount() const { return mFrames.size(); }
  RenderedFrameId CompletedId() const { return mCompletedId; }

  // Retires the frames that the GPU has finished. Returns false if a fence
  // failed.
  bool Poll();

  // Called once the GL commands of frame aId have been issued. BeginSubmit()
  // starts the frame; EndSubmit() creates the fence that signals when the GPU
  // has executed them. EndSubmit() needs aGL to be current and returns false on
  // a GL error. It waits for the GPU if no fence can be created.
  void BeginSubmit(RenderedFrameId aId);
  bool EndSubmit(gl::GLContext* aGL);

  // Waits for all submitted GL work and marks every frame as completed. aGL
  // must be current. Returns false on a GL error.
  bool WaitForAll(gl::GLContext* aGL);

  // aId replaces the id of the frame that is rendered or the newest one in
  // flight.
  void UpdateFrameId(RenderedFrameId aId);

  // Image reader images may only be reused once the GPU has finished reading
  // them. GetAndResetReadFence() gives the fence of the last submitted frame
  // to the textures added since the last call.
  void AddReadTexture(RenderTextureHost* aTexture);
  RefPtr<layers::Fence> GetAndResetReadFence();

 private:
  // A frame rendered by the GPU, completed once mFence signals.
  struct GPUFrame {
    RenderedFrameId mId;
    UniqueFileHandle mFence;
  };

  std::deque<GPUFrame> mFrames;
  // Signals when the last frame's GL reads of external textures are done.
  RefPtr<layers::Fence> mReadFence;
  std::list<RefPtr<RenderTextureHost>> mReadTextures;
  // Id of the latest frame that was or is being rendered.
  RenderedFrameId mFrameId{2};
  // Id of the latest frame known to be completed by the GPU.
  RenderedFrameId mCompletedId{1};
};

}  // namespace wr
}  // namespace mozilla

#endif  // mozilla_wr_GPUFrameFenceTracker_h
