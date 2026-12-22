/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "gfxOTSUtils.h"
#include "gtest/gtest.h"

template <size_t MaxSize>
struct LimitedOTSAlloc : gfxOTSMozAlloc {
  void* Grow(void* aPtr, size_t aLength) {
    return aLength > MaxSize ? nullptr : gfxOTSMozAlloc::Grow(aPtr, aLength);
  }
};

TEST(OTSUtils, ExpandingMemoryStreamInitialAllocationFailure)
{
  const uint8_t data[128] = {1};
  gfxOTSExpandingMemoryStream<LimitedOTSAlloc<0>> stream(64);
  EXPECT_FALSE(stream.WriteRaw(data, sizeof(data)));
  EXPECT_EQ(0, stream.Tell());
}

TEST(OTSUtils, ExpandingMemoryStreamGrowthFailure)
{
  const uint8_t data[64] = {1, 2, 3};
  gfxOTSExpandingMemoryStream<LimitedOTSAlloc<64>> stream(64);
  EXPECT_TRUE(stream.WriteRaw(data, sizeof(data)));
  EXPECT_FALSE(stream.WriteRaw(data, 1));
  EXPECT_EQ(64, stream.Tell());

  void* result = stream.forget();
  EXPECT_EQ(0, memcmp(result, data, sizeof(data)));
  free(result);
}
