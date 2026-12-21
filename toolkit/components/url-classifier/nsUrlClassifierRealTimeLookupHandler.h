/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef nsUrlClassifierRealTimeLookupHandler_h_
#define nsUrlClassifierRealTimeLookupHandler_h_

#include "RealTimeRequestSimulator.h"
#include "mozilla/Atomics.h"
#include "mozilla/StaticPrefs_browser.h"
#include "mozilla/UniquePtr.h"
#include "nsIUrlClassifierDBService.h"
#include "nsString.h"
#include "nsUrlClassifierFeatureHolder.h"
#include "nsUrlClassifierHashCompleterBase.h"

class nsIPrincipal;
class nsIURI;

// This class is used to handle the real-time lookup for the SafeBrowsing
// real-time mode. It handles the lookup for the GlobalCache feature and
// determines whether to send the hash completion request or fallback to the
// local list lookup.

class nsUrlClassifierRealTimeLookupHandler final
    : public nsUrlClassifierHashCompleterBase,
      public nsIUrlClassifierLookupCallback {
 public:
  NS_DECL_ISUPPORTS_INHERITED
  NS_DECL_NSIURLCLASSIFIERLOOKUPCALLBACK

  nsUrlClassifierRealTimeLookupHandler(nsUrlClassifierDBService* aDBService,
                                       nsIUrlClassifierCallback* aCallback,
                                       bool aIsPrivate)
      : nsUrlClassifierHashCompleterBase(aDBService, aCallback),
        mDebugEnabled(RealTimeRequestSimulator::RealTimeDebugEnabled()),
        mSimulator(mozilla::StaticPrefs::
                           browser_safebrowsing_realTime_simulation_enabled()
                       ? RealTimeRequestSimulator::GetInstance()
                       : nullptr),
        mIsPrivate(aIsPrivate) {}

  nsresult StartRealTimeLookup(nsIPrincipal* aPrincipal);

 private:
  ~nsUrlClassifierRealTimeLookupHandler() = default;

  nsresult CreateFeatureHolders(nsIURI* aURI);

  nsresult HandleRealTimeLookupComplete(
      mozilla::UniquePtr<LookupResultArray>& aResults);
  nsresult HandleLocalListLookupComplete(
      mozilla::UniquePtr<LookupResultArray>& aResults);

  LookupResultArray* GetResultsForCompletion() override {
    return mLocalListResults.get();
  }

  // Feature holders for the real-time and local list lookups.
  RefPtr<nsUrlClassifierDBService::FeatureHolder> mRealTimeFeatureHolder;
  RefPtr<nsUrlClassifierDBService::FeatureHolder> mLocalListFeatureHolder;

  mozilla::UniquePtr<LookupResultArray> mLocalListResults;

  // Track if we have completed the real-time lookup.
  mozilla::Atomic<bool> mHasCompletedRealTimeLookup{false};
  nsCString mKey;

  // Cached debug pref value for off-main-thread access.
  mozilla::Atomic<bool> mDebugEnabled{false};

  // Simulator instance, obtained on main thread for use on background thread.
  RefPtr<RealTimeRequestSimulator> mSimulator;

  // Indicate if the lookup is for a private browsing session.
  bool mIsPrivate;
};

#endif  // nsUrlClassifierRealTimeLookupHandler_h_
