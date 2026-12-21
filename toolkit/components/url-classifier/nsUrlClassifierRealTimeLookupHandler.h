/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef nsUrlClassifierRealTimeLookupHandler_h_
#define nsUrlClassifierRealTimeLookupHandler_h_

#include "RealTimeRequestSimulator.h"
#include "RealTimeRequestUtils.h"
#include "V5FullHashCache.h"
#include "mozilla/Atomics.h"
#include "mozilla/StaticPrefs_browser.h"
#include "nsCOMPtr.h"
#include "nsIUrlClassifierDBService.h"
#include "nsString.h"
#include "nsUrlClassifierDBService.h"
#include "nsUrlClassifierFeatureHolder.h"

class nsIPrincipal;
class nsIURI;

// Runs the SafeBrowsing real-time check for one URL: the Global Cache lookup,
// the shared full hash cache, and the hashes.search requests. It reports an
// UNSAFE verdict through HandleResult() and always ends with one HandleEvent()
// on the main thread, with no tables for a SAFE or an UNSURE verdict.
class nsUrlClassifierRealTimeLookupHandler final
    : public nsIUrlClassifierLookupCallback {
 public:
  NS_DECL_THREADSAFE_ISUPPORTS
  NS_DECL_NSIURLCLASSIFIERLOOKUPCALLBACK

  nsUrlClassifierRealTimeLookupHandler(nsUrlClassifierDBService* aDBService,
                                       nsIUrlClassifierCallback* aCallback,
                                       bool aIsPrivate)
      : mDBService(aDBService),
        mCallback(aCallback),
        mDebugEnabled(RealTimeRequestSimulator::RealTimeDebugEnabled()),
        mSimulator(mozilla::StaticPrefs::
                           browser_safebrowsing_realTime_simulation_enabled()
                       ? RealTimeRequestSimulator::GetInstance()
                       : nullptr),
        mIsPrivate(aIsPrivate) {}

  // Returns NS_ERROR_NOT_AVAILABLE, and never calls the callback, when there
  // are no real-time or no local list features.
  nsresult StartRealTimeLookup(nsIPrincipal* aPrincipal);

 private:
  class BatchCallback;

  ~nsUrlClassifierRealTimeLookupHandler();

  nsresult InitFeatures(nsIURI* aURI);

  void SendRealTimeRequests(
      nsTArray<mozilla::safebrowsing::RealTimeRequestBatch>&& aBatches);
  void HandleBatchResponse(nsTArray<mozilla::safebrowsing::Prefix>&& aPrefixes,
                           const nsACString& aBody);
  void OnBatchFinished();

  bool HasEnabledMatch() const;

  void FinishOnMainThread();
  void Finish();

  RefPtr<nsUrlClassifierDBService> mDBService;
  nsCOMPtr<nsIUrlClassifierCallback> mCallback;

  RefPtr<nsUrlClassifierDBService::FeatureHolder> mRealTimeFeatureHolder;

  nsCString mKey;

  // The blocklist tables of the local list features.
  nsTArray<nsCString> mEnabledTables;
  nsCString mGlobalCacheTable;
  bool mRealTimeEligible = false;

  nsTArray<mozilla::safebrowsing::Completion> mUrlHashes;
  nsTArray<mozilla::safebrowsing::V5FullHash> mRealTimeMatches;
  uint32_t mPendingBatches = 0;

  // Cached debug pref value for off-main-thread access.
  mozilla::Atomic<bool> mDebugEnabled{false};

  // Simulator instance, obtained on main thread for use on background thread.
  RefPtr<RealTimeRequestSimulator> mSimulator;

  // Indicate if the lookup is for a private browsing session.
  bool mIsPrivate;
};

#endif  // nsUrlClassifierRealTimeLookupHandler_h_
