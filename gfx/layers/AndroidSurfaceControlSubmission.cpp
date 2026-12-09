/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "AndroidSurfaceControlSubmission.h"

#include <initializer_list>
#include <memory>
#include <utility>

#include "mozilla/Assertions.h"
#include "mozilla/Mutex.h"
#include "mozilla/layers/AndroidHardwareBuffer.h"
#include "mozilla/webrender/RenderThread.h"

namespace mozilla::layers {

// A buffer currently set on a control and shown by it.
struct AndroidSurfaceControlSubmission::Buffer {
  RefPtr<AndroidSurfaceControl::Surface> mControl;
  UniquePtr<DrawSurface> mSurface;
  // Signals when the rendering into the buffer is done. A duplicate of the
  // fence that was passed to SurfaceControl.
  UniqueFileHandle mProducerFence;
};

// What one submitted transaction did to one control.
struct AndroidSurfaceControlSubmission::Change {
  RefPtr<AndroidSurfaceControl::Surface> mControl;
  // The buffer that the control showed before this transaction, if any. It can
  // be recycled once the transaction has completed and it is released.
  UniquePtr<Buffer> mPrevious;
  // From the transaction stats: signals when SurfaceControl stopped reading
  // mPrevious.
  UniqueFileHandle mReleaseFence;
};

// A submitted transaction whose previous buffers are not yet free.
struct AndroidSurfaceControlSubmission::Frame {
  std::vector<Change> mChanges;
  // True once the completion stats of the transaction were applied.
  bool mCompleted = false;
};

// Passes transaction completions from the thread that SurfaceControl calls
// back on to the render thread. It outlives the submission, so that late
// callbacks have a valid target; Close() makes them no-ops.
class AndroidSurfaceControlSubmission::Mailbox final {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(Mailbox)

  struct Completion {
    uint64_t mId;
    UniquePtr<AndroidSurfaceControl::TransactionStats> mStats;
  };

  void Push(uint64_t aId,
            UniquePtr<AndroidSurfaceControl::TransactionStats> aStats) {
    MutexAutoLock lock(mMutex);
    if (!mClosed) {
      mCompletions.push_back({aId, std::move(aStats)});
    }
  }

  std::vector<Completion> Take() {
    MutexAutoLock lock(mMutex);
    std::vector<Completion> result;
    result.swap(mCompletions);
    return result;
  }

  void Close() {
    MutexAutoLock lock(mMutex);
    mClosed = true;
    mCompletions.clear();
  }

 private:
  ~Mailbox() = default;
  Mutex mMutex{"AndroidSurfaceControlSubmission::Mailbox"};
  bool mClosed MOZ_GUARDED_BY(mMutex) = false;
  std::vector<Completion> mCompletions MOZ_GUARDED_BY(mMutex);
};

AndroidSurfaceControlSubmission::AndroidSurfaceControlSubmission()
    : mMailbox(new Mailbox()) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
}

AndroidSurfaceControlSubmission::~AndroidSurfaceControlSubmission() {
  Shutdown();
}

void AndroidSurfaceControlSubmission::Shutdown() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (mClosed) {
    return;
  }
  mClosed = true;
  mMailbox->Close();
  mFrames.clear();
  mCurrent.clear();
}

// After a failure the tracking state cannot be trusted. Everything is dropped,
// which discards the buffers instead of recycling them.
void AndroidSurfaceControlSubmission::Fail() {
  mFailed = true;
  Shutdown();
}

// Moves the release fence of each changed control from aStats into aFrame.
bool AndroidSurfaceControlSubmission::ApplyCompletion(
    Frame& aFrame, AndroidSurfaceControl::TransactionStats& aStats) {
  if (!aStats.mFencesValid) {
    return false;
  }
  for (auto& change : aFrame.mChanges) {
    bool found = false;
    for (auto& surfaceStats : aStats.mSurfaceStats) {
      if (surfaceStats.mSurface == change.mControl->GetNativeSurface()) {
        change.mReleaseFence = std::move(surfaceStats.mPreviousReleaseFence);
        found = true;
        break;
      }
    }
    if (!found && change.mPrevious) {
      // Without stats, it is unknown when the previous buffer is released.
      return false;
    }
  }
  aFrame.mCompleted = true;
  return true;
}

FenceState AndroidSurfaceControlSubmission::GetFrameState(const Frame& aFrame) {
  // A previous buffer is free when SurfaceControl stopped reading it (release
  // fence) and its rendering is done (producer fence). Report Error if any
  // fence failed, else Pending if any is still pending.
  auto result = FenceState::Signaled;
  for (const auto& change : aFrame.mChanges) {
    if (!change.mPrevious) {
      continue;
    }
    for (const UniqueFileHandle* fence :
         std::initializer_list<const UniqueFileHandle*>{
             &change.mReleaseFence, &change.mPrevious->mProducerFence}) {
      const auto state = PollFence(*fence);
      if (state == FenceState::Error) {
        return state;
      }
      if (state == FenceState::Pending) {
        result = state;
      }
    }
  }
  return result;
}

void AndroidSurfaceControlSubmission::Poll() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (mClosed) {
    return;
  }
  // Step 1: apply the completions that arrived since the last poll. Anything
  // unexpected makes the tracking unreliable, so it fails the submission.
  for (auto& completion : mMailbox->Take()) {
    auto it = mFrames.find(completion.mId);
    if (it == mFrames.end()) {
      continue;
    }
    auto& frame = *it->second;
    if (!completion.mStats || frame.mCompleted) {
      Fail();
      return;
    }
    if (!ApplyCompletion(frame, *completion.mStats)) {
      Fail();
      return;
    }
  }

  // Step 2: retire the completed frames whose previous buffers are free. The
  // fences are already known to have signaled, so the buffers return to the
  // pool without a usage fence.
  for (auto it = mFrames.begin(); it != mFrames.end();) {
    auto& frame = *it->second;
    if (!frame.mCompleted) {
      ++it;
      continue;
    }
    const auto state = GetFrameState(frame);
    if (state == FenceState::Error) {
      Fail();
      return;
    }
    if (state == FenceState::Pending) {
      ++it;
      continue;
    }
    for (auto& change : frame.mChanges) {
      if (change.mPrevious) {
        change.mPrevious->mSurface->ReturnToPool(UniqueFileHandle());
      }
    }
    it = mFrames.erase(it);
  }
}

// False while too many frames are in flight; that is temporary.
bool AndroidSurfaceControlSubmission::CanSubmit() {
  Poll();
  return !mClosed && mFrames.size() < kMaxInFlight;
}

bool AndroidSurfaceControlSubmission::HasFailed() const {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  return mFailed;
}

bool AndroidSurfaceControlSubmission::Submit(
    std::vector<Update>& aUpdates,
    const std::function<void(AndroidSurfaceControl::Transaction&)>&
        aConfigure) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  Poll();
  if (mClosed || mFailed || mFrames.size() >= kMaxInFlight ||
      (aUpdates.empty() && !aConfigure)) {
    return false;
  }
  // Phase 1: everything that can fail, before aUpdates or any state is
  // touched, so that a failed Submit() leaves aUpdates intact. Prepare the
  // new Buffer of each update; a clearing update has none.
  std::vector<UniquePtr<Buffer>> next;
  next.reserve(aUpdates.size());
  for (auto& update : aUpdates) {
    MOZ_ASSERT(update.mControl);
    UniquePtr<Buffer> buffer;
    if (update.mSurface) {
      auto fence = update.mSurface->DuplicateAcquireFence();
      if (!fence) {
        return false;
      }
      buffer = std::make_unique<Buffer>();
      buffer->mControl = update.mControl;
      buffer->mProducerFence = std::move(fence);
    }
    next.push_back(std::move(buffer));
  }
  auto transaction = AndroidSurfaceControl::Transaction::Create();
  if (!transaction) {
    return false;
  }
  if (aConfigure) {
    aConfigure(*transaction);
  }

  // Phase 2: set the buffers and record the frame. The buffer that a control
  // showed before moves into the Change, to be recycled when the frame
  // completes; the new one becomes the control's current buffer.
  auto frame = std::make_unique<Frame>();
  for (size_t i = 0; i < aUpdates.size(); ++i) {
    auto& update = aUpdates[i];
    Change change;
    change.mControl = update.mControl;
    auto* control = update.mControl->GetNativeSurface();
    auto previous = mCurrent.find(control);
    if (previous != mCurrent.end()) {
      change.mPrevious = std::move(previous->second);
      mCurrent.erase(previous);
    }
    if (next[i]) {
      next[i]->mSurface = std::move(update.mSurface);
      transaction->SetBuffer(update.mControl,
                             next[i]->mSurface->Buffer()->GetNativeBuffer(),
                             next[i]->mSurface->TakeAcquireFence());
      mCurrent.emplace(control, std::move(next[i]));
    } else {
      transaction->SetBuffer(update.mControl, nullptr, UniqueFileHandle());
    }
    frame->mChanges.push_back(std::move(change));
  }

  // Phase 3: apply. The completion callback may run on any thread; it only
  // queues the stats for Poll().
  const uint64_t id = mNextId++;
  MOZ_RELEASE_ASSERT(id);
  mFrames.emplace(id, std::move(frame));
  RefPtr<Mailbox> mailbox = mMailbox;
  transaction->SetOnCompleteCallback(
      [mailbox, id](UniquePtr<AndroidSurfaceControl::TransactionStats> aStats) {
        mailbox->Push(id, std::move(aStats));
      });
  aUpdates.clear();
  transaction->Apply();
  return true;
}

}  // namespace mozilla::layers
