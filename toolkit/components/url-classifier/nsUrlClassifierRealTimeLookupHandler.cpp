/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "nsUrlClassifierRealTimeLookupHandler.h"

#include "mozilla/BasePrincipal.h"
#include "mozilla/Logging.h"
#include "mozilla/Services.h"
#include "mozilla/glean/UrlClassifierMetrics.h"
#include "mozilla/net/UrlClassifierFeatureFactory.h"
#include "nsIObserverService.h"
#include "nsIPrincipal.h"
#include "nsIURI.h"
#include "nsThreadUtils.h"
#include "nsUrlClassifierUtils.h"

using namespace mozilla;
using namespace mozilla::safebrowsing;

extern mozilla::LazyLogModule gUrlClassifierDbServiceLog;
#define LOG(args) \
  MOZ_LOG(gUrlClassifierDbServiceLog, mozilla::LogLevel::Debug, args)

NS_IMPL_ISUPPORTS_INHERITED(nsUrlClassifierRealTimeLookupHandler,
                            nsUrlClassifierHashCompleterBase,
                            nsIUrlClassifierLookupCallback)

nsresult nsUrlClassifierRealTimeLookupHandler::StartRealTimeLookup(
    nsIPrincipal* aPrincipal) {
  LOG(("nsUrlClassifierRealTimeLookupHandler::StartRealTimeLookup [%p]", this));
  NS_ENSURE_ARG_POINTER(aPrincipal);

  nsCOMPtr<nsIURI> uri;
  // Casting to BasePrincipal, as we can't get InnerMost URI otherwise
  auto* basePrincipal = BasePrincipal::Cast(aPrincipal);
  nsresult rv = basePrincipal->GetURI(getter_AddRefs(uri));
  NS_ENSURE_SUCCESS(rv, rv);
  NS_ENSURE_TRUE(uri, NS_ERROR_FAILURE);

  rv = CreateFeatureHolders(uri);
  if (NS_FAILED(rv)) {
    return rv;
  }

  nsUrlClassifierUtils* utilsService = nsUrlClassifierUtils::GetInstance();
  if (NS_WARN_IF(!utilsService)) {
    return NS_ERROR_FAILURE;
  }

  // Canonicalize the url
  rv = utilsService->GetKeyForURI(uri, mKey);
  NS_ENSURE_SUCCESS(rv, rv);

  // Start the async lookup for the real-time features. We skip the proxy here
  // because we want to control where the lookup result is handled. This will
  // allow us to handle the real-time lookup result and kick off the local list
  // lookup off the main thread.
  mDBService->LookupURIWithoutProxy(mKey, mRealTimeFeatureHolder, this);

  return NS_OK;
}

nsresult nsUrlClassifierRealTimeLookupHandler::CreateFeatureHolders(
    nsIURI* aURI) {
  LOG(("nsUrlClassifierRealTimeLookupHandler::CreateFeatureHolders [%p]",
       this));
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(!mRealTimeFeatureHolder && !mLocalListFeatureHolder);

  // Get the features that are used for the SafeBrowsing real-time mode.
  nsTArray<RefPtr<nsIUrlClassifierFeature>> realTimeFeatures;
  mozilla::net::UrlClassifierFeatureFactory::GetRealTimeProtectionFeatures(
      realTimeFeatures);

  // No real-time features found, bail out early.
  if (realTimeFeatures.IsEmpty()) {
    return NS_ERROR_NOT_AVAILABLE;
  }

  // Create the feature holder for the real-time features.
  mRealTimeFeatureHolder = nsUrlClassifierDBService::FeatureHolder::Create(
      aURI, realTimeFeatures, nsIUrlClassifierFeature::blocklist);
  if (NS_WARN_IF(!mRealTimeFeatureHolder)) {
    return NS_ERROR_FAILURE;
  }

  // Get the features that are used for the local list lookup.
  nsTArray<RefPtr<nsIUrlClassifierFeature>> localListFeatures;
  mozilla::net::UrlClassifierFeatureFactory::GetPhishingProtectionFeatures(
      localListFeatures);

  // No local list features found, bail out earlier.
  if (localListFeatures.IsEmpty()) {
    return NS_ERROR_NOT_AVAILABLE;
  }

  // Create the feature holder for the local list features.
  mLocalListFeatureHolder = nsUrlClassifierDBService::FeatureHolder::Create(
      aURI, localListFeatures, nsIUrlClassifierFeature::blocklist);
  if (NS_WARN_IF(!mLocalListFeatureHolder)) {
    return NS_ERROR_FAILURE;
  }

  return NS_OK;
}

nsresult nsUrlClassifierRealTimeLookupHandler::HandleRealTimeLookupComplete(
    UniquePtr<LookupResultArray>& aResults) {
  MOZ_ASSERT(!mHasCompletedRealTimeLookup);

  mHasCompletedRealTimeLookup = true;

  bool hasGlobalCacheHit = aResults && !aResults->IsEmpty();

  // Record Global Cache hit/miss telemetry.
  NS_DispatchToMainThread(NS_NewRunnableFunction(
      "nsUrlClassifierRealTimeLookupHandler::RecordGlobalCacheTelemetry",
      [hasGlobalCacheHit, isPrivate = mIsPrivate]() {
        const nsCString& etpCategory =
            RealTimeRequestSimulator::ContentBlockingCategory();
        if (!etpCategory.IsEmpty()) {
          nsAutoCString label;
          if (etpCategory.EqualsLiteral("standard") ||
              etpCategory.EqualsLiteral("strict") ||
              etpCategory.EqualsLiteral("custom")) {
            label = etpCategory;
          } else {
            label = "other"_ns;
          }
          label.Append('_');
          label.Append(isPrivate ? "private"_ns : "normal"_ns);

          if (hasGlobalCacheHit) {
            glean::urlclassifier::global_cache_hit.Get(label).Add(1);
          } else {
            glean::urlclassifier::global_cache_miss.Get(label).Add(1);
          }
        }
      }));

  // Notify observers about GlobalCache lookup result (for testing).
  if (mDebugEnabled) {
    NS_DispatchToMainThread(NS_NewRunnableFunction(
        "nsUrlClassifierRealTimeLookupHandler::NotifyGlobalCacheResult",
        [hasGlobalCacheHit]() {
          nsCOMPtr<nsIObserverService> observerService =
              mozilla::services::GetObserverService();
          if (observerService) {
            const char16_t* result = hasGlobalCacheHit ? u"hit" : u"miss";
            observerService->NotifyObservers(
                nullptr, "urlclassifier-globalcache-result", result);
          }
        }));
  }

  // Simulation: estimate real-time request traffic when GlobalCache misses.
  if (!hasGlobalCacheHit && mSimulator) {
    mSimulator->SimulateRealTimeRequest(mKey, mIsPrivate);
  }

  // ToDo(Bug 2010022): No results, we need to perform a real-time request. For
  // now, we will just continue with the local list lookup.

  // Continue with the local list lookup.
  mDBService->LookupURIWithoutProxy(mKey, mLocalListFeatureHolder, this);

  return NS_OK;
}

nsresult nsUrlClassifierRealTimeLookupHandler::HandleLocalListLookupComplete(
    UniquePtr<LookupResultArray>& aResults) {
  MOZ_ASSERT(mHasCompletedRealTimeLookup);

  // Dispatch the local list lookup handling to the main thread because we need
  // to handle the lookup result and start the hash completion request in the
  // main thread.
  NS_DispatchToMainThread(NS_NewRunnableFunction(
      "nsUrlClassifierRealTimeLookupHandler::HandleLocalListLookupComplete",
      [self = RefPtr{this}, results = std::move(aResults)]() mutable {
        self->mLocalListResults = std::move(results);

        if (self->mLocalListResults) {
          nsresult rv =
              self->RequestHashCompletions(self->mLocalListResults.get());
          if (NS_FAILED(rv)) {
            NS_WARNING("Failed to request hash completions");
            self->OnAllCompletionsFinished();
            return;
          }
        }

        if (self->mPendingCompletions == 0) {
          self->OnAllCompletionsFinished();
        }
      }));

  return NS_OK;
}

NS_IMETHODIMP
nsUrlClassifierRealTimeLookupHandler::LookupComplete(
    UniquePtr<LookupResultArray> aResults) {
  MOZ_ASSERT(!NS_IsMainThread());

  if (!mHasCompletedRealTimeLookup) {
    return HandleRealTimeLookupComplete(aResults);
  }

  return HandleLocalListLookupComplete(aResults);
}
