/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "RealTimeRequestUtils.h"

#include <algorithm>

#include "mozilla/Components.h"
#include "mozilla/RandomNum.h"
#include "mozilla/Span.h"
#include "mozilla/net/DNS.h"
#include "nsIEffectiveTLDService.h"

namespace mozilla {
namespace safebrowsing {

void MatchFullHashes(const nsTArray<Completion>& aUrlHashes,
                     const nsTArray<V5FullHash>& aCandidates,
                     nsTArray<V5FullHash>& aMatches) {
  for (const V5FullHash& candidate : aCandidates) {
    if (aUrlHashes.Contains(candidate.mHash)) {
      aMatches.AppendElement(candidate);
    }
  }
}

void ThreatTypesToEnabledTables(uint32_t aThreatTypes,
                                const nsTArray<nsCString>& aEnabledTables,
                                nsTArray<nsCString>& aOut) {
  for (const nsCString& table : aEnabledTables) {
    if (aThreatTypes & ThreatTypeBitForTable(table)) {
      aOut.AppendElement(table);
    }
  }
}

static void GenerateNoise(const nsTArray<Prefix>& aSortedPrefixes,
                          uint32_t aCount, uint64_t aSalt,
                          nsTArray<Prefix>& aNoise) {
  nsAutoCString input(reinterpret_cast<const char*>(&aSalt), sizeof(aSalt));
  for (const Prefix& prefix : aSortedPrefixes) {
    input.Append(reinterpret_cast<const char*>(prefix.buf), PREFIX_SIZE);
  }
  size_t counterOffset = input.Length();

  for (uint32_t counter = 0; aNoise.Length() < aCount; counter++) {
    input.Truncate(counterOffset);
    input.Append(reinterpret_cast<const char*>(&counter), sizeof(counter));

    Prefix noise;
    noise.FromPlaintext(input);
    if (!aSortedPrefixes.Contains(noise) && !aNoise.Contains(noise)) {
      aNoise.AppendElement(noise);
    }
  }
}

void BuildRealTimeRequestBatches(const nsTArray<Prefix>& aPrefixes,
                                 uint32_t aNoiseCount, uint64_t aSalt,
                                 nsTArray<RealTimeRequestBatch>& aBatches) {
  uint32_t noiseCount =
      std::min(aNoiseCount, kMaxRealTimePrefixesPerRequest - 1);
  size_t realPerBatch = kMaxRealTimePrefixesPerRequest - noiseCount;

  nsTArray<Prefix> sorted = aPrefixes.Clone();
  sorted.Sort();

  for (size_t start = 0; start < sorted.Length(); start += realPerBatch) {
    RealTimeRequestBatch* batch = aBatches.AppendElement();
    batch->mPrefixes.AppendElements(Span(sorted).Subspan(
        start, std::min(realPerBatch, sorted.Length() - start)));
    GenerateNoise(batch->mPrefixes, noiseCount, aSalt, batch->mNoise);
  }
}

void BuildRealTimeRequestBatches(const nsTArray<Prefix>& aPrefixes,
                                 uint32_t aNoiseCount,
                                 nsTArray<RealTimeRequestBatch>& aBatches) {
  static const uint64_t sSalt = RandomUint64OrDie();
  BuildRealTimeRequestBatches(aPrefixes, aNoiseCount, sSalt, aBatches);
}

bool IsRealTimeEligibleHost(const nsACString& aHost) {
  net::NetAddr addr;
  if (NS_SUCCEEDED(addr.InitFromString(aHost))) {
    return !addr.IsLoopbackAddr() && !addr.IsIPAddrLocal() &&
           !addr.IsIPAddrShared();
  }

  nsCOMPtr<nsIEffectiveTLDService> etld = components::EffectiveTLD::Service();
  bool hasKnownSuffix = false;
  return etld &&
         NS_SUCCEEDED(
             etld->HasKnownPublicSuffixFromHost(aHost, &hasKnownSuffix)) &&
         hasKnownSuffix;
}

}  // namespace safebrowsing
}  // namespace mozilla
