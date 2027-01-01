/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef DOM_QUOTA_STORAGEBUCKETSTORE_H_
#define DOM_QUOTA_STORAGEBUCKETSTORE_H_

#include <cstdint>

#include "mozilla/Maybe.h"
#include "mozilla/Result.h"
#include "mozilla/UniquePtr.h"
#include "mozilla/dom/quota/CommonMetadata.h"
#include "mozilla/dom/quota/ForwardDecls.h"
#include "nsCOMPtr.h"
#include "nsString.h"
#include "nsTArray.h"
#include "nsTHashMap.h"

class mozIStorageConnection;

namespace mozilla::dom::quota {

class OriginScope;

// Keeps the buckets content has created with the Storage Buckets API
// (https://wicg.github.io/storage-buckets/), that is the named entries of an
// origin's bucket map. All methods must be called on the IO thread.
//
// Buckets of regular origins are stored in the bucket table of storage.sqlite.
// Buckets of private browsing origins are only kept in memory.
//
// A bucket is identified by an id that is never reused, so that a StorageBucket
// object keeps referring to the bucket it was created for, even after a bucket
// with the same name has been deleted and opened again.
class StorageBucketStore final {
 public:
  StorageBucketStore();

  ~StorageBucketStore();

  // A valid name only contains lower case ASCII letters, ASCII digits, '_' and
  // '-', is 1 to 64 characters long and doesn't start with '_' or '-'.
  static bool IsValidName(const nsACString& aName);

  nsresult Init(mozIStorageConnection& aConnection);

  void Shutdown();

  // Returns the bucket called aName, creating it when it doesn't exist or has
  // expired. aQuota only applies to a bucket that is created. aNow and
  // aExpires are milliseconds since the Unix epoch.
  Result<StorageBucketMetadata, nsresult> Open(
      const PrincipalMetadata& aPrincipalMetadata, const nsACString& aName,
      bool aPersisted, const Maybe<uint64_t>& aQuota,
      const Maybe<double>& aExpires, double aNow);

  // The names of the buckets which haven't expired, sorted.
  Result<CStringArray, nsresult> List(
      const PrincipalMetadata& aPrincipalMetadata, double aNow);

  // Returns true when a bucket was removed.
  Result<bool, nsresult> Delete(const PrincipalMetadata& aPrincipalMetadata,
                                const nsACString& aName);

  // Fails with NS_ERROR_NOT_AVAILABLE when the bucket has been removed.
  Result<StorageBucketMetadata, nsresult> Get(
      const PrincipalMetadata& aPrincipalMetadata, int64_t aId);

  // Makes the bucket persistent when aPersist is true and changes its
  // expiration when aExpires is given. Fails with NS_ERROR_NOT_AVAILABLE when
  // the bucket has been removed.
  Result<StorageBucketMetadata, nsresult> Update(
      const PrincipalMetadata& aPrincipalMetadata, int64_t aId, bool aPersist,
      const Maybe<double>& aExpires);

  // Removes the buckets of the origins matching aOriginScope. Only private
  // browsing origins are considered when aPrivate is true, only the others
  // otherwise.
  nsresult RemoveMatching(const OriginScope& aOriginScope, bool aPrivate);

  void RemoveAll();

 private:
  struct OriginBuckets;

  OriginBuckets* GetOriginBuckets(const PrincipalMetadata& aPrincipalMetadata);

  nsresult InsertRow(const PrincipalMetadata& aPrincipalMetadata,
                     StorageBucketMetadata& aBucket);

  nsresult UpdateRow(const StorageBucketMetadata& aBucket);

  nsresult DeleteRow(int64_t aId);

  nsresult RemoveBucketAt(OriginBuckets& aOriginBuckets, size_t aIndex);

  nsresult RemoveExpired(OriginBuckets& aOriginBuckets, double aNow);

  nsCOMPtr<mozIStorageConnection> mConnection;

  nsTHashMap<nsCStringHashKey, UniquePtr<OriginBuckets>> mBucketsByOrigin;

  // Ids of buckets which aren't stored in the bucket table are negative.
  int64_t mNextPrivateId = -1;
};

}  // namespace mozilla::dom::quota

#endif  // DOM_QUOTA_STORAGEBUCKETSTORE_H_
