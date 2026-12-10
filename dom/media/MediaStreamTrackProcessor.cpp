/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "MediaStreamTrackProcessor.h"

#include <algorithm>
#include <utility>

#include "ImageContainer.h"
#include "MediaStreamTrack.h"
#include "MediaTrackGraph.h"
#include "MediaTrackListener.h"
#include "PrincipalHandle.h"
#include "VideoSegment.h"
#include "mozilla/ErrorResult.h"
#include "mozilla/EventTargetCapability.h"
#include "mozilla/Maybe.h"
#include "mozilla/Mutex.h"
#include "mozilla/dom/MediaStreamTrackProcessorBinding.h"
#include "mozilla/dom/Promise.h"
#include "mozilla/dom/ReadableStream.h"
#include "mozilla/dom/ReadableStreamDefaultReader.h"
#include "mozilla/dom/ReadableStreamGenericReader.h"
#include "mozilla/dom/ScriptSettings.h"
#include "mozilla/dom/ToJSValue.h"
#include "mozilla/dom/UnderlyingSourceCallbackHelpers.h"
#include "mozilla/dom/VideoFrame.h"
#include "mozilla/dom/WebCodecsUtils.h"
#include "mozilla/dom/WorkerCommon.h"
#include "mozilla/dom/WorkerRef.h"
#include "nsIGlobalObject.h"
#include "nsIPrincipal.h"
#include "nsITimer.h"
#include "nsThreadUtils.h"

namespace mozilla::dom {

// The largest [[maxBufferSize]] honored, whatever the application asks for.
static constexpr uint16_t kMaxBufferSizeLimit = 4;

// Underlying source for the processor's readable. Forwards to the processor.
class MediaStreamTrackProcessorSource final
    : public UnderlyingSourceAlgorithmsWrapper {
 public:
  explicit MediaStreamTrackProcessorSource(
      MediaStreamTrackProcessor* aProcessor)
      : mProcessor(aProcessor) {}

  NS_DECL_ISUPPORTS_INHERITED
  NS_DECL_CYCLE_COLLECTION_CLASS_INHERITED(MediaStreamTrackProcessorSource,
                                           UnderlyingSourceAlgorithmsWrapper)

  // https://w3c.github.io/mediacapture-transform/#processorpull
  MOZ_CAN_RUN_SCRIPT already_AddRefed<Promise> PullCallbackImpl(
      JSContext* aCx, ReadableStreamControllerBase& aController,
      ErrorResult& aRv) override {
    // Step 1. Increment [[numPendingReads]]. Nothing to do: the readable's own
    // read requests are that count, see MaybeReadFrame.

    // Step 2. Queue a task to run maybeReadFrame, as pull is called from within
    // the stream's own machinery, which maybeReadFrame must not re-enter.
    MOZ_ALWAYS_SUCCEEDS(NS_DispatchToCurrentThread(NS_NewRunnableFunction(
        __func__,
        [processor = mProcessor]() MOZ_CAN_RUN_SCRIPT_BOUNDARY_LAMBDA {
          processor->MaybeReadFrame();
        })));

    // Step 3. Return a promise resolved with undefined. Returning null means
    // "already resolved" to UnderlyingSourceAlgorithmsWrapper.
    return nullptr;
  }

  // https://w3c.github.io/mediacapture-transform/#processorcancel
  MOZ_CAN_RUN_SCRIPT already_AddRefed<Promise> CancelCallbackImpl(
      JSContext* aCx, const Optional<JS::Handle<JS::Value>>& aReason,
      ErrorResult& aRv) override {
    const RefPtr<MediaStreamTrackProcessor> processor = mProcessor;
    processor->Close(aCx);
    return nullptr;
  }

 private:
  ~MediaStreamTrackProcessorSource() = default;

  RefPtr<MediaStreamTrackProcessor> mProcessor;
};

NS_IMPL_CYCLE_COLLECTION_INHERITED(MediaStreamTrackProcessorSource,
                                   UnderlyingSourceAlgorithmsWrapper,
                                   mProcessor)
NS_IMPL_ADDREF_INHERITED(MediaStreamTrackProcessorSource,
                         UnderlyingSourceAlgorithmsWrapper)
NS_IMPL_RELEASE_INHERITED(MediaStreamTrackProcessorSource,
                          UnderlyingSourceAlgorithmsWrapper)
NS_INTERFACE_MAP_BEGIN_CYCLE_COLLECTION(MediaStreamTrackProcessorSource)
NS_INTERFACE_MAP_END_INHERITING(UnderlyingSourceAlgorithmsWrapper)

// Closes the processor when [[track]] ends, however that comes about, including
// before the track has a graph track.
class MediaStreamTrackProcessorConsumer final
    : public MediaStreamTrackConsumer {
 public:
  explicit MediaStreamTrackProcessorConsumer(
      MediaStreamTrackProcessor* aProcessor)
      : mProcessor(aProcessor) {}

  void NotifyEnded(MediaStreamTrack* aTrack) override {
    // Called from MediaStreamTrack::Stop() among others, which must not run
    // script.
    mProcessor->DispatchClose();
  }

 private:
  // The processor owns this and removes it in DisconnectFromTrack().
  MediaStreamTrackProcessor* const mProcessor;
};

// Feeds frames from [[track]] to the processor as a direct listener, which is
// where video data arrives. Owns [[queue]], since the track fills it off the
// worker thread, where a VideoFrame cannot be built. TakeFrame builds one when
// a read takes the frame.
//
// A frame arrives, for handleNewFrame, at its presentation time. A captured
// media element sends frames ahead of theirs, which are held until then, as
// the compositor holds them for a VideoOutput, so that script sees neither a
// frame before the element shows it nor one withdrawn before it was due.
class MediaStreamTrackProcessorListener final
    : public DirectMediaTrackListener {
  // A frame in [[queue]], or waiting for its presentation time: what the
  // worker needs to build a VideoFrame.
  struct QueuedFrame {
    RefPtr<layers::Image> mImage;
    gfx::IntSize mIntrinsicSize;
    TimeStamp mTimeStamp;
    Maybe<uint64_t> mDuration;
    bool mForceBlack;
    PrincipalHandle mPrincipalHandle;
  };

 public:
  MediaStreamTrackProcessorListener(MediaStreamTrackProcessor* aProcessor,
                                    uint16_t aMaxBufferSize,
                                    nsISerialEventTarget* aTimerQueue)
      : mWorkerThread(GetCurrentSerialEventTarget()),
        mProcessor(aProcessor),
        mTimerQueue(aTimerQueue),
        mMaxBufferSize(aMaxBufferSize),
        mMutex("MediaStreamTrackProcessorListener::mMutex") {
    MOZ_ASSERT(aProcessor);
  }

  void NotifyRealtimeTrackData(MediaTrackGraph* aGraph, TrackTime,
                               const MediaSegment& aMedia) override {
    if (aMedia.GetType() != MediaSegment::VIDEO) {
      return;
    }
    const VideoSegment& video = static_cast<const VideoSegment&>(aMedia);
    for (VideoSegment::ConstChunkIterator it(video); !it.IsEnded(); it.Next()) {
      QueueFrame(aGraph->GraphRate(), *it);
    }
  }

  // A video track's graph track is a SourceMediaTrack, or a ForwardedInputTrack
  // that forwards the listener to one.
  void NotifyDirectListenerInstalled(InstallationResult aResult) override {
    MOZ_ASSERT(aResult == InstallationResult::SUCCESS,
               "Without a direct listener no frame ever arrives");
  }

  // Worker thread. Empties [[queue]] and stops QueueFrame, which the track can
  // still call until the graph processes the listener removal.
  void Disconnect() {
    mWorkerThread.AssertOnCurrentThread();
    mProcessor = nullptr;
    // Queued behind any RunTimer that might still arm mTimer. This fails only
    // at shutdown, which cancels the timer anyway.
    (void)mTimerQueue.Dispatch(NS_NewRunnableFunction(
        "MediaStreamTrackProcessorListener::Disconnect", [self = RefPtr(this)] {
          self->mTimerQueue.AssertOnCurrentThread();
          if (self->mTimer) {
            self->mTimer->Cancel();
            self->mTimer = nullptr;
          }
        }));
    // Released outside mMutex, which QueueFrame takes under
    // SourceMediaTrack::mMutex.
    nsTArray<QueuedFrame> queue;
    nsTArray<QueuedFrame> pending;
    {
      MutexAutoLock lock(mMutex);
      mDisconnected = true;
      queue = std::move(mQueue);
      pending = std::move(mPending);
    }
  }

  // Worker thread. Dequeues the oldest frame in [[queue]] and builds it,
  // discarding any that cannot be built. Null if [[queue]] runs out. Adds the
  // frames counted since the last call, so that the counts include the frame
  // returned. aForceBlack blacks the frame whatever its chunk says, for a track
  // that is disabled now.
  already_AddRefed<VideoFrame> TakeFrame(bool aForceBlack,
                                         uint64_t* aDiscardedFrames,
                                         uint64_t* aTotalFrames) {
    mWorkerThread.AssertOnCurrentThread();
    MOZ_ASSERT(mProcessor);
    while (true) {
      Maybe<QueuedFrame> frame;
      TimeStamp epoch;
      {
        // Released outside mMutex.
        nsTArray<QueuedFrame> dropped;
        MutexAutoLock lock(mMutex);
        // Frames that came due before this read was answered arrived before
        // it, whether or not the timer has moved them yet.
        QueueDueFrames(TimeStamp::Now(), &dropped);
        *aDiscardedFrames += std::exchange(mNewDiscardedFrames, 0);
        *aTotalFrames += std::exchange(mNewTotalFrames, 0);
        if (mQueue.IsEmpty()) {
          return nullptr;
        }
        frame = Some(std::move(mQueue[0]));
        mQueue.RemoveElementAt(0);
        epoch = mEpoch;
      }
      if (RefPtr<VideoFrame> videoFrame =
              BuildFrame(*frame, epoch, aForceBlack)) {
        return videoFrame.forget();
      }
    }
  }

  // Worker thread. Adds the frames counted since the last call.
  void TakeCounts(uint64_t* aDiscardedFrames, uint64_t* aTotalFrames) {
    mWorkerThread.AssertOnCurrentThread();
    MutexAutoLock lock(mMutex);
    *aDiscardedFrames += std::exchange(mNewDiscardedFrames, 0);
    *aTotalFrames += std::exchange(mNewTotalFrames, 0);
  }

 private:
  ~MediaStreamTrackProcessorListener() = default;

  // Called under SourceMediaTrack::mMutex on whichever thread appended to the
  // track, so this must not block or re-enter the graph. Frames already due
  // reach [[queue]] here rather than on the worker, so that a worker that is
  // not running tasks cannot make them pile up past [[maxBufferSize]].
  void QueueFrame(TrackRate aRate, const VideoChunk& aChunk) {
    const TimeStamp now = TimeStamp::Now();
    // "No video" for the chunk's duration is not a frame, and neither is the
    // bookkeeping for a late start of the track, which has no timestamp, as in
    // SourceMediaTrack::AddDirectListenerImpl.
    Maybe<QueuedFrame> frame;
    const gfx::IntSize size = aChunk.mFrame.GetIntrinsicSize();
    if (!aChunk.IsNull() && !aChunk.mTimeStamp.IsNull() && size.width > 0 &&
        size.height > 0) {
      frame.emplace(QueuedFrame{
          RefPtr<layers::Image>(aChunk.mFrame.GetImage()), size,
          aChunk.mTimeStamp,
          aChunk.mDuration > 0
              ? Some(static_cast<uint64_t>(
                    media::TimeUnit(aChunk.mDuration, aRate).ToMicroseconds()))
              : Nothing(),
          aChunk.mFrame.GetForceBlack(), aChunk.GetPrincipalHandle()});
    }

    // Released outside mMutex.
    nsTArray<QueuedFrame> dropped;
    bool dispatchRead = false;
    bool armTimer = false;
    {
      MutexAutoLock lock(mMutex);
      if (mDisconnected) {
        return;
      }
      // The pending frames that are due go first, as they are older.
      bool queued = QueueDueFrames(now, &dropped);
      // A timestamp moving backwards withdraws the frames sent ahead of it, as
      // DecodedStream::ResetVideo does on pause and seek, and VideoOutput drops
      // them too. Those that were due by now were not withdrawn. The others
      // never arrived, so they are not counted. The marker is a null chunk, so
      // this does not depend on the chunk being a frame.
      if (!aChunk.mTimeStamp.IsNull()) {
        if (!mLastTimeStamp.IsNull() && aChunk.mTimeStamp < mLastTimeStamp) {
          dropped.AppendElements(std::move(mPending));
        }
        mLastTimeStamp = aChunk.mTimeStamp;
      }
      if (frame) {
        if (frame->mTimeStamp <= now) {
          MOZ_ASSERT(mPending.IsEmpty(),
                     "The pending frames are older, so they were due too");
          HandleNewFrame(std::move(*frame), &dropped);
          queued = true;
        } else {
          mPending.AppendElement(std::move(*frame));
          // mTimer is armed for the oldest pending frame, so only a new oldest
          // one needs it rearmed.
          armTimer = mPending.Length() == 1;
        }
      }
      if (queued && !mReadScheduled) {
        mReadScheduled = true;
        dispatchRead = true;
      }
    }

    if (dispatchRead) {
      DispatchMaybeReadFrame();
    }
    if (armTimer) {
      // This fails only at shutdown, leaving the frame pending until a read
      // takes it in.
      (void)mTimerQueue.Dispatch(NS_NewRunnableFunction(
          __func__, [self = RefPtr(this)] { self->RunTimer(); }));
    }
  }

  // Step 4 of handleNewFrame, for frames that reached [[queue]] off the worker.
  void DispatchMaybeReadFrame() {
    // This fails if the worker has gone away, leaving nothing to read the
    // frames.
    (void)mWorkerThread.Dispatch(
        NS_NewRunnableFunction(__func__,
                               [self = RefPtr(this)]()
                                   MOZ_CAN_RUN_SCRIPT_BOUNDARY_LAMBDA {
                                     self->RunMaybeReadFrame();
                                   }),
        NS_DISPATCH_FALLIBLE);
  }

  // https://w3c.github.io/mediacapture-transform/#handlenewframe, steps 1-3.
  // Step 4, queueing maybeReadFrame, is left to the caller. A frame discarded
  // goes to aDropped, for the caller to release outside mMutex.
  void HandleNewFrame(QueuedFrame&& aFrame, nsTArray<QueuedFrame>* aDropped)
      MOZ_REQUIRES(mMutex) {
    // Step 1. Discard the oldest frame if [[queue]] is full, so that the
    // frames kept are always the most recent ones.
    if (mQueue.Length() >= mMaxBufferSize) {
      aDropped->AppendElement(std::move(mQueue[0]));
      mQueue.RemoveElementAt(0);
      ++mNewDiscardedFrames;
    }
    // Step 2. Increment [[numTotalFrames]].
    ++mNewTotalFrames;
    // Taken from the first frame to arrive rather than the first to be
    // built, so that presentation time does not depend on which frames a
    // reader happens to take.
    if (mEpoch.IsNull()) {
      mEpoch = aFrame.mTimeStamp;
    }
    // Step 3. Enqueue the frame in [[queue]].
    mQueue.AppendElement(std::move(aFrame));
  }

  // HandleNewFrame for each pending frame whose presentation time is no later
  // than aNow, oldest first. Returns whether any frame reached [[queue]].
  bool QueueDueFrames(const TimeStamp& aNow, nsTArray<QueuedFrame>* aDropped)
      MOZ_REQUIRES(mMutex) {
    // Frames arrive in presentation order, as a timestamp moving backwards
    // clears mPending, so the due ones are at its front.
    size_t due = 0;
    while (due < mPending.Length() && mPending[due].mTimeStamp <= aNow) {
      HandleNewFrame(std::move(mPending[due]), aDropped);
      ++due;
    }
    mPending.RemoveElementsAt(0, due);
    return due > 0;
  }

  // mTimerQueue, from a task QueueFrame dispatched or from mTimer. Moves the
  // frames that have come due into [[queue]] whatever the worker is doing, so
  // that a worker that is not running tasks cannot make them pile up past
  // [[maxBufferSize]], then arms mTimer for the oldest frame still pending.
  void RunTimer() {
    mTimerQueue.AssertOnCurrentThread();
    TimeStamp nextDue;
    bool dispatchRead = false;
    {
      // Released outside mMutex.
      nsTArray<QueuedFrame> dropped;
      MutexAutoLock lock(mMutex);
      if (mDisconnected) {
        return;
      }
      if (QueueDueFrames(TimeStamp::Now(), &dropped) && !mReadScheduled) {
        mReadScheduled = true;
        dispatchRead = true;
      }
      if (!mPending.IsEmpty()) {
        nextDue = mPending[0].mTimeStamp;
      }
    }
    if (dispatchRead) {
      DispatchMaybeReadFrame();
    }
    if (nextDue.IsNull() || nextDue == mTimerDue) {
      return;
    }
    if (mTimer) {
      mTimer->Cancel();
    }
    // A timer that cannot be created leaves the frame pending until the next
    // one arrives or a read takes it in.
    mTimer = NS_NewTimerWithCallback(
                 [self = RefPtr(this)](nsITimer*) {
                   self->mTimerQueue.AssertOnCurrentThread();
                   self->mTimerDue = TimeStamp();
                   self->RunTimer();
                 },
                 std::max(nextDue - TimeStamp::Now(), TimeDuration()),
                 nsITimer::TYPE_ONE_SHOT,
                 "MediaStreamTrackProcessorListener::mTimer"_ns,
                 mTimerQueue.GetEventTarget())
                 .unwrapOr(nullptr);
    mTimerDue = mTimer ? nextDue : TimeStamp();
  }

  // Worker thread, from a task QueueFrame or RunTimer dispatched.
  MOZ_CAN_RUN_SCRIPT void RunMaybeReadFrame() {
    mWorkerThread.AssertOnCurrentThread();
    {
      MutexAutoLock lock(mMutex);
      // Cleared before any work is done, so that a frame queued from here on
      // dispatches its own task rather than counting on this one to see it.
      mReadScheduled = false;
    }
    if (!mProcessor) {
      return;
    }
    const RefPtr<MediaStreamTrackProcessor> processor = mProcessor;
    processor->MaybeReadFrame();
  }

  // Worker thread. Null if the frame cannot be built, having counted it as
  // discarded.
  already_AddRefed<VideoFrame> BuildFrame(const QueuedFrame& aFrame,
                                          const TimeStamp& aEpoch,
                                          bool aForceBlack)
      MOZ_REQUIRES(mWorkerThread) {
    // The worker's principal, not that of the context the track was captured
    // in, as the track may have been transferred. A missing principal on
    // either side denies access.
    nsIPrincipal* workerPrincipal =
        mProcessor->GetParentObject()->PrincipalOrNull();
    nsIPrincipal* framePrincipal =
        GetPrincipalFromHandle(aFrame.mPrincipalHandle);
    const bool principalAllowed = workerPrincipal && framePrincipal &&
                                  workerPrincipal->Subsumes(framePrincipal);

    // A disabled track is delivered as chunks flagged force-black that still
    // carry the source image, as MirrorAndDisableSegment leaves it in place.
    // Honoring the flag is the consumer's job, as in CaptureTask. A frame
    // held from before the track was disabled is blacked too, as VideoOutput
    // does for the frames it holds. Data the worker may not access is blacked
    // the same way, as nothing in a worker can render a frame without exposing
    // it to script.
    RefPtr<layers::Image> image = aFrame.mImage;
    if (aFrame.mForceBlack || aForceBlack || !principalAllowed) {
      if (!mBlackImage || mBlackImage->GetSize() != aFrame.mIntrinsicSize) {
        mBlackImage =
            mozilla::VideoFrame::CloneAsBlackImage(aFrame.mIntrinsicSize);
      }
      if (!mBlackImage) {
        // Never hand out an image that should have been blacked. Dropping it
        // counts as discarded, as any other drop does.
        MutexAutoLock lock(mMutex);
        ++mNewDiscardedFrames;
        return nullptr;
      }
      image = mBlackImage;
    }

    // A MediaStream is not seekable, so presentation time follows wall clock
    // from the first frame. The chunk's mMediaTime restarts on loop or a new
    // src.
    //
    // TODO(Bug 1991618): Keep the timestamp a frame was written to a
    // VideoTrackGenerator with.
    const int64_t timestamp =
        static_cast<int64_t>((aFrame.mTimeStamp - aEpoch).ToMicroseconds());

    // TODO(Bug 2048686): The color space is left unknown. Guessing it needs
    // VideoDecoder.cpp's GuessColorSpace, which is static there.
    //
    // TODO(Bug 1995151): The chunk's mRotation is dropped, as Gecko's
    // VideoFrame has no rotation, so a rotated source reaches script sideways.
    auto frame = VideoFrame::CreateFromImage(
        mProcessor->GetParentObject(), image, GuessVideoPixelFormat(image),
        image->GetPictureRect(), aFrame.mIntrinsicSize, aFrame.mDuration,
        timestamp, VideoColorSpaceInternal());
    if (frame.isErr()) {
      MutexAutoLock lock(mMutex);
      ++mNewDiscardedFrames;
      return nullptr;
    }
    return frame.unwrap().forget();
  }

  // The graph thread can drop the last reference to this listener, so every
  // member has to be safe to release there, which rules out the worker's
  // global.
  const EventTargetCapability<nsISerialEventTarget> mWorkerThread;
  // Cleared by Disconnect() before the processor goes.
  MediaStreamTrackProcessor* mProcessor MOZ_GUARDED_BY(mWorkerThread);
  // Where pending frames are moved into [[queue]] as they come due.
  const EventTargetCapability<nsISerialEventTarget> mTimerQueue;
  const uint16_t mMaxBufferSize;
  Mutex mMutex;
  // [[queue]], oldest frame first.
  nsTArray<QueuedFrame> mQueue MOZ_GUARDED_BY(mMutex);
  // Frames that have yet to reach their presentation time, oldest first.
  nsTArray<QueuedFrame> mPending MOZ_GUARDED_BY(mMutex);
  // Whether a maybeReadFrame task is already on its way to the worker.
  bool mReadScheduled MOZ_GUARDED_BY(mMutex) = false;
  // Whether Disconnect() has run. Set on the worker, read by QueueFrame.
  bool mDisconnected MOZ_GUARDED_BY(mMutex) = false;
  // Frames discarded and received since TakeCounts() last ran.
  uint64_t mNewDiscardedFrames MOZ_GUARDED_BY(mMutex) = 0;
  uint64_t mNewTotalFrames MOZ_GUARDED_BY(mMutex) = 0;
  // The first frame's wall clock time, which is presentation time 0.
  TimeStamp mEpoch MOZ_GUARDED_BY(mMutex);
  // The most recent chunk's wall clock time, to spot one moving backwards.
  TimeStamp mLastTimeStamp MOZ_GUARDED_BY(mMutex);
  // Reused for every frame that has to be blacked.
  RefPtr<layers::Image> mBlackImage MOZ_GUARDED_BY(mWorkerThread);
  // Runs RunTimer at mTimerDue, the presentation time of the oldest pending
  // frame, which is null once it has fired. Cleared from Disconnect(), which
  // breaks the cycle through its callback.
  nsCOMPtr<nsITimer> mTimer MOZ_GUARDED_BY(mTimerQueue);
  TimeStamp mTimerDue MOZ_GUARDED_BY(mTimerQueue);
};

NS_IMPL_CYCLE_COLLECTION_WRAPPERCACHE_CLASS(MediaStreamTrackProcessor)

NS_IMPL_CYCLE_COLLECTION_UNLINK_BEGIN(MediaStreamTrackProcessor)
  // Before mTrack goes, since this unregisters from it. Close() is not an
  // option here as it runs script, and the destructor is too late.
  tmp->DisconnectFromTrack();
  NS_IMPL_CYCLE_COLLECTION_UNLINK(mGlobal, mTrack, mReadable)
  NS_IMPL_CYCLE_COLLECTION_UNLINK_PRESERVED_WRAPPER
  // So that the worker ref's callback cannot promote a weak pointer to a
  // processor the collector has already taken apart.
  NS_IMPL_CYCLE_COLLECTION_UNLINK_WEAK_PTR
NS_IMPL_CYCLE_COLLECTION_UNLINK_END

NS_IMPL_CYCLE_COLLECTION_TRAVERSE_BEGIN(MediaStreamTrackProcessor)
  NS_IMPL_CYCLE_COLLECTION_TRAVERSE(mGlobal, mTrack, mReadable)
NS_IMPL_CYCLE_COLLECTION_TRAVERSE_END

NS_IMPL_CYCLE_COLLECTING_ADDREF(MediaStreamTrackProcessor)
NS_IMPL_CYCLE_COLLECTING_RELEASE(MediaStreamTrackProcessor)

NS_INTERFACE_MAP_BEGIN_CYCLE_COLLECTION(MediaStreamTrackProcessor)
  NS_WRAPPERCACHE_INTERFACE_MAP_ENTRY
  NS_INTERFACE_MAP_ENTRY(nsISupports)
NS_INTERFACE_MAP_END

MediaStreamTrackProcessor::MediaStreamTrackProcessor(nsIGlobalObject* aGlobal,
                                                     MediaStreamTrack& aTrack,
                                                     uint16_t aMaxBufferSize)
    : mGlobal(aGlobal), mTrack(&aTrack), mMaxBufferSize(aMaxBufferSize) {}

MediaStreamTrackProcessor::~MediaStreamTrackProcessor() {
  // Close() or unlink need not have run, and the listener holds a raw pointer
  // to us.
  DisconnectFromTrack();
}

void MediaStreamTrackProcessor::DisconnectFromTrack() {
  if (!mListener) {
    return;
  }
  // Close() and unlink only clear mTrack after calling this, so a listener to
  // remove means a track to remove it from.
  MOZ_ASSERT(mTrack);
  mTrack->RemoveConsumer(mConsumer.get());
  mTrack->RemoveDirectListener(mListener);
  mConsumer = nullptr;
  mListener->Disconnect();
  mListener = nullptr;
}

/* static */
already_AddRefed<MediaStreamTrackProcessor>
MediaStreamTrackProcessor::Constructor(
    const GlobalObject& aGlobal, const MediaStreamTrackProcessorInit& aInit,
    ErrorResult& aRv) {
  const nsCOMPtr<nsIGlobalObject> global =
      do_QueryInterface(aGlobal.GetAsSupports());
  MOZ_ASSERT(global);

  // Step 1. If init.track is a MediaStreamTrack that is not valid, throw a
  // TypeError. The spec does not define validity; an ended track can never
  // produce a frame, and a track detached by transfer is ended.
  if (aInit.mTrack->Ended()) {
    aRv.ThrowTypeError("Track is ended");
    return nullptr;
  }

  // Step 2 covers MediaStreamTrackHandle, which Gecko does not implement.
  // TODO(Bug 2074270): Accept MediaStreamTrackOrHandle.

  // Not a spec step. See the class comment on audio.
  if (!aInit.mTrack->AsVideoStreamTrack()) {
    aRv.ThrowTypeError("Track is not a video track");
    return nullptr;
  }

  // Steps 3-4. The spec lets the UA cap maxBufferSize. Every buffered frame
  // pins a layers::Image, which on zero-copy decode paths comes from a small
  // pool the decoder owns.
  uint16_t maxBufferSize = 1;
  if (aInit.mMaxBufferSize.WasPassed()) {
    maxBufferSize = std::clamp<uint16_t>(aInit.mMaxBufferSize.Value(), 1,
                                         kMaxBufferSizeLimit);
  }

  // Steps 5-12. Initialize the internal slots.
  RefPtr<MediaStreamTrackProcessor> processor =
      new MediaStreamTrackProcessor(global, *aInit.mTrack, maxBufferSize);

  AutoJSAPI jsapi;
  if (NS_WARN_IF(!jsapi.Init(global))) {
    aRv.ThrowUnknownError("Failed to enter the global");
    return nullptr;
  }
  processor->Init(jsapi.cx(), aRv);
  if (aRv.Failed()) {
    return nullptr;
  }

  // Step 13. Return processor.
  return processor.forget();
}

void MediaStreamTrackProcessor::Init(JSContext* aCx, ErrorResult& aRv) {
  // The readable's high water mark is 0 per spec, so that frames wait in
  // [[queue]], where they can be discarded, rather than in the readable.
  //
  // The spec creates the readable on first access to the attribute. It is
  // created here instead, as processorClose expects it to exist.
  const auto source = MakeRefPtr<MediaStreamTrackProcessorSource>(this);
  mReadable = ReadableStream::CreateNative(aCx, mGlobal, *source, Some(0.0),
                                           nullptr, aRv);
  if (aRv.Failed()) {
    return;
  }

  WorkerPrivate* workerPrivate = GetCurrentThreadWorkerPrivate();
  MOZ_ASSERT(workerPrivate,
             "MediaStreamTrackProcessor is DedicatedWorker-only");

  // Taken before the listener is registered, so that the worker the listener
  // dispatches to outlives the registration. Null if the worker is shutting
  // down.
  //
  // The callback holds the processor weakly, as WorkerRef is not cycle
  // collected and a strong reference would keep a processor script dropped
  // alive until the worker goes away.
  mWorkerRef = StrongWorkerRef::Create(
      workerPrivate, "MediaStreamTrackProcessor",
      [self = WeakPtr<MediaStreamTrackProcessor>(this)] {
        // This runs from a WorkerControlRunnable, which skips the tail
        // dispatch graph control messages rely on and can interrupt a script,
        // so close from a regular task. mWorkerRef keeps the worker running
        // until Close() releases it.
        if (self) {
          self->DispatchClose();
        }
      });
  if (NS_WARN_IF(!mWorkerRef)) {
    aRv.ThrowInvalidStateError("Worker is shutting down");
    return;
  }

  // Steps 5-12 do not cover connecting to the track; that is left to the UA,
  // as is disconnecting in processorClose step 2.
  nsCOMPtr<nsISerialEventTarget> timerQueue;
  if (NS_FAILED(NS_CreateBackgroundTaskQueue("MediaStreamTrackProcessor",
                                             getter_AddRefs(timerQueue)))) {
    aRv.ThrowInvalidStateError("Failed to create a task queue");
    return;
  }
  mListener =
      new MediaStreamTrackProcessorListener(this, mMaxBufferSize, timerQueue);
  mConsumer = std::make_unique<MediaStreamTrackProcessorConsumer>(this);
  mTrack->AddConsumer(mConsumer.get());
  mTrack->AddDirectListener(mListener);
}

nsIGlobalObject* MediaStreamTrackProcessor::GetParentObject() const {
  return mGlobal;
}

JSObject* MediaStreamTrackProcessor::WrapObject(
    JSContext* aCx, JS::Handle<JSObject*> aGivenProto) {
  return MediaStreamTrackProcessor_Binding::Wrap(aCx, this, aGivenProto);
}

already_AddRefed<ReadableStream> MediaStreamTrackProcessor::Readable() const {
  return do_AddRef(mReadable);
}

void MediaStreamTrackProcessor::MaybeReadFrame() {
  // The frames handleNewFrame counted become visible to script here and in
  // Close(), rather than as they arrive.
  if (mListener) {
    mListener->TakeCounts(&mDiscardedFrames, &mTotalFrames);
  }

  AutoJSAPI jsapi;
  if (NS_WARN_IF(!jsapi.Init(mGlobal))) {
    return;
  }
  JSContext* cx = jsapi.cx();

  // Steps 1-6. Satisfy pending reads from [[queue]] until either runs out.
  // Enqueueing runs script, which can cancel the readable and so close us
  // mid-loop; every condition is re-checked on each pass.
  while (!mIsClosed && mListener) {
    // stop() ends the track at once but closes us from a task, so that no
    // frame is handed out in between.
    if (mTrack->Ended()) {
      return;
    }

    // Step 2. [[numPendingReads]] is the readable's outstanding read requests.
    // A count of pull calls drifts from them, as the controller coalesces
    // pulls, and a frame enqueued with no read waiting would go stale in the
    // controller's queue, out of reach of [[queue]]'s discarding.
    ReadableStreamGenericReader* reader = mReadable->GetReader();
    if (!reader) {
      return;
    }
    // The readable is not a byte stream, so it can have no BYOB reader.
    MOZ_ASSERT(reader->IsDefault());
    if (reader->AsDefault()->ReadRequests().isEmpty()) {
      return;
    }

    // Steps 1 and 3. Dequeue the oldest frame, if any, building the VideoFrame
    // only now that a read is waiting to take it.
    const RefPtr<MediaStreamTrackProcessorListener> listener = mListener;
    const RefPtr<VideoFrame> frame = listener->TakeFrame(
        !mTrack->Enabled(), &mDiscardedFrames, &mTotalFrames);
    if (!frame) {
      return;
    }

    // Reflecting and enqueueing only fail on OOM. Script never saw the frame,
    // so release its image now and count it as discarded.
    JS::Rooted<JS::Value> value(cx);
    if (NS_WARN_IF(!ToJSValue(cx, *frame, &value))) {
      frame->Close();
      ++mDiscardedFrames;
      return;
    }

    IgnoredErrorResult rv;
    const RefPtr<ReadableStream> readable = mReadable;
    readable->EnqueueNative(cx, value, rv);
    if (NS_WARN_IF(rv.Failed())) {
      frame->Close();
      ++mDiscardedFrames;
      return;
    }
  }
}

void MediaStreamTrackProcessor::Close(JSContext* aCx) {
  // Step 1. Abort if [[isClosed]].
  if (mIsClosed) {
    return;
  }

  // Step 2. Disconnect from [[track]]. This also does step 5, emptying
  // [[queue]], since the listener owns it. Nothing is counted once
  // disconnected, so the counts taken after are final.
  if (const RefPtr<MediaStreamTrackProcessorListener> listener = mListener) {
    DisconnectFromTrack();
    listener->TakeCounts(&mDiscardedFrames, &mTotalFrames);
  }

  // Step 3. Set [[track]] to null.
  mTrack = nullptr;

  // Step 4. Close the readable's controller.
  IgnoredErrorResult rv;
  const RefPtr<ReadableStream> readable = mReadable;
  readable->CloseNative(aCx, rv);

  // Step 6. Set [[isClosed]] to true.
  mIsClosed = true;

  mWorkerRef = nullptr;
}

void MediaStreamTrackProcessor::DispatchClose() {
  MOZ_ALWAYS_SUCCEEDS(NS_DispatchToCurrentThread(NS_NewRunnableFunction(
      "MediaStreamTrackProcessor::DispatchClose",
      [self = RefPtr(this)]() MOZ_CAN_RUN_SCRIPT_BOUNDARY_LAMBDA {
        AutoJSAPI jsapi;
        if (NS_WARN_IF(!jsapi.Init(self->mGlobal))) {
          // Still unregister from the track and release the worker.
          self->DisconnectFromTrack();
          self->mWorkerRef = nullptr;
          return;
        }
        self->Close(jsapi.cx());
      })));
}

}  // namespace mozilla::dom
