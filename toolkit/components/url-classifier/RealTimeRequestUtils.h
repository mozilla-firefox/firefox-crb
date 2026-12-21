/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef RealTimeRequestUtils_h_
#define RealTimeRequestUtils_h_

#include "Entries.h"
#include "V5FullHashCache.h"
#include "nsString.h"
#include "nsTArray.h"

namespace mozilla {
namespace safebrowsing {

// Appends the candidates that are one of 'aUrlHashes'.
void MatchFullHashes(const nsTArray<Completion>& aUrlHashes,
                     const nsTArray<V5FullHash>& aCandidates,
                     nsTArray<V5FullHash>& aMatches);

// Appends the enabled tables whose threat type is in 'aThreatTypes'.
void ThreatTypesToEnabledTables(uint32_t aThreatTypes,
                                const nsTArray<nsCString>& aEnabledTables,
                                nsTArray<nsCString>& aOut);

struct RealTimeRequestBatch {
  // Real prefixes, cached on success.
  nsTArray<Prefix> mPrefixes;
  // Never cached.
  nsTArray<Prefix> mNoise;
};

constexpr uint32_t kMaxRealTimePrefixesPerRequest = 30;

// The noise of a batch is derived from its real prefixes and aSalt.
void BuildRealTimeRequestBatches(const nsTArray<Prefix>& aPrefixes,
                                 uint32_t aNoiseCount, uint64_t aSalt,
                                 nsTArray<RealTimeRequestBatch>& aBatches);

// Uses a random salt generated once per process.
void BuildRealTimeRequestBatches(const nsTArray<Prefix>& aPrefixes,
                                 uint32_t aNoiseCount,
                                 nsTArray<RealTimeRequestBatch>& aBatches);

// False for loopback, private, link-local, shared and unspecified IP literals,
// and for hostnames without a known public suffix.
bool IsRealTimeEligibleHost(const nsACString& aHost);

}  // namespace safebrowsing
}  // namespace mozilla

#endif  // RealTimeRequestUtils_h_
