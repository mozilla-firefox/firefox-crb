/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "Common.h"
#include "RealTimeRequestUtils.h"
#include "nsPrintfCString.h"
#include "safebrowsing_v5.pb.h"

static constexpr uint32_t kMalwareBit = 1u << v5::MALWARE;
static constexpr uint32_t kUnwantedBit = 1u << v5::UNWANTED_SOFTWARE;

static Completion UrlHash(const char* aPlainText) {
  Completion hash;
  hash.FromPlaintext(nsDependentCString(aPlainText));
  return hash;
}

static Prefix UrlPrefix(const char* aPlainText) {
  Prefix prefix;
  prefix.FromPlaintext(nsDependentCString(aPlainText));
  return prefix;
}

static nsTArray<Prefix> MakePrefixes(uint32_t aCount, const char* aTag) {
  nsTArray<Prefix> prefixes;
  for (uint32_t i = 0; i < aCount; i++) {
    nsPrintfCString url("%s-%u.example.com/", aTag, i);
    prefixes.AppendElement(UrlPrefix(url.get()));
  }
  return prefixes;
}

static void ExpectNoiseDisjoint(const RealTimeRequestBatch& aBatch) {
  for (const Prefix& noise : aBatch.mNoise) {
    EXPECT_FALSE(aBatch.mPrefixes.Contains(noise));
    EXPECT_EQ(aBatch.mNoise.IndexOf(noise), aBatch.mNoise.LastIndexOf(noise));
  }
}

TEST(RealTimeRequestUtils, MatchFullHashes_KeepsUrlHashesOnly)
{
  Completion h = UrlHash("bad.example.com/");
  Completion other = UrlHash("other.example.com/");
  nsTArray<V5FullHash> matches;
  MatchFullHashes({h},
                  {V5FullHash{other, kMalwareBit}, V5FullHash{h, kUnwantedBit}},
                  matches);
  ASSERT_EQ(matches.Length(), 1u);
  EXPECT_TRUE(matches[0].mHash == h);
  EXPECT_EQ(matches[0].mThreatTypes, kUnwantedBit);
}

TEST(RealTimeRequestUtils, ThreatTypesToEnabledTables_KeepsAllEnabled)
{
  nsTArray<nsCString> enabled = {"goog-malware-proto"_ns,
                                 "test-google5-malware-proto"_ns,
                                 "goog-unwanted-proto"_ns};
  nsTArray<nsCString> tables;
  ThreatTypesToEnabledTables(kMalwareBit | kUnwantedBit, enabled, tables);
  EXPECT_EQ(tables, enabled);
}

TEST(RealTimeRequestUtils, ThreatTypesToEnabledTables_DropsDisabled)
{
  nsTArray<nsCString> enabled = {"goog-malware-proto"_ns,
                                 "goog-badbinurl-proto"_ns};
  nsTArray<nsCString> tables;
  ThreatTypesToEnabledTables(kMalwareBit | kUnwantedBit, enabled, tables);
  ASSERT_EQ(tables.Length(), 1u);
  EXPECT_EQ(tables[0], "goog-malware-proto"_ns);
}

TEST(RealTimeRequestUtils, ThreatTypesToEnabledTables_ZeroBits)
{
  nsTArray<nsCString> enabled = {"goog-malware-proto"_ns,
                                 "goog-unwanted-proto"_ns};
  nsTArray<nsCString> tables;
  ThreatTypesToEnabledTables(0, enabled, tables);
  EXPECT_TRUE(tables.IsEmpty());
}

TEST(RealTimeRequestUtils, Batches_Empty)
{
  nsTArray<RealTimeRequestBatch> batches;
  BuildRealTimeRequestBatches({}, 4, batches);
  EXPECT_TRUE(batches.IsEmpty());
}

TEST(RealTimeRequestUtils, Batches_SingleWithNoise)
{
  nsTArray<Prefix> prefixes = MakePrefixes(3, "single");
  nsTArray<RealTimeRequestBatch> batches;
  BuildRealTimeRequestBatches(prefixes, 4, batches);

  ASSERT_EQ(batches.Length(), 1u);
  EXPECT_EQ(batches[0].mPrefixes.Length(), 3u);
  for (const Prefix& prefix : prefixes) {
    EXPECT_TRUE(batches[0].mPrefixes.Contains(prefix));
  }
  EXPECT_EQ(batches[0].mNoise.Length(), 4u);
  ExpectNoiseDisjoint(batches[0]);
}

TEST(RealTimeRequestUtils, Batches_SplitAtCap)
{
  nsTArray<Prefix> prefixes = MakePrefixes(40, "split");
  nsTArray<RealTimeRequestBatch> batches;
  BuildRealTimeRequestBatches(prefixes, 4, batches);

  ASSERT_EQ(batches.Length(), 2u);
  nsTArray<Prefix> sent;
  for (const RealTimeRequestBatch& batch : batches) {
    EXPECT_LE(batch.mPrefixes.Length() + batch.mNoise.Length(),
              kMaxRealTimePrefixesPerRequest);
    EXPECT_EQ(batch.mNoise.Length(), 4u);
    ExpectNoiseDisjoint(batch);
    sent.AppendElements(batch.mPrefixes);
  }
  ASSERT_EQ(sent.Length(), prefixes.Length());
  for (const Prefix& prefix : prefixes) {
    EXPECT_TRUE(sent.Contains(prefix));
  }
}

TEST(RealTimeRequestUtils, Batches_NoiseClamped)
{
  nsTArray<RealTimeRequestBatch> batches;
  BuildRealTimeRequestBatches(MakePrefixes(2, "clamped"), 100, batches);

  ASSERT_EQ(batches.Length(), 2u);
  for (const RealTimeRequestBatch& batch : batches) {
    EXPECT_EQ(batch.mPrefixes.Length(), 1u);
    EXPECT_EQ(batch.mNoise.Length(), 29u);
    ExpectNoiseDisjoint(batch);
  }
}

TEST(RealTimeRequestUtils, Batches_NoiseDeterministic)
{
  nsTArray<Prefix> prefixes = MakePrefixes(3, "deterministic");
  nsTArray<Prefix> reversed = prefixes.Clone();
  reversed.Reverse();

  nsTArray<RealTimeRequestBatch> first;
  nsTArray<RealTimeRequestBatch> second;
  BuildRealTimeRequestBatches(prefixes, 4, first);
  BuildRealTimeRequestBatches(reversed, 4, second);
  ASSERT_EQ(first.Length(), 1u);
  ASSERT_EQ(second.Length(), 1u);
  EXPECT_EQ(first[0].mNoise, second[0].mNoise);

  nsTArray<RealTimeRequestBatch> different;
  BuildRealTimeRequestBatches(MakePrefixes(3, "different"), 4, different);
  ASSERT_EQ(different.Length(), 1u);
  EXPECT_NE(first[0].mNoise, different[0].mNoise);
}

TEST(RealTimeRequestUtils, Batches_NoiseDependsOnSalt)
{
  nsTArray<Prefix> prefixes = MakePrefixes(3, "salted");

  nsTArray<RealTimeRequestBatch> first;
  nsTArray<RealTimeRequestBatch> same;
  nsTArray<RealTimeRequestBatch> other;
  BuildRealTimeRequestBatches(prefixes, 4, 1, first);
  BuildRealTimeRequestBatches(prefixes, 4, 1, same);
  BuildRealTimeRequestBatches(prefixes, 4, 2, other);
  ASSERT_EQ(first.Length(), 1u);
  ASSERT_EQ(same.Length(), 1u);
  ASSERT_EQ(other.Length(), 1u);
  EXPECT_EQ(first[0].mPrefixes, other[0].mPrefixes);
  EXPECT_EQ(first[0].mNoise, same[0].mNoise);
  EXPECT_NE(first[0].mNoise, other[0].mNoise);
  ExpectNoiseDisjoint(other[0]);
}

TEST(RealTimeRequestUtils, Eligible_PublicHosts)
{
  for (const char* host : {"example.com", "sub.example.co.uk", "8.8.8.8",
                           "2001:4860:4860::8888"}) {
    EXPECT_TRUE(IsRealTimeEligibleHost(nsDependentCString(host))) << host;
  }
}

TEST(RealTimeRequestUtils, Eligible_NonPublicHosts)
{
  for (const char* host :
       {"localhost", "foo.localhost", "intranet", "printer.local",
        "host.internal", "mochi.test", "127.0.0.1", "10.1.2.3", "172.16.0.1",
        "192.168.1.1", "169.254.1.1", "100.64.0.1", "0.0.0.0", "::1", "fe80::1",
        "fd00::1"}) {
    EXPECT_FALSE(IsRealTimeEligibleHost(nsDependentCString(host))) << host;
  }
}
