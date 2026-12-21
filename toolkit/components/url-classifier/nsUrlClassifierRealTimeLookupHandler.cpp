/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "nsUrlClassifierRealTimeLookupHandler.h"

#include "LookupCache.h"
#include "mozilla/BasePrincipal.h"
#include "mozilla/Logging.h"
#include "mozilla/Services.h"
#include "mozilla/glean/UrlClassifierMetrics.h"
#include "mozilla/net/UrlClassifierFeatureFactory.h"
#include "nsIObserverService.h"
#include "nsIPrincipal.h"
#include "nsIURI.h"
#include "nsIUrlClassifierHashCompleter.h"
#include "nsIUrlListManager.h"
#include "nsNetUtil.h"
#include "nsProxyRelease.h"
#include "nsReadableUtils.h"
#include "nsServiceManagerUtils.h"
#include "nsThreadUtils.h"
#include "nsUrlClassifierUtils.h"

using namespace mozilla;
using namespace mozilla::safebrowsing;

extern mozilla::LazyLogModule gUrlClassifierDbServiceLog;
#define LOG(args) \
  MOZ_LOG(gUrlClassifierDbServiceLog, mozilla::LogLevel::Debug, args)

class nsUrlClassifierRealTimeLookupHandler::BatchCallback final
    : public nsIUrlClassifierHashCompleterCallback {
 public:
  NS_DECL_ISUPPORTS
  NS_DECL_NSIURLCLASSIFIERHASHCOMPLETERCALLBACK

  BatchCallback(nsUrlClassifierRealTimeLookupHandler* aHandler,
                nsTArray<Prefix>&& aPrefixes)
      : mHandler(aHandler), mPrefixes(std::move(aPrefixes)) {}

 private:
  ~BatchCallback() = default;

  RefPtr<nsUrlClassifierRealTimeLookupHandler> mHandler;
  // The batch's real prefixes, without the noise.
  nsTArray<Prefix> mPrefixes;
};

NS_IMPL_ISUPPORTS(nsUrlClassifierRealTimeLookupHandler::BatchCallback,
                  nsIUrlClassifierHashCompleterCallback)

NS_IMETHODIMP
nsUrlClassifierRealTimeLookupHandler::BatchCallback::CompletionV2(
    const nsACString& aCompleteHash, const nsACString& aTableName,
    uint32_t aChunkId) {
  MOZ_ASSERT_UNREACHABLE("completeViaOHTTP() never calls completionV2()");
  return NS_ERROR_NOT_IMPLEMENTED;
}

NS_IMETHODIMP
nsUrlClassifierRealTimeLookupHandler::BatchCallback::CompletionV4(
    const nsACString& aPartialHash, const nsACString& aTableName,
    uint32_t aNegativeCacheDuration, nsIArray* aFullHashes) {
  MOZ_ASSERT_UNREACHABLE("completeViaOHTTP() never calls completionV4()");
  return NS_ERROR_NOT_IMPLEMENTED;
}

NS_IMETHODIMP
nsUrlClassifierRealTimeLookupHandler::BatchCallback::CompletionV5(
    const nsACString& aPartialHash, const nsACString& aTableName,
    const nsACString& aResponseBody) {
  if (mHandler) {
    mHandler->HandleBatchResponse(std::move(mPrefixes), aResponseBody);
  }
  return NS_OK;
}

NS_IMETHODIMP
nsUrlClassifierRealTimeLookupHandler::BatchCallback::CompletionFinished(
    nsresult aStatus) {
  if (RefPtr<nsUrlClassifierRealTimeLookupHandler> handler =
          mHandler.forget()) {
    handler->OnBatchFinished();
  }
  return NS_OK;
}

NS_IMPL_ISUPPORTS(nsUrlClassifierRealTimeLookupHandler,
                  nsIUrlClassifierLookupCallback)

nsUrlClassifierRealTimeLookupHandler::~nsUrlClassifierRealTimeLookupHandler() {
  NS_ReleaseOnMainThread("nsUrlClassifierRealTimeLookupHandler::mCallback",
                         mCallback.forget());
}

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

  rv = InitFeatures(uri);
  if (NS_FAILED(rv)) {
    return rv;
  }

  uri = NS_GetInnermostURI(uri);
  NS_ENSURE_TRUE(uri, NS_ERROR_FAILURE);

  nsAutoCString host;
  mRealTimeEligible =
      NS_SUCCEEDED(uri->GetAsciiHost(host)) && IsRealTimeEligibleHost(host);

  nsUrlClassifierUtils* utilsService = nsUrlClassifierUtils::GetInstance();
  if (NS_WARN_IF(!utilsService)) {
    return NS_ERROR_FAILURE;
  }

  // Canonicalize the url
  rv = utilsService->GetKeyForURI(uri, mKey);
  NS_ENSURE_SUCCESS(rv, rv);

  // Start the async lookup for the real-time features. We skip the proxy here
  // because we want to handle the lookup result off the main thread, where the
  // full hash cache lives.
  return mDBService->LookupURIWithoutProxy(mKey, mRealTimeFeatureHolder, this);
}

nsresult nsUrlClassifierRealTimeLookupHandler::InitFeatures(nsIURI* aURI) {
  LOG(("nsUrlClassifierRealTimeLookupHandler::InitFeatures [%p]", this));
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(!mRealTimeFeatureHolder);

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

  nsTArray<RefPtr<nsIUrlClassifierFeature>> localListFeatures;
  mozilla::net::UrlClassifierFeatureFactory::GetPhishingProtectionFeatures(
      localListFeatures);

  // No local list features found, bail out earlier.
  if (localListFeatures.IsEmpty()) {
    return NS_ERROR_NOT_AVAILABLE;
  }

  for (nsIUrlClassifierFeature* feature : localListFeatures) {
    nsTArray<nsCString> tables;
    nsresult rv =
        feature->GetTables(nsIUrlClassifierFeature::blocklist, tables);
    NS_ENSURE_SUCCESS(rv, rv);

    for (const nsCString& table : tables) {
      if (!mEnabledTables.Contains(table)) {
        mEnabledTables.AppendElement(table);
      }
    }
  }

  nsTArray<nsCString> realTimeTables;
  mRealTimeFeatureHolder->GetTableNames(realTimeTables);
  if (!realTimeTables.IsEmpty()) {
    mGlobalCacheTable = realTimeTables[0];
  }

  return NS_OK;
}

NS_IMETHODIMP
nsUrlClassifierRealTimeLookupHandler::LookupComplete(
    UniquePtr<LookupResultArray> aResults) {
  MOZ_ASSERT(!NS_IsMainThread());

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

  RefPtr<V5FullHashCache> cache;
  if (!aResults || hasGlobalCacheHit || !mRealTimeEligible ||
      !mDBService->IsTableActive(mGlobalCacheTable) ||
      !(cache = mDBService->GetV5FullHashCache())) {
    FinishOnMainThread();
    return NS_OK;
  }

  nsTArray<nsCString> fragments;
  LookupCache::GetLookupFragments(mKey, &fragments);
  for (const nsCString& fragment : fragments) {
    Completion hash;
    hash.FromPlaintext(fragment);
    mUrlHashes.AppendElement(hash);
  }

  nsTArray<Prefix> prefixesToSend;
  cache->CheckRealTime(mUrlHashes, mRealTimeMatches, prefixesToSend);

  if (prefixesToSend.IsEmpty() || HasEnabledMatch()) {
    FinishOnMainThread();
    return NS_OK;
  }

  nsTArray<RealTimeRequestBatch> batches;
  BuildRealTimeRequestBatches(
      prefixesToSend,
      StaticPrefs::browser_safebrowsing_realTime_noiseEntryCount(), batches);

  nsresult rv = NS_DispatchToMainThread(NS_NewRunnableFunction(
      "nsUrlClassifierRealTimeLookupHandler::SendRealTimeRequests",
      [self = RefPtr{this}, batches = std::move(batches)]() mutable {
        self->SendRealTimeRequests(std::move(batches));
      }));
  if (NS_FAILED(rv)) {
    FinishOnMainThread();
  }

  return NS_OK;
}

void nsUrlClassifierRealTimeLookupHandler::SendRealTimeRequests(
    nsTArray<RealTimeRequestBatch>&& aBatches) {
  MOZ_ASSERT(NS_IsMainThread());

  nsCOMPtr<nsIUrlClassifierHashCompleter> completer =
      do_GetService("@mozilla.org/url-classifier/hashcompleter;1");
  nsCOMPtr<nsIUrlListManager> listManager =
      do_GetService("@mozilla.org/url-classifier/listmanager;1");
  nsAutoCString gethashUrl;
  if (!completer || !listManager ||
      NS_FAILED(listManager->GetGethashUrl(mGlobalCacheTable, gethashUrl)) ||
      gethashUrl.IsEmpty()) {
    Finish();
    return;
  }

  mPendingBatches = aBatches.Length();
  for (RealTimeRequestBatch& batch : aBatches) {
    nsTArray<nsCString> prefixes;
    for (const nsTArray<Prefix>* sent : {&batch.mPrefixes, &batch.mNoise}) {
      for (const Prefix& prefix : *sent) {
        prefixes.AppendElement(nsDependentCSubstring(
            reinterpret_cast<const char*>(prefix.buf), PREFIX_SIZE));
      }
    }

    RefPtr<BatchCallback> callback =
        new BatchCallback(this, std::move(batch.mPrefixes));
    nsresult rv = completer->CompleteViaOHTTP(prefixes, gethashUrl, callback);
    if (NS_FAILED(rv)) {
      callback->CompletionFinished(rv);
    }
  }
}

void nsUrlClassifierRealTimeLookupHandler::HandleBatchResponse(
    nsTArray<Prefix>&& aPrefixes, const nsACString& aBody) {
  MOZ_ASSERT(NS_IsMainThread());

  auto parsed = ParseSearchHashesResponse(aBody);
  if (parsed.isErr()) {
    return;
  }
  ParsedSearchHashesResponse response = parsed.unwrap();

  MatchFullHashes(mUrlHashes, response.mFullHashes, mRealTimeMatches);
  (void)mDBService->CacheSearchHashesResponse(std::move(aPrefixes),
                                              std::move(response));
}

void nsUrlClassifierRealTimeLookupHandler::OnBatchFinished() {
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(mPendingBatches > 0);

  if (--mPendingBatches == 0) {
    Finish();
  }
}

bool nsUrlClassifierRealTimeLookupHandler::HasEnabledMatch() const {
  for (const V5FullHash& match : mRealTimeMatches) {
    nsTArray<nsCString> tables;
    ThreatTypesToEnabledTables(match.mThreatTypes, mEnabledTables, tables);
    if (!tables.IsEmpty()) {
      return true;
    }
  }
  return false;
}

void nsUrlClassifierRealTimeLookupHandler::FinishOnMainThread() {
  NS_DispatchToMainThread(
      NewRunnableMethod("nsUrlClassifierRealTimeLookupHandler::Finish", this,
                        &nsUrlClassifierRealTimeLookupHandler::Finish));
}

void nsUrlClassifierRealTimeLookupHandler::Finish() {
  MOZ_ASSERT(NS_IsMainThread());

  nsCOMPtr<nsIUrlClassifierCallback> callback = std::move(mCallback);
  MOZ_ASSERT(callback);
  if (!callback) {
    return;
  }

  nsCOMPtr<nsIUrlClassifierClassifyCallback> classifyCallback =
      do_QueryInterface(callback);

  nsTArray<nsCString> tables;
  for (const V5FullHash& match : mRealTimeMatches) {
    nsTArray<nsCString> matchTables;
    ThreatTypesToEnabledTables(match.mThreatTypes, mEnabledTables, matchTables);

    nsAutoCString fullHash;
    match.mHash.ToString(fullHash);
    for (const nsCString& table : matchTables) {
      if (!tables.Contains(table)) {
        tables.AppendElement(table);
      }
      if (classifyCallback) {
        classifyCallback->HandleResult(table, fullHash);
      }
    }
  }

  callback->HandleEvent(StringJoin(","_ns, tables));
}
