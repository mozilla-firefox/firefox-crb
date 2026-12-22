/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "grid/Placement.h"

#include "nsTArray.h"

namespace mozilla::detail {

void LineRange::ResolveAutoPosition(uint32_t aStart, uint32_t aClampMaxLine) {
  MOZ_ASSERT(IsAuto(), "Why call me?");
  mStart = aStart;
  mEnd += aStart;
  // Clamp to aClampMaxLine, which is where kMaxLine is in the explicit
  // grid in a non-subgrid axis; this implements clamping per
  // https://drafts.csswg.org/css-grid-2/#overlarge-grids
  // In a subgrid axis it's the end of the grid in that axis.
  if (MOZ_UNLIKELY(mStart >= aClampMaxLine)) {
    mEnd = aClampMaxLine;
    mStart = mEnd - 1;
  } else if (MOZ_UNLIKELY(mEnd > aClampMaxLine)) {
    mEnd = aClampMaxLine;
  }
}

void LineRange::AdjustForRemovedTracks(
    const nsTArray<uint32_t>& aNumRemovedTracks) {
  MOZ_ASSERT(mStart != kAutoLine, "invalid resolved line for a grid item");
  MOZ_ASSERT(mEnd != kAutoLine, "invalid resolved line for a grid item");
  uint32_t numRemovedTracks = aNumRemovedTracks[mStart];
  MOZ_ASSERT(numRemovedTracks == aNumRemovedTracks[mEnd],
             "tracks that a grid item spans can't be removed");
  mStart -= numRemovedTracks;
  mEnd -= numRemovedTracks;
}

void LineRange::AdjustAbsPosForRemovedTracks(
    const nsTArray<uint32_t>& aNumRemovedTracks) {
  if (mStart != kAutoLine) {
    mStart -= aNumRemovedTracks[mStart];
  }
  if (mEnd != kAutoLine) {
    MOZ_ASSERT(mStart == kAutoLine || mEnd > mStart, "invalid line range");
    mEnd -= aNumRemovedTracks[mEnd];
  }
}

}  // namespace mozilla::detail
