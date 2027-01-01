/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "StorageBucketStore.h"

#include "mozIStorageConnection.h"
#include "mozIStorageStatement.h"
#include "mozilla/ResultExtensions.h"
#include "mozilla/dom/quota/Assertions.h"
#include "mozilla/dom/quota/OriginScope.h"
#include "mozilla/dom/quota/PQuota.h"
#include "mozilla/dom/quota/QuotaCommon.h"
#include "mozilla/dom/quota/ResultExtensions.h"
#include "nsCharTraits.h"

namespace mozilla::dom::quota {

namespace {

constexpr uint32_t kMaxNameLength = 64;

bool IsExpired(const StorageBucketMetadata& aBucket, double aNow) {
  return aBucket.expires().isSome() && *aBucket.expires() < aNow;
}

}  // namespace

struct StorageBucketStore::OriginBuckets {
  explicit OriginBuckets(const PrincipalMetadata& aPrincipalMetadata)
      : mPrincipalMetadata(aPrincipalMetadata) {}

  PrincipalMetadata mPrincipalMetadata;
  nsTArray<StorageBucketMetadata> mBuckets;
};

StorageBucketStore::StorageBucketStore() = default;

StorageBucketStore::~StorageBucketStore() = default;

// static
bool StorageBucketStore::IsValidName(const nsACString& aName) {
  if (aName.IsEmpty() || aName.Length() > kMaxNameLength) {
    return false;
  }

  if (aName.First() == '_' || aName.First() == '-') {
    return false;
  }

  for (const char* iter = aName.BeginReading(); iter != aName.EndReading();
       ++iter) {
    const char c = *iter;
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' ||
          c == '-')) {
      return false;
    }
  }

  return true;
}

nsresult StorageBucketStore::Init(mozIStorageConnection& aConnection) {
  AssertIsOnIOThread();

  QM_TRY(MOZ_TO_RESULT(
      aConnection.ExecuteSimpleSQL("CREATE TABLE IF NOT EXISTS bucket"
                                   "( id INTEGER PRIMARY KEY AUTOINCREMENT"
                                   ", suffix TEXT"
                                   ", group_ TEXT NOT NULL"
                                   ", origin TEXT NOT NULL"
                                   ", name TEXT NOT NULL"
                                   ", persisted INTEGER NOT NULL"
                                   ", quota INTEGER"
                                   ", expires REAL"
                                   ", UNIQUE (origin, name)"
                                   ");"_ns)));

  // storage.sqlite may have been replaced since it was read the last time, so
  // everything that came from it is read again. The buckets of private
  // browsing origins never were in it and stay.
  mBucketsByOrigin.RemoveIf([](const auto& aIter) {
    return !aIter.Data()->mPrincipalMetadata.mIsPrivate;
  });

  QM_TRY_INSPECT(
      const auto& stmt,
      MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
          nsCOMPtr<mozIStorageStatement>, aConnection, CreateStatement,
          "SELECT id, suffix, group_, origin, name, persisted, quota, expires "
          "FROM bucket"_ns));

  QM_TRY(
      CollectWhileHasResult(*stmt, [this](auto& stmt) -> Result<Ok, nsresult> {
        QM_TRY_INSPECT(const int64_t& id,
                       MOZ_TO_RESULT_INVOKE_MEMBER(stmt, GetInt64, 0));
        QM_TRY_INSPECT(const auto& suffix,
                       MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(nsCString, stmt,
                                                         GetUTF8String, 1));
        QM_TRY_INSPECT(const auto& group,
                       MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(nsCString, stmt,
                                                         GetUTF8String, 2));
        QM_TRY_INSPECT(const auto& origin,
                       MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(nsCString, stmt,
                                                         GetUTF8String, 3));
        QM_TRY_INSPECT(const auto& name,
                       MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(nsCString, stmt,
                                                         GetUTF8String, 4));
        QM_TRY_INSPECT(const int32_t& persisted,
                       MOZ_TO_RESULT_INVOKE_MEMBER(stmt, GetInt32, 5));

        Maybe<uint64_t> quota;
        QM_TRY_INSPECT(const bool& quotaIsNull,
                       MOZ_TO_RESULT_INVOKE_MEMBER(stmt, GetIsNull, 6));
        if (!quotaIsNull) {
          QM_TRY_INSPECT(const int64_t& value,
                         MOZ_TO_RESULT_INVOKE_MEMBER(stmt, GetInt64, 6));
          quota.emplace(static_cast<uint64_t>(value));
        }

        Maybe<double> expires;
        QM_TRY_INSPECT(const bool& expiresIsNull,
                       MOZ_TO_RESULT_INVOKE_MEMBER(stmt, GetIsNull, 7));
        if (!expiresIsNull) {
          QM_TRY_INSPECT(const double& value,
                         MOZ_TO_RESULT_INVOKE_MEMBER(stmt, GetDouble, 7));
          expires.emplace(value);
        }

        const PrincipalMetadata principalMetadata(suffix, group, origin, origin,
                                                  /* aIsPrivate */ false);

        OriginBuckets* const originBuckets =
            mBucketsByOrigin
                .LookupOrInsertWith(
                    origin,
                    [&principalMetadata] {
                      return std::make_unique<OriginBuckets>(principalMetadata);
                    })
                .get();

        originBuckets->mBuckets.AppendElement(
            StorageBucketMetadata(id, name, !!persisted, quota, expires));

        return Ok{};
      }));

  mConnection = &aConnection;

  return NS_OK;
}

void StorageBucketStore::Shutdown() {
  AssertIsOnIOThread();

  mConnection = nullptr;
}

StorageBucketStore::OriginBuckets* StorageBucketStore::GetOriginBuckets(
    const PrincipalMetadata& aPrincipalMetadata) {
  const auto entry = mBucketsByOrigin.Lookup(aPrincipalMetadata.mOrigin);
  return entry ? entry.Data().get() : nullptr;
}

nsresult StorageBucketStore::InsertRow(
    const PrincipalMetadata& aPrincipalMetadata,
    StorageBucketMetadata& aBucket) {
  if (aPrincipalMetadata.mIsPrivate) {
    aBucket.id() = mNextPrivateId--;
    return NS_OK;
  }

  QM_TRY(OkIf(mConnection), NS_ERROR_NOT_INITIALIZED);

  QM_TRY_INSPECT(
      const auto& stmt,
      MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
          nsCOMPtr<mozIStorageStatement>, mConnection, CreateStatement,
          "INSERT INTO bucket "
          "(suffix, group_, origin, name, persisted, quota, expires) "
          "VALUES "
          "(:suffix, :group, :origin, :name, :persisted, :quota, :expires)"_ns));

  QM_TRY(MOZ_TO_RESULT(
      stmt->BindUTF8StringByName("suffix"_ns, aPrincipalMetadata.mSuffix)));
  QM_TRY(MOZ_TO_RESULT(
      stmt->BindUTF8StringByName("group"_ns, aPrincipalMetadata.mGroup)));
  QM_TRY(MOZ_TO_RESULT(
      stmt->BindUTF8StringByName("origin"_ns, aPrincipalMetadata.mOrigin)));
  QM_TRY(MOZ_TO_RESULT(stmt->BindUTF8StringByName("name"_ns, aBucket.name())));
  QM_TRY(MOZ_TO_RESULT(
      stmt->BindInt32ByName("persisted"_ns, aBucket.persisted() ? 1 : 0)));

  if (aBucket.quota().isSome()) {
    QM_TRY(MOZ_TO_RESULT(stmt->BindInt64ByName(
        "quota"_ns, static_cast<int64_t>(*aBucket.quota()))));
  } else {
    QM_TRY(MOZ_TO_RESULT(stmt->BindNullByName("quota"_ns)));
  }

  if (aBucket.expires().isSome()) {
    QM_TRY(MOZ_TO_RESULT(
        stmt->BindDoubleByName("expires"_ns, *aBucket.expires())));
  } else {
    QM_TRY(MOZ_TO_RESULT(stmt->BindNullByName("expires"_ns)));
  }

  QM_TRY(MOZ_TO_RESULT(stmt->Execute()));

  int64_t id;
  QM_TRY(MOZ_TO_RESULT(mConnection->GetLastInsertRowID(&id)));

  aBucket.id() = id;

  return NS_OK;
}

nsresult StorageBucketStore::UpdateRow(const StorageBucketMetadata& aBucket) {
  if (aBucket.id() < 0) {
    return NS_OK;
  }

  QM_TRY(OkIf(mConnection), NS_ERROR_NOT_INITIALIZED);

  QM_TRY_INSPECT(
      const auto& stmt,
      MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
          nsCOMPtr<mozIStorageStatement>, mConnection, CreateStatement,
          "UPDATE bucket SET persisted = :persisted, expires = :expires "
          "WHERE id = :id"_ns));

  QM_TRY(MOZ_TO_RESULT(
      stmt->BindInt32ByName("persisted"_ns, aBucket.persisted() ? 1 : 0)));

  if (aBucket.expires().isSome()) {
    QM_TRY(MOZ_TO_RESULT(
        stmt->BindDoubleByName("expires"_ns, *aBucket.expires())));
  } else {
    QM_TRY(MOZ_TO_RESULT(stmt->BindNullByName("expires"_ns)));
  }

  QM_TRY(MOZ_TO_RESULT(stmt->BindInt64ByName("id"_ns, aBucket.id())));

  QM_TRY(MOZ_TO_RESULT(stmt->Execute()));

  return NS_OK;
}

nsresult StorageBucketStore::DeleteRow(int64_t aId) {
  if (aId < 0) {
    return NS_OK;
  }

  QM_TRY(OkIf(mConnection), NS_ERROR_NOT_INITIALIZED);

  QM_TRY_INSPECT(const auto& stmt,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsCOMPtr<mozIStorageStatement>, mConnection,
                     CreateStatement, "DELETE FROM bucket WHERE id = :id"_ns));

  QM_TRY(MOZ_TO_RESULT(stmt->BindInt64ByName("id"_ns, aId)));

  QM_TRY(MOZ_TO_RESULT(stmt->Execute()));

  return NS_OK;
}

nsresult StorageBucketStore::RemoveBucketAt(OriginBuckets& aOriginBuckets,
                                            size_t aIndex) {
  QM_TRY(MOZ_TO_RESULT(DeleteRow(aOriginBuckets.mBuckets[aIndex].id())));

  aOriginBuckets.mBuckets.RemoveElementAt(aIndex);

  return NS_OK;
}

nsresult StorageBucketStore::RemoveExpired(OriginBuckets& aOriginBuckets,
                                           double aNow) {
  for (size_t index = aOriginBuckets.mBuckets.Length(); index > 0; index--) {
    if (IsExpired(aOriginBuckets.mBuckets[index - 1], aNow)) {
      QM_TRY(MOZ_TO_RESULT(RemoveBucketAt(aOriginBuckets, index - 1)));
    }
  }

  return NS_OK;
}

Result<StorageBucketMetadata, nsresult> StorageBucketStore::Open(
    const PrincipalMetadata& aPrincipalMetadata, const nsACString& aName,
    bool aPersisted, const Maybe<uint64_t>& aQuota,
    const Maybe<double>& aExpires, double aNow) {
  AssertIsOnIOThread();

  QM_TRY(OkIf(IsValidName(aName)), Err(NS_ERROR_INVALID_ARG));
  QM_TRY(OkIf(aExpires.isNothing() || *aExpires >= aNow),
         Err(NS_ERROR_INVALID_ARG));
  QM_TRY(OkIf(aQuota.isNothing() || *aQuota > 0), Err(NS_ERROR_INVALID_ARG));

  OriginBuckets* const originBuckets =
      mBucketsByOrigin
          .LookupOrInsertWith(
              aPrincipalMetadata.mOrigin,
              [&aPrincipalMetadata] {
                return std::make_unique<OriginBuckets>(aPrincipalMetadata);
              })
          .get();

  QM_TRY(MOZ_TO_RESULT(RemoveExpired(*originBuckets, aNow)));

  for (auto& bucket : originBuckets->mBuckets) {
    if (bucket.name() != aName) {
      continue;
    }

    const bool persisted = bucket.persisted() || aPersisted;
    const Maybe<double> expires =
        aExpires.isSome() ? aExpires : bucket.expires();

    if (persisted != bucket.persisted() || expires != bucket.expires()) {
      StorageBucketMetadata updated = bucket;
      updated.persisted() = persisted;
      updated.expires() = expires;

      QM_TRY(MOZ_TO_RESULT(UpdateRow(updated)));

      bucket = updated;
    }

    return bucket;
  }

  StorageBucketMetadata bucket(0, nsCString(aName), aPersisted, aQuota,
                               aExpires);

  QM_TRY(MOZ_TO_RESULT(InsertRow(aPrincipalMetadata, bucket)));

  originBuckets->mBuckets.AppendElement(bucket);

  return bucket;
}

Result<CStringArray, nsresult> StorageBucketStore::List(
    const PrincipalMetadata& aPrincipalMetadata, double aNow) {
  AssertIsOnIOThread();

  CStringArray names;

  OriginBuckets* const originBuckets = GetOriginBuckets(aPrincipalMetadata);
  if (!originBuckets) {
    return names;
  }

  QM_TRY(MOZ_TO_RESULT(RemoveExpired(*originBuckets, aNow)));

  for (const auto& bucket : originBuckets->mBuckets) {
    names.AppendElement(bucket.name());
  }

  names.Sort();

  return names;
}

Result<bool, nsresult> StorageBucketStore::Delete(
    const PrincipalMetadata& aPrincipalMetadata, const nsACString& aName) {
  AssertIsOnIOThread();

  QM_TRY(OkIf(IsValidName(aName)), Err(NS_ERROR_INVALID_ARG));

  OriginBuckets* const originBuckets = GetOriginBuckets(aPrincipalMetadata);
  if (!originBuckets) {
    return false;
  }

  for (size_t index = 0; index < originBuckets->mBuckets.Length(); index++) {
    if (originBuckets->mBuckets[index].name() == aName) {
      QM_TRY(MOZ_TO_RESULT(RemoveBucketAt(*originBuckets, index)));

      return true;
    }
  }

  return false;
}

Result<StorageBucketMetadata, nsresult> StorageBucketStore::Get(
    const PrincipalMetadata& aPrincipalMetadata, int64_t aId) {
  AssertIsOnIOThread();

  if (OriginBuckets* const originBuckets =
          GetOriginBuckets(aPrincipalMetadata)) {
    for (const auto& bucket : originBuckets->mBuckets) {
      if (bucket.id() == aId) {
        return bucket;
      }
    }
  }

  return Err(NS_ERROR_NOT_AVAILABLE);
}

Result<StorageBucketMetadata, nsresult> StorageBucketStore::Update(
    const PrincipalMetadata& aPrincipalMetadata, int64_t aId, bool aPersist,
    const Maybe<double>& aExpires) {
  AssertIsOnIOThread();

  if (OriginBuckets* const originBuckets =
          GetOriginBuckets(aPrincipalMetadata)) {
    for (auto& bucket : originBuckets->mBuckets) {
      if (bucket.id() != aId) {
        continue;
      }

      StorageBucketMetadata updated = bucket;
      if (aPersist) {
        updated.persisted() = true;
      }
      if (aExpires.isSome()) {
        updated.expires() = aExpires;
      }

      QM_TRY(MOZ_TO_RESULT(UpdateRow(updated)));

      bucket = updated;

      return bucket;
    }
  }

  return Err(NS_ERROR_NOT_AVAILABLE);
}

nsresult StorageBucketStore::RemoveMatching(const OriginScope& aOriginScope,
                                            bool aPrivate) {
  AssertIsOnIOThread();

  nsTArray<nsCString> origins;

  for (const auto& entry : mBucketsByOrigin) {
    const PrincipalMetadata& principalMetadata =
        entry.GetData()->mPrincipalMetadata;

    if (principalMetadata.mIsPrivate == aPrivate &&
        aOriginScope.Matches(OriginScope::FromOrigin(principalMetadata))) {
      origins.AppendElement(entry.GetKey());
    }
  }

  for (const auto& origin : origins) {
    const auto entry = mBucketsByOrigin.Lookup(origin);
    MOZ_ASSERT(entry);

    OriginBuckets& originBuckets = *entry.Data();

    for (size_t index = originBuckets.mBuckets.Length(); index > 0; index--) {
      QM_TRY(MOZ_TO_RESULT(RemoveBucketAt(originBuckets, index - 1)));
    }

    mBucketsByOrigin.Remove(origin);
  }

  return NS_OK;
}

void StorageBucketStore::RemoveAll() {
  AssertIsOnIOThread();

  mBucketsByOrigin.Clear();
}

}  // namespace mozilla::dom::quota
