/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef DOM_MEDIA_MEDIASTREAMTRACKPROCESSOR_H_
#define DOM_MEDIA_MEDIASTREAMTRACKPROCESSOR_H_

#include <cstdint>

#include "js/TypeDecls.h"
#include "mozilla/AlreadyAddRefed.h"
#include "mozilla/RefPtr.h"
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
class ReadableStream;
struct MediaStreamTrackProcessorInit;

// https://w3c.github.io/mediacapture-transform/#track-processor
//
// Only tracks of kind "video" are supported. The spec records WG consensus only
// for video, and script can already get audio samples from a track through a
// MediaStreamTrackAudioSourceNode and an AudioWorklet.
class MediaStreamTrackProcessor final : public nsISupports,
                                        public nsWrapperCache {
 public:
  NS_DECL_CYCLE_COLLECTING_ISUPPORTS_FINAL
  NS_DECL_CYCLE_COLLECTION_WRAPPERCACHE_CLASS(MediaStreamTrackProcessor)

  MediaStreamTrackProcessor(nsIGlobalObject* aGlobal, MediaStreamTrack& aTrack);

  static already_AddRefed<MediaStreamTrackProcessor> Constructor(
      const GlobalObject& aGlobal, const MediaStreamTrackProcessorInit& aInit,
      ErrorResult& aRv);

  nsIGlobalObject* GetParentObject() const;

  JSObject* WrapObject(JSContext* aCx,
                       JS::Handle<JSObject*> aGivenProto) override;

  already_AddRefed<ReadableStream> Readable() const;

  uint64_t DiscardedFrames() const { return mDiscardedFrames; }
  uint64_t TotalFrames() const { return mTotalFrames; }

  // https://w3c.github.io/mediacapture-transform/#processorclose
  MOZ_CAN_RUN_SCRIPT void Close(JSContext* aCx);

 private:
  ~MediaStreamTrackProcessor();

  // Creates the readable. Separate from Constructor so that it runs in the
  // processor's own realm, which the constructor's GlobalObject::Context() is
  // not necessarily in.
  void Init(JSContext* aCx, ErrorResult& aRv);

  nsCOMPtr<nsIGlobalObject> mGlobal;
  // [[track]]. Nulled by Close() per processorClose step 3.
  RefPtr<MediaStreamTrack> mTrack;
  RefPtr<ReadableStream> mReadable;

  uint64_t mDiscardedFrames = 0;
  uint64_t mTotalFrames = 0;
  // [[isClosed]]
  bool mIsClosed = false;
};

}  // namespace dom
}  // namespace mozilla

#endif  // DOM_MEDIA_MEDIASTREAMTRACKPROCESSOR_H_
