/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/webrender/GPUFrameFenceTracker.h"

#include "GLContext.h"
#include "mozilla/layers/AndroidSurfaceControl.h"
#include "mozilla/layers/SurfacePoolAndroid.h"
#include "mozilla/webrender/RenderAndroidImageReaderImageTextureHost.h"
#include "mozilla/webrender/RenderTextureHost.h"

namespace mozilla::wr {

// Frames complete in order, so stop at the first one that is still pending.
bool GPUFrameFenceTracker::Poll() {
  while (!mFrames.empty()) {
    auto& frame = mFrames.front();
    const auto state = layers::PollFence(frame.mFence);
    if (state == layers::FenceState::Pending) {
      break;
    }
    if (state == layers::FenceState::Error) {
      return false;
    }
    mCompletedId = frame.mId;
    mFrames.pop_front();
  }
  return true;
}

void GPUFrameFenceTracker::BeginSubmit(RenderedFrameId aId) {
  mFrameId = aId;
  mReadFence = nullptr;
}

bool GPUFrameFenceTracker::EndSubmit(gl::GLContext* aGL) {
  auto frameFence = layers::CreateNativeFenceForGL(aGL);
  auto frameFenceCopy =
      frameFence ? DuplicateFileHandle(frameFence) : UniqueFileHandle();
  if (!frameFence || !frameFenceCopy) {
    return WaitForAll(aGL);
  }
  // One copy tracks the completion of the frame. The other is the read fence
  // of the external textures used by the frame.
  mFrames.push_back({mFrameId, std::move(frameFenceCopy)});
  mReadFence = new layers::FenceFileHandle(std::move(frameFence));
  return true;
}

bool GPUFrameFenceTracker::WaitForAll(gl::GLContext* aGL) {
  GLenum error;
  {
    gl::GLContext::LocalErrorScope scope(*aGL);
    aGL->fFinish();
    error = scope.GetError();
  }
  if (error || aGL->IsContextLost()) {
    return false;
  }
  mFrames.clear();
  mCompletedId = mFrameId;
  return true;
}

void GPUFrameFenceTracker::UpdateFrameId(RenderedFrameId aId) {
  mFrameId = aId;
  // Without frames in flight there is nothing to wait for, so the new id is
  // already completed. Otherwise it is completed together with the newest
  // frame in flight.
  if (mFrames.empty()) {
    mCompletedId = aId;
  } else {
    mFrames.back().mId = aId;
  }
}

void GPUFrameFenceTracker::AddReadTexture(RenderTextureHost* aTexture) {
  if (aTexture && aTexture->AsRenderAndroidImageReaderImageTextureHost()) {
    mReadTextures.emplace_back(aTexture);
  }
}

RefPtr<layers::Fence> GPUFrameFenceTracker::GetAndResetReadFence() {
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
