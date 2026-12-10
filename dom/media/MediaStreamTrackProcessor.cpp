/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "MediaStreamTrackProcessor.h"

#include "MediaStreamTrack.h"
#include "mozilla/ErrorResult.h"
#include "mozilla/Maybe.h"
#include "mozilla/dom/MediaStreamTrackProcessorBinding.h"
#include "mozilla/dom/Promise.h"
#include "mozilla/dom/ReadableStream.h"
#include "mozilla/dom/ScriptSettings.h"
#include "mozilla/dom/UnderlyingSourceCallbackHelpers.h"
#include "nsIGlobalObject.h"

namespace mozilla::dom {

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

NS_IMPL_CYCLE_COLLECTION_WRAPPERCACHE(MediaStreamTrackProcessor, mGlobal,
                                      mTrack, mReadable)

NS_IMPL_CYCLE_COLLECTING_ADDREF(MediaStreamTrackProcessor)
NS_IMPL_CYCLE_COLLECTING_RELEASE(MediaStreamTrackProcessor)

NS_INTERFACE_MAP_BEGIN_CYCLE_COLLECTION(MediaStreamTrackProcessor)
  NS_WRAPPERCACHE_INTERFACE_MAP_ENTRY
  NS_INTERFACE_MAP_ENTRY(nsISupports)
NS_INTERFACE_MAP_END

MediaStreamTrackProcessor::MediaStreamTrackProcessor(nsIGlobalObject* aGlobal,
                                                     MediaStreamTrack& aTrack)
    : mGlobal(aGlobal), mTrack(&aTrack) {}

MediaStreamTrackProcessor::~MediaStreamTrackProcessor() = default;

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

  // Steps 5-12. Initialize the internal slots.
  RefPtr<MediaStreamTrackProcessor> processor =
      new MediaStreamTrackProcessor(global, *aInit.mTrack);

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

void MediaStreamTrackProcessor::Close(JSContext* aCx) {
  // Step 1. Abort if [[isClosed]].
  if (mIsClosed) {
    return;
  }

  // Step 3. Set [[track]] to null.
  mTrack = nullptr;

  // Step 4. Close the readable's controller.
  IgnoredErrorResult rv;
  const RefPtr<ReadableStream> readable = mReadable;
  readable->CloseNative(aCx, rv);

  // Step 6. Set [[isClosed]] to true.
  mIsClosed = true;
}

}  // namespace mozilla::dom
