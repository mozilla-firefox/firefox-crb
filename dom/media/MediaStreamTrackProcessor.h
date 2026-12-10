/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef DOM_MEDIA_MEDIASTREAMTRACKPROCESSOR_H_
#define DOM_MEDIA_MEDIASTREAMTRACKPROCESSOR_H_

#include <cstdint>

#include "js/TypeDecls.h"
#include "mozilla/AlreadyAddRefed.h"
#include "mozilla/RefPtr.h"
#include "mozilla/UniquePtr.h"
#include "mozilla/WeakPtr.h"
#include "nsCOMPtr.h"
#include "nsCycleCollectionParticipant.h"
#include "nsISupports.h"
#include "nsWrapperCache.h"

class nsIGlobalObject;

namespace mozilla {
class ErrorResult;

namespace dom {

class GlobalObject;
class MediaStreamTrack;
class MediaStreamTrackProcessorConsumer;
class MediaStreamTrackProcessorListener;
class ReadableStream;
class StrongWorkerRef;
struct MediaStreamTrackProcessorInit;

// https://w3c.github.io/mediacapture-transform/#track-processor
//
// Only tracks of kind "video" are supported. The spec records WG consensus only
// for video, and script can already get audio samples from a track through a
// MediaStreamTrackAudioSourceNode and an AudioWorklet.
class MediaStreamTrackProcessor final : public nsISupports,
                                        public nsWrapperCache,
                                        public SupportsWeakPtr {
 public:
  NS_DECL_CYCLE_COLLECTING_ISUPPORTS_FINAL
  NS_DECL_CYCLE_COLLECTION_WRAPPERCACHE_CLASS(MediaStreamTrackProcessor)

  MediaStreamTrackProcessor(nsIGlobalObject* aGlobal, MediaStreamTrack& aTrack,
                            uint16_t aMaxBufferSize);

  static already_AddRefed<MediaStreamTrackProcessor> Constructor(
      const GlobalObject& aGlobal, const MediaStreamTrackProcessorInit& aInit,
      ErrorResult& aRv);

  nsIGlobalObject* GetParentObject() const;

  JSObject* WrapObject(JSContext* aCx,
                       JS::Handle<JSObject*> aGivenProto) override;

  already_AddRefed<ReadableStream> Readable() const;

  uint64_t DiscardedFrames() const { return mDiscardedFrames; }
  uint64_t TotalFrames() const { return mTotalFrames; }

  // https://w3c.github.io/mediacapture-transform/#maybereadframe
  MOZ_CAN_RUN_SCRIPT void MaybeReadFrame();

  // https://w3c.github.io/mediacapture-transform/#processorclose
  MOZ_CAN_RUN_SCRIPT void Close(JSContext* aCx);

  // Close() from a task of its own, for callers that must not run script.
  void DispatchClose();

 private:
  ~MediaStreamTrackProcessor();

  // Creates the readable, takes the worker ref and connects to [[track]].
  // Called in the processor's realm.
  void Init(JSContext* aCx, ErrorResult& aRv);

  // Unregisters the listener from [[track]] and disconnects it, emptying
  // [[queue]]. Idempotent, and runs no script, so unlink can call it too.
  void DisconnectFromTrack();

  nsCOMPtr<nsIGlobalObject> mGlobal;
  // [[track]]. Nulled by Close() per processorClose step 3.
  RefPtr<MediaStreamTrack> mTrack;
  // [[maxBufferSize]]
  const uint16_t mMaxBufferSize;
  RefPtr<ReadableStream> mReadable;
  // Owns [[queue]]. Registered with mTrack until DisconnectFromTrack().
  RefPtr<MediaStreamTrackProcessorListener> mListener;
  // Closes the processor when mTrack ends. Removed alongside mListener.
  UniquePtr<MediaStreamTrackProcessorConsumer> mConsumer;
  // Keeps the worker alive while frames can still be delivered.
  RefPtr<StrongWorkerRef> mWorkerRef;

  // [[numDiscardedFrames]] and [[numTotalFrames]]. Brought up to date from the
  // listener only by MaybeReadFrame() and Close(), so that they hold still
  // while script runs.
  uint64_t mDiscardedFrames = 0;
  uint64_t mTotalFrames = 0;
  // [[isClosed]]
  bool mIsClosed = false;
};

}  // namespace dom
}  // namespace mozilla

#endif  // DOM_MEDIA_MEDIASTREAMTRACKPROCESSOR_H_
