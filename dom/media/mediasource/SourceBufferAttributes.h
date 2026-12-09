/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_SourceBufferAttributes_h_
#define mozilla_SourceBufferAttributes_h_

#include "TimeUnits.h"
#include "mozilla/DefineEnum.h"
#include "mozilla/Maybe.h"
#include "mozilla/Variant.h"
#include "mozilla/dom/SourceBufferBinding.h"

namespace mozilla {

class SourceBufferAttributes {
 public:
  // Current state as per Segment Parser Loop Algorithm
  // http://w3c.github.io/media-source/index.html#sourcebuffer-segment-parser-loop
  MOZ_DEFINE_ENUM_CLASS_WITH_TOSTRING_AT_CLASS_SCOPE(AppendState,
                                                     (WAITING_FOR_SEGMENT,
                                                      PARSING_INIT_SEGMENT,
                                                      PARSING_MEDIA_SEGMENT));

  explicit SourceBufferAttributes(bool aGenerateTimestamp)
      : mGenerateTimestamps(aGenerateTimestamp),
        mAppendWindowStart(0),
        mAppendWindowEnd(PositiveInfinity<double>()),
        mAppendMode(dom::SourceBufferAppendMode::Segments),
        mTimestampOffset(media::TimeUnit::Zero()),
        mGroupEndTimestamp(media::TimeUnit::Zero()),
        mAppendState(AppendState::WAITING_FOR_SEGMENT) {}

  SourceBufferAttributes(const SourceBufferAttributes& aOther) = default;

  SourceBufferAttributes() = delete;

  double GetAppendWindowStart() const { return mAppendWindowStart; }

  double GetAppendWindowEnd() const { return mAppendWindowEnd; }

  void SetAppendWindowStart(double aWindowStart) {
    mAppendWindowStart = aWindowStart;
  }

  void SetAppendWindowEnd(double aWindowEnd) { mAppendWindowEnd = aWindowEnd; }

  // A timestamp set by script stays in seconds until it is converted to the
  // time base of the coded frames, so that it is not limited to the range of
  // another time base.
  using Timestamp = Variant<media::TimeUnit, double>;

  double GetApparentTimestampOffset() const {
    return InSeconds(mTimestampOffset);
  }

  void SetApparentTimestampOffset(double aTimestampOffset) {
    mTimestampOffset = AsVariant(aTimestampOffset);
  }

  const Timestamp& GetTimestampOffset() const { return mTimestampOffset; }

  // Returns timestampOffset in the time base of aBaseOf.
  media::TimeUnit GetTimestampOffset(const media::TimeUnit& aBaseOf) const {
    return InBaseOf(mTimestampOffset, aBaseOf);
  }

  void SetTimestampOffset(const media::TimeUnit& aTimestampOffset) {
    mTimestampOffset = AsVariant(aTimestampOffset);
  }

  dom::SourceBufferAppendMode GetAppendMode() const { return mAppendMode; }

  void SetAppendMode(dom::SourceBufferAppendMode aAppendMode) {
    mAppendMode = aAppendMode;
  }

  void SetGroupStartTimestamp(const Timestamp& aGroupStartTimestamp) {
    mGroupStartTimestamp = Some(aGroupStartTimestamp);
  }

  double GetApparentGroupStartTimestamp() const {
    return InSeconds(mGroupStartTimestamp.ref());
  }

  // Returns the group start timestamp in the time base of aBaseOf.
  media::TimeUnit GetGroupStartTimestamp(const media::TimeUnit& aBaseOf) const {
    return InBaseOf(mGroupStartTimestamp.ref(), aBaseOf);
  }

  bool HaveGroupStartTimestamp() const { return mGroupStartTimestamp.isSome(); }

  void ResetGroupStartTimestamp() { mGroupStartTimestamp.reset(); }

  void RestartGroupStartTimestamp() {
    mGroupStartTimestamp = Some(mGroupEndTimestamp);
  }

  const Timestamp& GetGroupEndTimestamp() const { return mGroupEndTimestamp; }

  double GetApparentGroupEndTimestamp() const {
    return InSeconds(mGroupEndTimestamp);
  }

  void SetGroupEndTimestamp(const media::TimeUnit& aGroupEndTimestamp) {
    mGroupEndTimestamp = AsVariant(aGroupEndTimestamp);
  }

  void SetGroupEndTimestampToGroupStart() {
    mGroupEndTimestamp = mGroupStartTimestamp.ref();
  }

  AppendState GetAppendState() const { return mAppendState; }

  void SetAppendState(AppendState aState) { mAppendState = aState; }

  // mGenerateTimestamp isn't mutable once the source buffer has been
  // constructed
  bool mGenerateTimestamps;

  SourceBufferAttributes& operator=(const SourceBufferAttributes& aOther) =
      default;

 private:
  static double InSeconds(const Timestamp& aTimestamp) {
    return aTimestamp.match(
        [](const media::TimeUnit& aTime) { return aTime.ToSeconds(); },
        [](double aSeconds) { return aSeconds; });
  }

  static media::TimeUnit InBaseOf(const Timestamp& aTimestamp,
                                  const media::TimeUnit& aBaseOf) {
    return aTimestamp.match(
        [&](const media::TimeUnit& aTime) { return aTime.ToBase(aBaseOf); },
        [&](double aSeconds) {
          return media::TimeUnit::FromSecondsWithBaseOf(aSeconds, aBaseOf);
        });
  }

  double mAppendWindowStart;
  double mAppendWindowEnd;
  dom::SourceBufferAppendMode mAppendMode;
  Timestamp mTimestampOffset;
  Maybe<Timestamp> mGroupStartTimestamp;
  Timestamp mGroupEndTimestamp;
  // The current append state as per
  // https://w3c.github.io/media-source/#sourcebuffer-append-state
  AppendState mAppendState;
};

}  // end namespace mozilla

#endif /* mozilla_SourceBufferAttributes_h_ */
