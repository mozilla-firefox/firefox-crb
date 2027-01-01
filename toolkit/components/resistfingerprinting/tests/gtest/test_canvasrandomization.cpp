/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

#include "gtest/gtest.h"
#include "mozilla/Preferences.h"
#include "mozilla/SSE.h"
#include "mozilla/gfx/Types.h"
#include "mozilla/net/CookieJarSettings.h"
#include "nsICookieJarSettings.h"
#include "nsRFPService.h"
#include "nsTArray.h"

using namespace mozilla;

namespace {

constexpr uint32_t kWidth = 32;
constexpr uint32_t kHeight = 32;
constexpr uint32_t kBytesPerPixel = 4;
constexpr uint32_t kMaxNoiseDelta = 3;
constexpr uint32_t kSipHashThreshold = 2500;
const char* const kUseSipHashPref =
    "privacy.resistFingerprinting.randomization.canvas.use_siphash";

nsTArray<uint8_t> MakeKey(uint8_t aSeed) {
  nsTArray<uint8_t> key;
  for (uint32_t i = 0; i < 32; ++i) {
    key.AppendElement(static_cast<uint8_t>(aSeed * 31 + i * 7 + 1));
  }
  return key;
}

already_AddRefed<nsICookieJarSettings> MakeSettings(
    const nsTArray<uint8_t>* aKey) {
  nsCOMPtr<nsICookieJarSettings> settings = net::CookieJarSettings::Create(
      net::CookieJarSettings::eRegular, /* aShouldResistFingerprinting */ true);
  if (aKey) {
    net::CookieJarSettings::Cast(settings)->SetFingerprintingRandomizationKey(
        *aKey);
  }
  return settings.forget();
}

already_AddRefed<nsICookieJarSettings> MakeSettings(uint8_t aKeySeed) {
  nsTArray<uint8_t> key = MakeKey(aKeySeed);
  return MakeSettings(&key);
}

nsTArray<uint8_t> MakeData(uint32_t aSize, uint8_t aSeed = 0) {
  nsTArray<uint8_t> data;
  data.SetLength(aSize);
  for (uint32_t i = 0; i < aSize; ++i) {
    data[i] =
        static_cast<uint8_t>((i * 37 + (i >> 5) * 11 + aSeed * 101) ^ (i >> 3));
  }
  return data;
}

uint32_t CountChanged(const nsTArray<uint8_t>& aA,
                      const nsTArray<uint8_t>& aB) {
  uint32_t changed = 0;
  for (size_t i = 0; i < aA.Length(); ++i) {
    if (aA[i] != aB[i]) {
      ++changed;
    }
  }
  return changed;
}

nsTArray<uint8_t> NoiseMask(const nsTArray<uint8_t>& aOriginal,
                            const nsTArray<uint8_t>& aRandomized) {
  nsTArray<uint8_t> mask;
  for (size_t i = 0; i < aOriginal.Length(); ++i) {
    mask.AppendElement(aOriginal[i] ^ aRandomized[i]);
  }
  return mask;
}

void ExpectBounded(const nsTArray<uint8_t>& aOriginal,
                   const nsTArray<uint8_t>& aRandomized) {
  ASSERT_EQ(aOriginal.Length(), aRandomized.Length());
  for (size_t i = 0; i < aOriginal.Length(); ++i) {
    EXPECT_LE(std::abs(int(aOriginal[i]) - int(aRandomized[i])),
              int(kMaxNoiseDelta))
        << "byte " << i;
    // Only bits 0 and 1 are ever XORed.
    EXPECT_EQ((aOriginal[i] ^ aRandomized[i]) & ~0x3, 0) << "byte " << i;
  }
}

nsTArray<uint8_t> RandomizedPixels(nsICookieJarSettings* aSettings,
                                   const nsTArray<uint8_t>& aData,
                                   gfx::SurfaceFormat aFormat,
                                   nsresult* aRv = nullptr) {
  nsTArray<uint8_t> out = aData.Clone();
  uint32_t pixels = aData.Length() / kBytesPerPixel;
  nsresult rv = nsRFPService::RandomizePixels(aSettings, out.Elements(), pixels,
                                              1, out.Length(), aFormat);
  if (aRv) {
    *aRv = rv;
  }
  return out;
}

nsTArray<uint8_t> RandomizedElements(nsICookieJarSettings* aSettings,
                                     const nsTArray<uint8_t>& aData,
                                     uint8_t aElementsPerGroup,
                                     uint8_t aBytesPerElement,
                                     uint8_t aElementOffset,
                                     bool aSkipLastElement) {
  nsTArray<uint8_t> out = aData.Clone();
  EXPECT_EQ(NS_OK,
            nsRFPService::RandomizeElements(
                aSettings, out.Elements(), out.Length(), aElementsPerGroup,
                aBytesPerElement, aElementOffset, aSkipLastElement));
  return out;
}

class AutoSipHashPref {
 public:
  explicit AutoSipHashPref(bool aValue)
      : mHadUserValue(Preferences::HasUserValue(kUseSipHashPref)),
        mOld(Preferences::GetBool(kUseSipHashPref, false)) {
    Preferences::SetBool(kUseSipHashPref, aValue);
  }
  ~AutoSipHashPref() {
    if (mHadUserValue) {
      Preferences::SetBool(kUseSipHashPref, mOld);
    } else {
      Preferences::ClearUser(kUseSipHashPref);
    }
  }

 private:
  bool mHadUserValue;
  bool mOld;
};

}  // namespace

TEST(ResistFingerprinting, CanvasRandomization_NoiseIsBounded)
{
  nsCOMPtr<nsICookieJarSettings> settings = MakeSettings(1);
  nsTArray<uint8_t> data = MakeData(kWidth * kHeight * kBytesPerPixel);

  for (auto format :
       {gfx::SurfaceFormat::B8G8R8A8, gfx::SurfaceFormat::A8R8G8B8}) {
    nsresult rv = NS_ERROR_FAILURE;
    nsTArray<uint8_t> out = RandomizedPixels(settings, data, format, &rv);
    EXPECT_EQ(NS_OK, rv);
    ExpectBounded(data, out);
    EXPECT_GE(CountChanged(data, out), 1u);
  }
}

TEST(ResistFingerprinting, CanvasRandomization_AlphaNeverChanged)
{
  nsTArray<uint8_t> data = MakeData(kWidth * kHeight * kBytesPerPixel);

  struct Case {
    gfx::SurfaceFormat mFormat;
    uint32_t mAlphaIndex;
  };
  for (const Case& c : {Case{gfx::SurfaceFormat::B8G8R8A8, 3},
                        Case{gfx::SurfaceFormat::A8R8G8B8, 0}}) {
    for (uint8_t seed = 0; seed < 16; ++seed) {
      nsCOMPtr<nsICookieJarSettings> settings = MakeSettings(seed);
      nsTArray<uint8_t> out = RandomizedPixels(settings, data, c.mFormat);
      EXPECT_GE(CountChanged(data, out), 1u);
      for (uint32_t i = c.mAlphaIndex; i < data.Length(); i += kBytesPerPixel) {
        ASSERT_EQ(data[i], out[i])
            << "alpha byte " << i << " key " << int(seed);
      }
    }
  }
}

TEST(ResistFingerprinting, CanvasRandomization_SingleElementGroupsAnyByte)
{
  nsTArray<uint8_t> data = MakeData(kWidth * kHeight * kBytesPerPixel);

  // aSkipLastElement has no effect when there is only one element per group.
  for (uint8_t seed = 0; seed < 16; ++seed) {
    nsCOMPtr<nsICookieJarSettings> settings = MakeSettings(seed);
    EXPECT_EQ(RandomizedElements(settings, data, 1, 1, 0, false),
              RandomizedElements(settings, data, 1, 1, 0, true))
        << "key " << int(seed);
  }
  for (bool skipLast : {false, true}) {
    bool changedPosition[kBytesPerPixel] = {};
    for (uint8_t seed = 0; seed < 16; ++seed) {
      nsCOMPtr<nsICookieJarSettings> settings = MakeSettings(seed);
      nsTArray<uint8_t> out =
          RandomizedElements(settings, data, 1, 1, 0, skipLast);
      ExpectBounded(data, out);
      EXPECT_GE(CountChanged(data, out), 1u);
      for (size_t i = 0; i < data.Length(); ++i) {
        if (data[i] != out[i]) {
          changedPosition[i % kBytesPerPixel] = true;
        }
      }
    }
    for (bool changed : changedPosition) {
      EXPECT_TRUE(changed);
    }
  }

  // Multi-byte elements (e.g. floats) only get their first byte changed.
  constexpr uint8_t kElemSize = 4;
  for (uint8_t seed = 0; seed < 16; ++seed) {
    nsCOMPtr<nsICookieJarSettings> settings = MakeSettings(seed);
    nsTArray<uint8_t> out =
        RandomizedElements(settings, data, 1, kElemSize, 0, false);
    ExpectBounded(data, out);
    EXPECT_GE(CountChanged(data, out), 1u);
    for (size_t i = 0; i < data.Length(); ++i) {
      if (i % kElemSize != 0) {
        ASSERT_EQ(data[i], out[i]) << "byte " << i;
      }
    }
  }
}

TEST(ResistFingerprinting, CanvasRandomization_EarlyReturnsLeaveDataUnchanged)
{
  nsCOMPtr<nsICookieJarSettings> settings = MakeSettings(1);
  nsresult rv;

  const nsTArray<uint8_t> pixel = {10, 20, 30, 40};
  nsTArray<uint8_t> uniform;
  for (uint32_t i = 0; i < kWidth * kHeight; ++i) {
    uniform.AppendElements(pixel);
  }
  EXPECT_EQ(uniform, RandomizedPixels(settings, uniform,
                                      gfx::SurfaceFormat::B8G8R8A8, &rv));
  EXPECT_EQ(NS_OK, rv);

  nsTArray<uint8_t> data = MakeData(kWidth * kHeight * kBytesPerPixel);
  EXPECT_EQ(data,
            RandomizedPixels(nullptr, data, gfx::SurfaceFormat::B8G8R8A8, &rv));
  EXPECT_EQ(NS_OK, rv);

  nsCOMPtr<nsICookieJarSettings> noKey = MakeSettings(nullptr);
  EXPECT_EQ(data,
            RandomizedPixels(noKey, data, gfx::SurfaceFormat::B8G8R8A8, &rv));
  EXPECT_EQ(NS_ERROR_FAILURE, rv);
}

TEST(ResistFingerprinting, CanvasRandomization_OneRowBufferIsRandomized)
{
  nsCOMPtr<nsICookieJarSettings> settings = MakeSettings(1);

  nsTArray<uint8_t> twoPixels = {10, 20, 30, 255, 11, 21, 31, 255};
  nsTArray<uint8_t> out =
      RandomizedPixels(settings, twoPixels, gfx::SurfaceFormat::B8G8R8A8);
  ExpectBounded(twoPixels, out);
  EXPECT_GE(CountChanged(twoPixels, out), 1u);

  nsTArray<uint8_t> row = MakeData(64 * kBytesPerPixel);
  nsTArray<uint8_t> rowOut =
      RandomizedPixels(settings, row, gfx::SurfaceFormat::B8G8R8A8);
  ExpectBounded(row, rowOut);
  EXPECT_GE(CountChanged(row, rowOut), 1u);
}

TEST(ResistFingerprinting, CanvasRandomization_Deterministic)
{
  nsTArray<uint8_t> data = MakeData(kWidth * kHeight * kBytesPerPixel);
  nsTArray<uint8_t> other = MakeData(kWidth * kHeight * kBytesPerPixel, 1);
  ASSERT_NE(data, other);

  nsCOMPtr<nsICookieJarSettings> settings = MakeSettings(1);
  nsCOMPtr<nsICookieJarSettings> sameKey = MakeSettings(1);
  nsCOMPtr<nsICookieJarSettings> otherKey = MakeSettings(2);

  const auto fmt = gfx::SurfaceFormat::B8G8R8A8;
  nsTArray<uint8_t> out = RandomizedPixels(settings, data, fmt);
  EXPECT_EQ(out, RandomizedPixels(settings, data, fmt));
  EXPECT_EQ(out, RandomizedPixels(sameKey, data, fmt));

  nsTArray<uint8_t> otherOut = RandomizedPixels(settings, other, fmt);
  EXPECT_NE(NoiseMask(data, out), NoiseMask(other, otherOut));

  EXPECT_NE(out, RandomizedPixels(otherKey, data, fmt));
}

TEST(ResistFingerprinting, CanvasRandomization_KeyDerivationPaths)
{
  nsCOMPtr<nsICookieJarSettings> settings = MakeSettings(1);
  nsCOMPtr<nsICookieJarSettings> otherKey = MakeSettings(2);

  auto checkRandomized = [&](const nsTArray<uint8_t>& aData) {
    nsTArray<uint8_t> out = RandomizedElements(settings, aData, 1, 1, 0, false);
    ExpectBounded(aData, out);
    EXPECT_GE(CountChanged(aData, out), 1u);
    EXPECT_EQ(out, RandomizedElements(settings, aData, 1, 1, 0, false));
    EXPECT_NE(out, RandomizedElements(otherKey, aData, 1, 1, 0, false));
    return out;
  };

  nsTArray<uint8_t> small = MakeData(kSipHashThreshold - 1);
  nsTArray<uint8_t> large = MakeData(kSipHashThreshold);

  nsTArray<uint8_t> smallDefault, largeDefault;
  {
    AutoSipHashPref pref(false);
    smallDefault = checkRandomized(small);
    largeDefault = checkRandomized(large);
  }

  nsTArray<uint8_t> smallSipHash, largeSipHash;
  {
    AutoSipHashPref pref(true);
    smallSipHash = checkRandomized(small);
    largeSipHash = checkRandomized(large);
  }

  // Below the threshold the pref is irrelevant: SipHash is always used.
  EXPECT_EQ(smallDefault, smallSipHash);
  if (mozilla::supports_sha()) {
    EXPECT_NE(largeDefault, largeSipHash);
  } else {
    EXPECT_EQ(largeDefault, largeSipHash);
  }
}

TEST(ResistFingerprinting, CanvasRandomization_ChangedByteCountIsBounded)
{
  nsTArray<uint8_t> data = MakeData(kWidth * kHeight * kBytesPerPixel);
  nsTArray<uint8_t> small = MakeData(kSipHashThreshold - 100);

  for (uint32_t seed = 0; seed < 64; ++seed) {
    nsCOMPtr<nsICookieJarSettings> settings = MakeSettings(uint8_t(seed));
    for (const nsTArray<uint8_t>* input : {&data, &small}) {
      nsTArray<uint8_t> out =
          RandomizedPixels(settings, *input, gfx::SurfaceFormat::B8G8R8A8);
      uint32_t changed = CountChanged(*input, out);
      EXPECT_GE(changed, 1u) << "key " << int(seed);
      EXPECT_LE(changed, 255u) << "key " << int(seed);
    }
  }
}
