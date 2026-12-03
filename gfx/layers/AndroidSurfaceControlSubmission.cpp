/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "AndroidSurfaceControlSubmission.h"

#include <errno.h>
#include <poll.h>

#include <memory>
#include <unordered_set>
#include <utility>

#include "mozilla/Assertions.h"
#include "mozilla/Mutex.h"
#include "mozilla/layers/AndroidHardwareBuffer.h"
#include "mozilla/webrender/RenderThread.h"

namespace mozilla::layers {
namespace {

enum class SubmissionFenceState { Pending, Signaled, Error };

SubmissionFenceState PollSubmissionFence(const UniqueFileHandle& aFence) {
  if (!aFence) {
    return SubmissionFenceState::Signaled;
  }
  pollfd fd = {aFence.get(), POLLIN, 0};
  const int result = poll(&fd, 1, 0);
  if (!result || (result < 0 && errno == EINTR)) {
    return SubmissionFenceState::Pending;
  }
  if (result > 0 && (fd.revents & POLLIN) &&
      !(fd.revents & (POLLERR | POLLHUP | POLLNVAL))) {
    return SubmissionFenceState::Signaled;
  }
  return SubmissionFenceState::Error;
}

}  // namespace

struct AndroidSurfaceControlSubmission::Buffer {
  RefPtr<AndroidSurfaceControl::Surface> mControl;
  UniquePtr<DrawSurface> mSurface;
  // Retain the rendering fence even after Android takes the original. A
  // dropped frame can be released without waiting for its acquire fence.
  UniqueFileHandle mProducerFence;
  UniqueFileHandle mReadFence;
  bool mReadPending = false;
};

struct AndroidSurfaceControlSubmission::Change {
  RefPtr<AndroidSurfaceControl::Surface> mControl;
  UniquePtr<Buffer> mPrevious;
  UniqueFileHandle mReleaseFence;
};

struct AndroidSurfaceControlSubmission::Frame {
  std::vector<Change> mChanges;
  UniqueFileHandle mPresentFence;
  bool mCompleted = false;
};

// This is the only object captured by Android callbacks. It holds no buffer
// checkouts, pool handles, GLContexts, or pointer to the submission owner.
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

AndroidSurfaceControlSubmission::AndroidSurfaceControlSubmission(
    size_t aMaxInFlight)
    : mMaxInFlight(aMaxInFlight), mMailbox(new Mailbox()) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  MOZ_RELEASE_ASSERT(mMaxInFlight);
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
  // DrawSurface destruction after handoff discards, without recycling storage
  // still referenced by Android or by pending producer GPU work.
  mFrames.clear();
  mCurrent.clear();
}

void AndroidSurfaceControlSubmission::Fail() {
  mFailed = true;
  Shutdown();
}

void AndroidSurfaceControlSubmission::Poll() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (mClosed) {
    return;
  }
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
    auto& stats = *completion.mStats;
    if (!stats.mFencesValid) {
      Fail();
      return;
    }
    for (auto& change : frame.mChanges) {
      AndroidSurfaceControl::SurfaceStats* match = nullptr;
      for (auto& surfaceStats : stats.mSurfaceStats) {
        if (surfaceStats.mSurface == change.mControl->GetNativeSurface()) {
          if (match) {
            Fail();
            return;
          }
          match = &surfaceStats;
        }
      }
      if (!match) {
        // Missing stats are not evidence that the previous buffer is unused.
        Fail();
        return;
      }
      change.mReleaseFence = std::move(match->mPreviousReleaseFence);
    }
    frame.mPresentFence = std::move(stats.mPresentFence);
    frame.mCompleted = true;
  }

  for (auto it = mFrames.begin(); it != mFrames.end();) {
    auto& frame = *it->second;
    if (!frame.mCompleted) {
      ++it;
      continue;
    }
    auto state = PollSubmissionFence(frame.mPresentFence);
    if (state == SubmissionFenceState::Error) {
      Fail();
      return;
    }
    bool ready = state == SubmissionFenceState::Signaled;
    for (auto& change : frame.mChanges) {
      if (!change.mPrevious) {
        continue;
      }
      for (const auto* fence :
           {&change.mReleaseFence, &change.mPrevious->mProducerFence,
            &change.mPrevious->mReadFence}) {
        state = PollSubmissionFence(*fence);
        if (state == SubmissionFenceState::Error) {
          Fail();
          return;
        }
        ready &= state == SubmissionFenceState::Signaled;
      }
    }
    if (!ready) {
      ++it;
      continue;
    }
    for (auto& change : frame.mChanges) {
      if (change.mPrevious && !change.mPrevious->mReadPending) {
        // Producer, copy-reader and consumer fences have signaled. No
        // outstanding accesses remain, so no merged fence or CPU wait is needed
        // here.
        change.mPrevious->mSurface->ReturnToPool(UniqueFileHandle());
      }
    }
    it = mFrames.erase(it);
  }
}

bool AndroidSurfaceControlSubmission::BeginBufferRead(
    ASurfaceControl* aControl) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  auto it = mCurrent.find(aControl);
  if (mClosed || it == mCurrent.end()) {
    return false;
  }
  it->second->mReadPending = true;
  return true;
}
bool AndroidSurfaceControlSubmission::EndBufferRead(ASurfaceControl* aControl,
                                                    UniqueFileHandle&& aFence) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  auto it = mCurrent.find(aControl);
  if (mClosed || it == mCurrent.end() || !aFence) {
    return false;
  }
  // Every copy uses this buffer's fixed producer context. Its latest fence
  // covers earlier copies too, including a canceled draw, so one FD suffices.
  it->second->mReadFence = std::move(aFence);
  it->second->mReadPending = false;
  return true;
}

AndroidHardwareBuffer* AndroidSurfaceControlSubmission::CurrentBuffer(
    ASurfaceControl* aControl) const {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (mClosed) {
    return nullptr;
  }
  auto it = mCurrent.find(aControl);
  return it == mCurrent.end() ? nullptr : it->second->mSurface->Buffer();
}

size_t AndroidSurfaceControlSubmission::InFlightCount() const {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  return mFrames.size();
}

bool AndroidSurfaceControlSubmission::CanSubmit() {
  Poll();
  return !mClosed && mFrames.size() < mMaxInFlight;
}

bool AndroidSurfaceControlSubmission::HasFailed() const {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  return mFailed;
}

AndroidSurfaceControlSubmission::Result AndroidSurfaceControlSubmission::Submit(
    std::vector<Update>& aUpdates,
    const std::function<void(AndroidSurfaceControl::Transaction&)>&
        aConfigure) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  Poll();
  if (mClosed || mFailed) {
    return Result::Failed;
  }
  if (mFrames.size() >= mMaxInFlight) {
    return Result::Busy;
  }
  if (aUpdates.empty() && !aConfigure) {
    return Result::Failed;
  }
  std::unordered_set<ASurfaceControl*> controls;
  std::vector<UniquePtr<Buffer>> next;
  next.reserve(aUpdates.size());
  for (auto& update : aUpdates) {
    if (!update.mControl ||
        !controls.insert(update.mControl->GetNativeSurface()).second) {
      return Result::Failed;
    }
    UniquePtr<Buffer> buffer;
    if (update.mSurface) {
      auto fence = update.mSurface->DuplicateAcquireFence();
      if (!fence) {
        return Result::Failed;
      }
      buffer = std::make_unique<Buffer>();
      buffer->mControl = update.mControl;
      buffer->mProducerFence = std::move(fence);
    }
    next.push_back(std::move(buffer));
  }
  auto transaction = AndroidSurfaceControl::Transaction::Create();
  if (!transaction) {
    return Result::Failed;
  }
  if (aConfigure) {
    aConfigure(*transaction);
  }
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
  return Result::Submitted;
}

}  // namespace mozilla::layers
