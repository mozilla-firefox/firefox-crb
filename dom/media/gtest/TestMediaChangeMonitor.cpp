/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "MediaData.h"
#include "MediaInfo.h"
#include "MockDecoderModule.h"
#include "PDMFactory.h"
#include "VideoUtils.h"
#include "gtest/gtest.h"
#include "mozilla/TaskQueue.h"
#include "mozilla/gtest/WaitFor.h"

using namespace mozilla;
using namespace testing;

namespace {

// A decoder that supports recycling and, like the Android MediaCodec decoders,
// takes the display size of its output from each sample's track info. It
// records that display size for each sample it is given.
class TrackInfoRecordingDecoder final : public MediaDataDecoder {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(TrackInfoRecordingDecoder, final);

  RefPtr<InitPromise> Init() override {
    return InitPromise::CreateAndResolve(TrackInfo::kVideoTrack, __func__);
  }
  RefPtr<DecodePromise> Decode(MediaRawData* aSample) override {
    const VideoInfo* info =
        aSample->mTrackInfo ? aSample->mTrackInfo->GetAsVideoInfo() : nullptr;
    mDisplays.AppendElement(info ? Some(info->mDisplay) : Nothing());
    return DecodePromise::CreateAndResolve(DecodedData(), __func__);
  }
  RefPtr<DecodePromise> Drain() override {
    return DecodePromise::CreateAndResolve(DecodedData(), __func__);
  }
  RefPtr<FlushPromise> Flush() override {
    return FlushPromise::CreateAndResolve(true, __func__);
  }
  RefPtr<ShutdownPromise> Shutdown() override {
    return ShutdownPromise::CreateAndResolve(true, __func__);
  }
  nsCString GetDescriptionName() const override {
    return "TrackInfoRecordingDecoder"_ns;
  }
  nsCString GetCodecName() const override { return "unknown"_ns; }
  bool SupportDecoderRecycling() const override { return true; }

  // Only accessed on the decoding task queue, or once decoding has finished.
  nsTArray<Maybe<gfx::IntSize>> mDisplays;

 private:
  ~TrackInfoRecordingDecoder() = default;
};

already_AddRefed<MediaRawData> CreateEncryptedSample(
    const RefPtr<TrackInfoSharedPtr>& aTrackInfo, int64_t aTimeUs) {
  // The contents are never parsed, because the sample is encrypted.
  static const uint8_t kData[] = {0x00, 0x01, 0x02, 0x03};
  RefPtr<MediaRawData> sample = new MediaRawData(kData, std::size(kData));
  sample->mTime = media::TimeUnit::FromMicroseconds(aTimeUs);
  sample->mKeyframe = true;
  sample->mTrackInfo = aTrackInfo;
  sample->GetWritableCrypto().mCryptoScheme = CryptoScheme::Cenc;
  return sample.forget();
}

// Decodes an encrypted sample for each of two renditions of aMimeType at
// different resolutions, as MSE gives them after a rendition switch when the
// decoder is recycled, and returns the display size the decoder was given for
// each sample.
nsTArray<Maybe<gfx::IntSize>> DecodeRenditionSwitch(
    const nsACString& aMimeType, const gfx::IntSize& aFirstSize,
    const gfx::IntSize& aSecondSize) {
  RefPtr<TrackInfoRecordingDecoder> decoder = new TrackInfoRecordingDecoder();
  RefPtr<MockDecoderModule> pdm = new MockDecoderModule();
  ON_CALL(*pdm, CreateVideoDecoder)
      .WillByDefault([decoder](const CreateDecoderParams& aParams) {
        return do_AddRef(decoder);
      });
  PDMFactory::AutoForcePDM autoForcePDM(pdm);

  VideoInfo first(aFirstSize);
  first.mMimeType = aMimeType;
  first.mCrypto.mCryptoScheme = CryptoScheme::Cenc;
  VideoInfo second(aSecondSize);
  second.mMimeType = aMimeType;
  second.mCrypto.mCryptoScheme = CryptoScheme::Cenc;
  // Stream IDs as the demuxer would number the renditions.
  RefPtr<TrackInfoSharedPtr> firstInfo = new TrackInfoSharedPtr(first, 1);
  RefPtr<TrackInfoSharedPtr> secondInfo = new TrackInfoSharedPtr(second, 2);

  RefPtr<TaskQueue> taskQueue =
      TaskQueue::Create(GetMediaThreadPool(MediaThreadType::SUPERVISOR),
                        "TestMediaChangeMonitor");
  RefPtr<MediaDataDecoder> monitor =
      WaitForResolve(InvokeAsync(taskQueue, __func__, [&] {
        RefPtr<PDMFactory> factory = new PDMFactory();
        return factory->CreateDecoder(CreateDecoderParams(first));
      }));

  WaitForResolve(
      InvokeAsync(taskQueue, __func__, [&] { return monitor->Init(); }));
  for (const auto& [info, timeUs] :
       {std::pair{firstInfo, 0}, std::pair{firstInfo, 33333},
        std::pair{secondInfo, 66666}, std::pair{secondInfo, 100000}}) {
    RefPtr<MediaRawData> sample = CreateEncryptedSample(info, timeUs);
    WaitForResolve(InvokeAsync(taskQueue, __func__,
                               [&] { return monitor->Decode(sample); }));
  }
  WaitForResolve(
      InvokeAsync(taskQueue, __func__, [&] { return monitor->Shutdown(); }));
  return std::move(decoder->mDisplays);
}

void ExpectDisplaySizesFollowRenditions(const nsACString& aMimeType) {
  const gfx::IntSize firstSize(640, 360);
  const gfx::IntSize secondSize(1280, 720);
  const nsTArray<Maybe<gfx::IntSize>> displays =
      DecodeRenditionSwitch(aMimeType, firstSize, secondSize);
  const nsTArray<Maybe<gfx::IntSize>> expected = {
      Some(firstSize), Some(firstSize), Some(secondSize), Some(secondSize)};
  EXPECT_EQ(displays, expected);
}

}  // namespace

TEST(MediaChangeMonitor, EncryptedVP9RenditionSwitchUpdatesDisplay)
{
  ExpectDisplaySizesFollowRenditions("video/vp9"_ns);
}

TEST(MediaChangeMonitor, EncryptedAV1RenditionSwitchUpdatesDisplay)
{
  ExpectDisplaySizesFollowRenditions("video/av1"_ns);
}
