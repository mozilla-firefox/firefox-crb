/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef nsUrlClassifierFeatureHolder_h_
#define nsUrlClassifierFeatureHolder_h_

#include "LookupCache.h"
#include "mozilla/RefPtr.h"
#include "mozilla/UniquePtr.h"
#include "mozilla/glean/UrlClassifierMetrics.h"
#include "mozilla/net/UrlClassifierFeatureResult.h"
#include "nsCOMPtr.h"
#include "nsIURI.h"
#include "nsIUrlClassifierFeature.h"
#include "nsString.h"
#include "nsTArray.h"
#include "nsThreadUtils.h"
#include "nsUrlClassifierDBService.h"

// This class holds a list of features, their tables, and it stores the lookup
// results.
class nsUrlClassifierDBService::FeatureHolder final {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(FeatureHolder);

  // In order to avoid multiple lookup for the same table, we have a special
  // array for tables and their results. The Features are stored in a separate
  // array together with the references to their tables.

  class TableData {
   public:
    NS_INLINE_DECL_THREADSAFE_REFCOUNTING(
        nsUrlClassifierDBService::FeatureHolder::TableData);

    explicit TableData(const nsACString& aTable) : mTable(aTable) {}

    nsCString mTable;
    LookupResultArray mResults;

   private:
    ~TableData() = default;
  };

  struct FeatureData {
    RefPtr<nsIUrlClassifierFeature> mFeature;
    nsTArray<RefPtr<TableData>> mTables;
  };

  static already_AddRefed<FeatureHolder> Create(
      nsIURI* aURI, const nsTArray<RefPtr<nsIUrlClassifierFeature>>& aFeatures,
      nsIUrlClassifierFeature::listType aListType) {
    MOZ_ASSERT(NS_IsMainThread());
    MOZ_ASSERT(aURI);

    RefPtr<FeatureHolder> holder = new FeatureHolder(aURI);

    for (nsIUrlClassifierFeature* feature : aFeatures) {
      FeatureData* featureData = holder->mFeatureData.AppendElement();
      MOZ_ASSERT(featureData);

      featureData->mFeature = feature;
      nsTArray<nsCString> tables;
      nsresult rv = feature->GetTables(aListType, tables);
      if (NS_WARN_IF(NS_FAILED(rv))) {
        return nullptr;
      }

      for (const nsCString& table : tables) {
        RefPtr<TableData> tableData = holder->GetOrCreateTableData(table);
        MOZ_ASSERT(tableData);
        featureData->mTables.AppendElement(tableData);
      }
    }

    return holder.forget();
  }

  nsresult DoLocalLookup(const nsACString& aSpec,
                         nsUrlClassifierDBServiceWorker* aWorker) {
    MOZ_ASSERT(!NS_IsMainThread());
    MOZ_ASSERT(aWorker);

    auto timer = mozilla::glean::urlclassifier::cl_check_time.Measure();

    // Get the set of fragments based on the url. This is necessary because we
    // only look up at most 5 URLs per aSpec, even if aSpec has more than 5
    // components.
    nsTArray<nsCString> fragments;
    LookupCache::GetLookupFragments(aSpec, &fragments);

    for (TableData* tableData : mTableData) {
      nsresult rv = aWorker->DoSingleLocalLookupWithURIFragments(
          fragments, tableData->mTable, tableData->mResults);
      if (NS_WARN_IF(NS_FAILED(rv))) {
        return rv;
      }
    }

    return NS_OK;
  }

  // This method is used to convert the LookupResultArray from
  // ::DoSingleLocalLookupWithURIFragments to nsIUrlClassifierFeatureResult
  void GetResults(nsTArray<RefPtr<nsIUrlClassifierFeatureResult>>& aResults) {
    MOZ_ASSERT(NS_IsMainThread());

    // For each table, we must concatenate the results of the corresponding
    // tables.

    for (FeatureData& featureData : mFeatureData) {
      nsAutoCString list;
      for (TableData* tableData : featureData.mTables) {
        for (uint32_t i = 0; i < tableData->mResults.Length(); ++i) {
          if (!list.IsEmpty()) {
            list.AppendLiteral(",");
          }
          list.Append(tableData->mResults[i]->mTableName);
        }
      }

      if (list.IsEmpty()) {
        continue;
      }

      RefPtr<mozilla::net::UrlClassifierFeatureResult> result =
          new mozilla::net::UrlClassifierFeatureResult(
              mURI, featureData.mFeature, list);
      aResults.AppendElement(result);
    }
  }

  void GetTableNames(nsTArray<nsCString>& aTables) const {
    for (TableData* tableData : mTableData) {
      aTables.AppendElement(tableData->mTable);
    }
  }

  mozilla::UniquePtr<LookupResultArray> GetTableResults() const {
    mozilla::UniquePtr<LookupResultArray> results =
        std::make_unique<LookupResultArray>();
    if (NS_WARN_IF(!results)) {
      return nullptr;
    }

    for (TableData* tableData : mTableData) {
      results->AppendElements(tableData->mResults);
    }

    return results;
  }

 private:
  explicit FeatureHolder(nsIURI* aURI) : mURI(aURI) {
    MOZ_ASSERT(NS_IsMainThread());
  }

  ~FeatureHolder() {
    class FeatureHolderRelease final : public mozilla::Runnable {
     public:
      explicit FeatureHolderRelease(nsTArray<nsCOMPtr<nsISupports>>&& aDoomed)
          : Runnable("FeatureHolderRelease"), mDoomed(std::move(aDoomed)) {}

      NS_IMETHOD Run() override {
        mDoomed.Clear();
        return NS_OK;
      }

     private:
      ~FeatureHolderRelease() {
        // If we still have some references, let's forget them to avoid crashes.
        // Probably we are shutdown.
        for (nsCOMPtr<nsISupports>& doomed : mDoomed) {
          doomed.forget().leak();
        }
      }

      nsTArray<nsCOMPtr<nsISupports>> mDoomed;
    };

    nsTArray<nsCOMPtr<nsISupports>> arrayToRelease;

    if (mURI) {
      arrayToRelease.AppendElement(mURI.forget());
    }

    for (FeatureData& featureData : mFeatureData) {
      if (featureData.mFeature) {
        arrayToRelease.AppendElement(featureData.mFeature.forget());
      }
    }

    if (arrayToRelease.IsEmpty()) {
      return;
    }

    if (NS_IsMainThread()) {
      arrayToRelease.Clear();
      return;
    }

    RefPtr<FeatureHolderRelease> runnable(
        new FeatureHolderRelease(std::move(arrayToRelease)));
    NS_DispatchToMainThread(runnable.forget());
  }

  already_AddRefed<TableData> GetOrCreateTableData(const nsACString& aTable) {
    for (TableData* tableData : mTableData) {
      if (tableData->mTable == aTable) {
        return do_AddRef(tableData);
      }
    }

    mTableData.AppendElement(new TableData(aTable));
    return do_AddRef(mTableData.LastElement());
  }

  nsCOMPtr<nsIURI> mURI;
  nsTArray<FeatureData> mFeatureData;
  nsTArray<RefPtr<TableData>> mTableData;
};

#endif  // nsUrlClassifierFeatureHolder_h_
