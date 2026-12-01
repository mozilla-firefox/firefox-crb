/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef MOZILLA_LAYERS_AndroidImageReader
#define MOZILLA_LAYERS_AndroidImageReader

#include <unordered_map>

#include "GLImages.h"
#include "ImageContainer.h"
#include "mozilla/Atomics.h"
#include "mozilla/Maybe.h"
#include "mozilla/Monitor.h"
#include "mozilla/Mutex.h"
#include "mozilla/RefPtr.h"
#include "mozilla/StaticPtr.h"
#include "mozilla/ThreadSafeWeakPtr.h"
#include "mozilla/TimeStamp.h"
#include "mozilla/UniquePtrExtensions.h"
#include "mozilla/gfx/2D.h"
#include "mozilla/gfx/Types.h"
#include "mozilla/java/GeckoSurfaceWrappers.h"
#include "mozilla/layers/LayersSurfaces.h"
#include "mozilla/layers/LayersTypes.h"
#include "nsISupportsImpl.h"

struct AHardwareBuffer;
struct AImage;
struct AImageReader;
struct AImageReader_ImageListener;
struct ANativeWindow;

namespace mozilla {

class TaskQueue;

namespace layers {

class AndroidImageConsumer;
class AndroidImageReader;

// A ref-counted display reference that keeps the reader alive. Images and
// textures can hold it so the reader retains its cached frame after decoder
// shutdown. When the last display usage ends after shutdown, drop the
// reader's cached image reference outside its monitor to break the reference
// cycle between the reader and the cached image.
class AndroidImageReaderUsage final {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(AndroidImageReaderUsage)
  static RefPtr<AndroidImageReaderUsage> GetForId(
      GpuProcessAndroidImageReaderId aReaderId);

 private:
  friend class AndroidImageReader;
  explicit AndroidImageReaderUsage(AndroidImageReader* aReader);
  ~AndroidImageReaderUsage();

  const RefPtr<AndroidImageReader> mReader;
};

/**
 * Common codec-side API for a compositor-owned AndroidImageReader. The base
 * class holds the output Surface, registers frame callbacks, and tracks the
 * frame ID selected for display.
 * The local client forwards GPU decoder requests directly to the reader.
 * The remote client forwards RDD decoder requests through SurfaceAllocator.
 * Image acquisition and readback run in the compositor process.
 */
class AndroidImageReaderClient {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(AndroidImageReaderClient);
  static already_AddRefed<AndroidImageReaderClient> Create();
  virtual bool IsValid() const;
  java::sdk::Surface::LocalRef GetSurface() const;
  void OnFrameSelected(AndroidMediaCodecFrameId aFrameId);
  void DiscardFrames();

  // Keep this guard on the codec task queue until the codec flush returns.
  // An active guard keeps the client alive and calls EndDormancyFlush()
  // on destruction, even if no frame was acquired. Moving the guard
  // transfers that responsibility. An empty guard has no effect.
  class CodecFlushGuard final {
   public:
    CodecFlushGuard();
    CodecFlushGuard(CodecFlushGuard&&) noexcept;
    CodecFlushGuard& operator=(CodecFlushGuard&&) = delete;
    CodecFlushGuard(const CodecFlushGuard&) = delete;
    CodecFlushGuard& operator=(const CodecFlushGuard&) = delete;
    ~CodecFlushGuard();

   private:
    friend class AndroidImageReaderClient;
    explicit CodecFlushGuard(AndroidImageReaderClient* aClient);

    RefPtr<AndroidImageReaderClient> mClient;
  };

  // On the codec task queue, try to acquire the selected frame before
  // MediaCodec releases its output buffers. If a flush was started, the guard
  // calls EndDormancyFlush() when it goes out of scope after the codec flush.
  [[nodiscard]] CodecFlushGuard PrepareForDormancyFlush();
  virtual RefPtr<AndroidImageReaderUsage> RetainLocalReaderForDisplay() {
    return nullptr;
  }

  // Retire the codec producer when the decoder shuts down. Display references
  // can keep the compositor-side reader and its cached image alive.
  virtual void Shutdown() = 0;

  void RegisterFrame(
      AndroidMediaCodecFrameId aFrameId,
      UniquePtr<SurfaceTextureImage::SetCurrentCallback> aCallback);
  void ForgetFrame(AndroidMediaCodecFrameId aFrameId);

  const GpuProcessAndroidImageReaderId mImageReaderId;

 protected:
  AndroidImageReaderClient(GpuProcessAndroidImageReaderId aId,
                           java::sdk::Surface::LocalRef aSurface);
  virtual ~AndroidImageReaderClient() = default;
  // Derived destructors unregister before releasing the reader or allocation.
  void UnregisterReader();

 private:
  // Return true when an EndDormancyFlush call is required, even if frame
  // acquisition times out.
  virtual bool BeginDormancyFlush(AndroidMediaCodecFrameId aFrameId) = 0;
  virtual void EndDormancyFlush() = 0;
  virtual void RenderFirstFrame(AndroidMediaCodecFrameId aFrameId) = 0;
  const java::sdk::Surface::GlobalRef mOutputSurface;
  Mutex mSelectionMutex{"AndroidImageReaderClient::mSelectionMutex"};
  // Reject delayed OnSetCurrent notifications for frames from before a flush.
  AndroidMediaCodecFrameId mDiscardedThrough MOZ_GUARDED_BY(mSelectionMutex);
  Maybe<AndroidMediaCodecFrameId> mSelectedFrameId
      MOZ_GUARDED_BY(mSelectionMutex);
};

/**
 * Identifies a decoded frame and retains its codec-side ImageReader client.
 * OnSetCurrent records the selected frame ID in the client and requests
 * first-frame rendering. Destruction releases the codec buffer without
 * rendering if its callback is still registered.
 */
class AndroidImageReaderImage final : public Image {
 public:
  AndroidImageReaderImage(AndroidImageReaderClient* aClient,
                          const gfx::IntSize& aSize, bool aHasAlpha);
  gfx::IntSize GetSize() const override { return mSize; }

  gl::OriginPos GetOriginPos() const { return gl::OriginPos::TopLeft; }

  already_AddRefed<gfx::SourceSurface> GetAsSourceSurface() override {
    return nullptr;
  }

  nsresult BuildSurfaceDescriptorBuffer(
      SurfaceDescriptorBuffer& aSdBuffer, BuildSdbFlags aFlags,
      const std::function<MemoryOrShmem(uint32_t)>& aAllocate) override;

  AndroidImageReaderImage* AsAndroidImageReaderImage() override { return this; }

  Maybe<SurfaceDescriptor> GetDesc() override;

  void OnSetCurrent() override;

  void RegisterSetCurrentCallback(
      UniquePtr<SurfaceTextureImage::SetCurrentCallback> aCallback) {
    mClient->RegisterFrame(mFrameId, std::move(aCallback));
  }

  const GpuProcessAndroidImageReaderId mImageReaderId;
  const AndroidMediaCodecFrameId mFrameId;
  const gfx::IntSize mSize;
  const bool mHasAlpha;

 private:
  virtual ~AndroidImageReaderImage();

  const RefPtr<AndroidImageReaderClient> mClient;
  const RefPtr<AndroidImageReaderUsage> mReaderUsage;
};

/**
 * A class wraps AHardwareBuffer and AImage. The class is used by
 * AndroidImageReader user to access them.
 */
class AndroidImageWrapper {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(AndroidImageWrapper);

  explicit AndroidImageWrapper(AndroidImageReader* aImageReader, AImage* aImage,
                               AHardwareBuffer* aHardwareBuffer,
                               const gfx::IntSize aSize,
                               const gfx::SurfaceFormat aFormat,
                               mozilla::UniqueFileHandle&& aWriteFenceFd,
                               const gfx::IntRect& aCropRect);

  // Wait on the current GL context before sampling this acquired image.
  bool WaitForWriteFence(gl::GLContext* aGL);
  // Requires a current EGL context. The caller must wait on the write fence
  // before sampling.
  bool BindToTexture(gl::GLContext* aGL, GLuint aTexture);

  bool ReadTexImage(gl::GLContext* aGL, gfx::DataSourceSurface* aSurface);
  already_AddRefed<gfx::DataSourceSurface> GetAsSurface(
      const gfx::IntSize& aSize, gfx::SurfaceFormat aFormat);

  // On failure the existing fence is preserved; the caller must complete
  // its GL reads before dropping its reference to this image.
  bool SetReadFenceFd(UniqueFileHandle&& aFenceFd);

  const AHardwareBuffer* mHardwareBuffer;
  const gfx::IntSize mSize;
  const gfx::IntRect mCropRect;
  const gfx::SurfaceFormat mFormat;

 protected:
  ~AndroidImageWrapper();

  Mutex mMutex;

  const RefPtr<AndroidImageReader> mImageReader;
  AImage* mImage;
  const mozilla::UniqueFileHandle mWriteFenceFd MOZ_GUARDED_BY(mMutex);
  mozilla::UniqueFileHandle mReadFenceFd MOZ_GUARDED_BY(mMutex);
};

/**
 * AndroidImageReader is a wrapper of AImageReader. It gets AImage, an opaque
 * type that allows direct application access to image data rendered into a
 * ANativeWindow. And it allows to get AHardwareBuffer from AImage.
 * AHardwareBuffer wraps android GraphicBuffer.
 */
class AndroidImageReader final
    : public SupportsThreadSafeWeakPtr<AndroidImageReader> {
 public:
  MOZ_DECLARE_REFCOUNTED_TYPENAME(AndroidImageReader)

  virtual ~AndroidImageReader();

  static already_AddRefed<AndroidImageReader> Create(
      GpuProcessAndroidImageReaderId aId = {});

  explicit AndroidImageReader(GpuProcessAndroidImageReaderId aId = {});
  // Entry points used by the compositor-side remote Surface allocator.
  // InitRemote is called once before the allocator publishes the reader
  // under its remote handle.
  void InitRemote(int64_t aHandle);
  void NotifyRemoteFrameReleaseFailed(AndroidMediaCodecFrameId aFrameId);
  void DisconnectRemote();

  // Begin lets the compositor try to acquire the selected frame before the
  // RDD decoder releases its MediaCodec output buffers. It runs on a Binder
  // thread for a synchronous call, so the wait is bounded here. It returns
  // true if the reader entered the flushing state, in which case End must
  // follow. End tells the compositor the codec flush has finished and
  // ordinary acquisition can resume. The request ID orders the messages and
  // identifies the timeout.
  bool BeginRemoteDormancyFlush(int64_t aRequest,
                                AndroidMediaCodecFrameId aFrameId);
  void EndRemoteDormancyFlush(int64_t aRequest);

  // The GPU decoder calls these directly on its codec task queue.
  // A successful Begin requires End even if no image was acquired.
  bool BeginDormancyFlush(AndroidMediaCodecFrameId aFrameId);
  void EndDormancyFlush();

  // Handle decoder shutdown on the reader side. During dormancy, this
  // follows the flush. Display users can keep the cached image alive.
  void OnDecoderShutdown();

  // Keep this compositor-owned reader and its cache alive for display.
  RefPtr<AndroidImageReaderUsage> RetainReaderForDisplay();

  // Retain the requested frame before releasing the monitor.
  RefPtr<AndroidImageWrapper> AcquireImage(AndroidMediaCodecFrameId aFrameId);

  // Remote Canvas can use the last acquired image if the target is unavailable.
  RefPtr<AndroidImageWrapper> AcquireImageForCanvas(
      AndroidMediaCodecFrameId aFrameId);

  void MaybeRenderFirstFrame(AndroidMediaCodecFrameId aFrameId);

  ANativeWindow* GetANativeWindow();

  RefPtr<AndroidImageWrapper> GetCurrentImage();

  bool MaybeReleaseFrameToCodec(const AndroidMediaCodecFrameId aFrameId,
                                const bool aRender);

  bool MaybeReleaseFrameToCodec(const MonitorAutoLock& aProofOfLock,
                                const AndroidMediaCodecFrameId aFrameId,
                                const bool aRender) MOZ_REQUIRES(mMonitor);

  void NotifyFrameAvailable();

  // Allow WebRender and Remote Canvas to hold different acquired images at
  // the same time.
  const int32_t mMaxImageCount = 2;
  const GpuProcessAndroidImageReaderId mImageReaderId;

 protected:
  friend class AndroidImageWrapper;
  friend class AndroidImageReaderUsage;

  void ReleaseDisplayUsage();

  // An RDD disconnect blocks further updates independently of this state.
  enum class State {
    // Ordinary frame acquisition can request output from the decoder.
    Running,
    // The reader can request output to acquire the selected frame. Ordinary
    // acquisition stays blocked until the codec flush ends.
    FlushingForDormancy,
    // Decoder shutdown blocks new output requests. Display users can still
    // use the cached frame. A local reader can also acquire an already
    // submitted frame for display.
    Shutdown
  };
  enum class CachePolicy {
    // When all acquisition slots are in use, keep the cached image available
    // as a Remote Canvas fallback and stop this acquisition attempt.
    PreserveOnFull,
    // When all acquisition slots are in use, try dropping the cached image
    // reference to free a slot. Keep a matching selected image during a
    // dormancy flush or after decoder shutdown.
    EvictOnFull,
  };

  // Try to acquire the selected frame within the deadline. Ordinary
  // submissions stay blocked until EndDormancyFlushLocked() resumes them.
  void BeginDormancyFlushLocked(const MonitorAutoLock& aProofOfLock,
                                AndroidMediaCodecFrameId aFrameId,
                                TimeStamp aFrameAcquisitionDeadline)
      MOZ_REQUIRES(mMonitor);
  void EndDormancyFlushLocked() MOZ_REQUIRES(mMonitor);
  enum class AcquireFrameResult {
    // The requested frame is cached.
    Acquired,
    // The frame cannot arrive: updates stopped, its codec callback is gone,
    // its submission failed, or it was consumed without staying cached.
    Unavailable,
    // A later attempt may succeed: no slot, another update in progress, no
    // buffer yet, or an older outstanding frame was consumed or cleared.
    Retry,
  };
  AcquireFrameResult AcquireFrame(
      const MonitorAutoLock& aProofOfLock, AndroidMediaCodecFrameId aFrameId,
      State aExpectedState, CachePolicy aCachePolicy,
      const TimeStamp& aFrameAcquisitionDeadline = TimeStamp())
      MOZ_REQUIRES(mMonitor);
  bool CanUpdate(State aExpectedState) const MOZ_REQUIRES(mMonitor) {
    return mState == aExpectedState && !IsRemoteDisconnected();
  }
  bool HasCurrentFrame(AndroidMediaCodecFrameId aFrameId) const
      MOZ_REQUIRES(mMonitor);
  bool HasCachedSelectedFrame() const MOZ_REQUIRES(mMonitor);
  bool EnsureImageCapacity(CachePolicy aCachePolicy) MOZ_REQUIRES(mMonitor);
  void TryAcquireSubmittedFrame(AndroidMediaCodecFrameId aFrameId,
                                CachePolicy aCachePolicy)
      MOZ_REQUIRES(mMonitor);

  enum class AcquireImageResult { Success, NoBufferAvailable, Failure };
  // On Success, this may release mMonitor while dropping the previously
  // cached image. Callers must recheck IsStopped() and other mMonitor-guarded
  // state after it returns.
  AcquireImageResult AcquirePendingImage() MOZ_REQUIRES(mMonitor);

  bool IsStopped() const MOZ_REQUIRES(mMonitor) {
    return mState == State::Shutdown || IsRemoteDisconnected();
  }

  bool Init();
  void ReleaseResources();

  static void OnFrameAvailable(void* aContext, AImageReader* aReader);

  // Waits for a frame notification or until the request is cleared, the
  // reader leaves the expected state, RDD disconnects, or the deadline
  // expires.
  void WaitForFrameNotification(TimeStamp aDeadline, State aExpectedState)
      MOZ_REQUIRES(mMonitor);
  bool IsPendingFrame(AndroidMediaCodecFrameId aFrameId) const
      MOZ_REQUIRES(mMonitor) {
    return mPendingFrameId.isSome() && mPendingFrameId.value() == aFrameId;
  }
  void ClearPendingFrame() MOZ_REQUIRES(mMonitor);
  bool IsRemoteDisconnected() const MOZ_REQUIRES(mMonitor) {
    return mRemoteState.isSome() && mRemoteState->mDisconnected;
  }
  void StartRemoteFrameRequest() MOZ_REQUIRES(mMonitor);
  // Disconnects an expired request or schedules another timeout check.
  void HandleRemoteFrameNoBuffer() MOZ_REQUIRES(mMonitor);
  // Marks the remote reader as disconnected and transfers its cached image
  // to the caller. Release the image after unlocking mMonitor.
  RefPtr<AndroidImageWrapper> DisconnectRemoteLocked() MOZ_REQUIRES(mMonitor);
  void ExpireRemoteFrame() MOZ_REQUIRES(mMonitor);
  void ScheduleRemoteFrameTimeout() MOZ_REQUIRES(mMonitor);
  void OnRemoteFrameTimeout(AndroidMediaCodecFrameId aFrameId,
                            TimeStamp aDeadline);

  // RDD dormancy flush recovery when the decoder does not send End.
  void ScheduleRemoteDormantFlushTimeout(int64_t aRequest);
  void OnRemoteDormantFlushTimeout(int64_t aRequest);

  struct RemoteState {
    explicit RemoteState(int64_t aHandle) : mHandle(aHandle) {}

    const int64_t mHandle;
    TimeStamp mFrameDeadline;
    // Tracks whether a timeout task was posted for this request. Starting a
    // new request resets the flag. Older tasks are ignored if their frame ID
    // or deadline no longer matches.
    bool mFrameTimeoutScheduled = false;
    bool mDisconnected = false;
    // Newest dormancy flush request ID seen in Begin or End.
    // Recording End also rejects a late Begin for the same request.
    int64_t mLastDormantFlushRequest = 0;
  };

  Monitor mMonitor;
  // Only remote readers have this state. Disconnection is terminal, so keep
  // the state with mDisconnected set for the rest of the reader's lifetime.
  Maybe<RemoteState> mRemoteState MOZ_GUARDED_BY(mMonitor);

  bool mRegistered = false;
  bool mInited MOZ_GUARDED_BY(mMonitor) = false;
  AImageReader* mAImageReader MOZ_GUARDED_BY(mMonitor) = nullptr;
  ANativeWindow* mNativeWindow MOZ_GUARDED_BY(mMonitor) = nullptr;
  AndroidMediaCodecFrameId mCurrentFrameId MOZ_GUARDED_BY(mMonitor);
  RefPtr<AndroidImageWrapper> mCurrentImage MOZ_GUARDED_BY(mMonitor);
  // Identifies the outstanding frame until its buffer is acquired or the
  // request is cleared. A frame-available notification or notification wait
  // timeout leaves the ID intact.
  Maybe<AndroidMediaCodecFrameId> mPendingFrameId MOZ_GUARDED_BY(mMonitor);
  bool mWaitingFrameAvailable MOZ_GUARDED_BY(mMonitor) = false;
  bool mIsPendingNextImage MOZ_GUARDED_BY(mMonitor) = false;
  State mState MOZ_GUARDED_BY(mMonitor) = State::Running;
  // Frame selected for display. When acquisition slots are full, retain a
  // matching cached image during a dormancy flush or after decoder shutdown.
  Maybe<AndroidMediaCodecFrameId> mSelectedFrameId MOZ_GUARDED_BY(mMonitor);
  // Excludes the cache wrapper's back-reference to the reader.
  size_t mDisplayUsages MOZ_GUARDED_BY(mMonitor) = 0;

  mozilla::Atomic<int32_t> mAcquiredImageCount{0};

 private:
  // Image release can run on another thread without holding mMonitor.
  void OnImageAcquired();
  void OnImageReleased();

  void UpdateImage(const MonitorAutoLock& aProofOfLock,
                   AndroidMediaCodecFrameId aFrameId, CachePolicy aCachePolicy)
      MOZ_REQUIRES(mMonitor);
};

/**
 * Manages AndroidImageReaders and AndroidImageConsumers in the compositing
 * process (GPU or parent), indexed by GpuProcessAndroidImageReaderId.
 */
class GpuProcessAndroidImageReaderMap final {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(GpuProcessAndroidImageReaderMap)

  static void Init();
  static void Shutdown();

  GpuProcessAndroidImageReaderMap();

  // Keep the map alive for callers that overlap Shutdown().
  static RefPtr<GpuProcessAndroidImageReaderMap> Get();

  void Register(AndroidImageReader* aImageReader);
  void Unregister(GpuProcessAndroidImageReaderId aImageReaderId);

  RefPtr<AndroidImageReader> GetImageReader(
      GpuProcessAndroidImageReaderId aImageReaderId);
  bool MaybeReleaseFrameToCodec(
      const GpuProcessAndroidImageReaderId aImageReaderId,
      const AndroidMediaCodecFrameId aFrameId, const bool aRender);

  RefPtr<AndroidImageConsumer> GetImageConsumer(
      const GpuProcessAndroidImageReaderId aImageReaderId, gl::GLContext* aGL);

  void UnregisterImageConsumer(GpuProcessAndroidImageReaderId aImageReaderId);

 private:
  friend class AndroidImageReader;

  ~GpuProcessAndroidImageReaderMap();

  struct ImageReaderHolder {
    explicit ImageReaderHolder(AndroidImageReader* aImageReader);
    ~ImageReaderHolder();

    ThreadSafeWeakPtr<AndroidImageReader> mImageReader;
    AndroidImageConsumer* mImageConsumer = nullptr;
  };

  const RefPtr<TaskQueue> mRemoteFrameTimeoutQueue;
  Monitor mMonitor;
  std::unordered_map<GpuProcessAndroidImageReaderId,
                     UniquePtr<ImageReaderHolder>,
                     GpuProcessAndroidImageReaderId::HashFn>
      mImageReaders MOZ_GUARDED_BY(mMonitor);
};

}  // namespace layers
}  // namespace mozilla

#endif
