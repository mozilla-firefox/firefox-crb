/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef DOM_QUOTA_BUCKETSTORAGELAYOUT_H_
#define DOM_QUOTA_BUCKETSTORAGELAYOUT_H_

#include "mozilla/Maybe.h"
#include "mozilla/Mutex.h"
#include "mozilla/Span.h"
#include "mozilla/dom/quota/PersistenceType.h"
#include "mozilla/dom/quota/StorageLayout.h"
#include "nsHashKeys.h"
#include "nsTArray.h"
#include "nsTHashMap.h"
#include "nsTHashSet.h"

namespace mozilla::dom::quota {

class QuotaManager;
struct PrincipalMetadata;

// The layout of the Storage Standard: <shed>/<shelf>/<bucket>/<client>.
//
// A shed is a directory of shelves. There are two: storage/shelves for regular
// origins and storage/private-shelves for private browsing origins.
//
// A shelf holds the data of one origin and is named by the sanitized form of a
// synthesized uuid:// storage origin, so directory names carry no origin
// information. The origin to storage origin mapping lives in the shelf table
// of storage.sqlite and can be rebuilt from the metadata files of the shelves.
// Shelves in the private shed are named by the storage origin QuotaManager
// already synthesizes for private browsing origins and are never recorded.
//
// A shelf carries one metadata file, which its buckets share.
//
// A bucket is what QuotaManager calls an origin data directory. Its name is
// derived from the persistence type of the request: "_permanent" for the
// persistent type and "_default" for the default and private types. The leading
// underscore keeps these names out of the namespace content can use with the
// Storage Buckets API.
class BucketStorageLayout final : public StorageLayout {
 public:
  explicit BucketStorageLayout(QuotaManager& aQuotaManager);

  static nsLiteralString ShedDirectoryName();

  static nsLiteralString PrivateShedDirectoryName();

  static nsLiteralString BucketNameFromPersistenceType(
      PersistenceType aPersistenceType);

  nsLiteralCString Name() const override;

  nsresult Init(mozIStorageConnection& aConnection) override;

  void Shutdown() override;

  void StorageRemoved() override;

  Result<nsCOMPtr<nsIFile>, nsresult> GetOriginDataDirectory(
      const OriginMetadata& aOriginMetadata) const override;

  Result<std::pair<nsCOMPtr<nsIFile>, bool>, nsresult> InitOrigin(
      const OriginMetadata& aOriginMetadata,
      bool aCreateIfNonExistent) override;

  Result<Ok, nsresult> RemoveOriginDataDirectory(
      nsIFile& aOriginDataDirectory) override;

  Result<Ok, nsresult> OriginDataDirectoryRemoved(
      nsIFile& aOriginDataDirectory) override;

  Result<Ok, nsresult> ArchiveOriginDataDirectory(
      nsIFile& aOriginDataDirectory, nsIFile& aArchiveDirectory) override;

  Result<Ok, nsresult> InitQuota(PersistenceTypes aScope,
                                 const InitQuotaCallback& aCallback) override;

  // The origin in the metadata has to be the one the shelf is recorded for.
  // Otherwise the metadata is written anew from the shelf table and the
  // directory is presented again.
  Result<bool, nsresult> AcceptOriginDataDirectory(
      nsIFile& aOriginDataDirectory,
      const OriginMetadata& aOriginMetadata) override;

  Result<bool, nsresult> MayHaveOriginDataDirectories(
      PersistenceType aPersistenceType) override;

  Result<Ok, nsresult> CollectOriginDataDirectories(
      PersistenceType aPersistenceType, const Atomic<bool>* aCanceled,
      const OriginDataDirectoryCallback& aCallback) override;

  nsresult RemoveOriginDataDirectories(
      PersistenceType aPersistenceType) override;

  Result<OriginMetadata, nsresult> GetOriginMetadata(
      nsIFile& aOriginDataDirectory) override;

  // Derived from the name of the bucket and from the shed its shelf is in.
  Result<PersistenceType, nsresult> GetPersistenceType(
      nsIFile& aOriginDataDirectory) override;

  // The shelf of the bucket.
  Result<nsCOMPtr<nsIFile>, nsresult> GetMetadataDirectory(
      nsIFile& aOriginDataDirectory) override;

  nsresult RestoreOriginMetadata(nsIFile& aOriginDataDirectory) override;

 private:
  // Creates aOriginDataDirectory and whatever bookkeeping the layout needs for
  // it. Returns true when the directory was newly created.
  Result<bool, nsresult> EnsureOriginDataDirectory(
      const OriginMetadata& aOriginMetadata, nsIFile& aOriginDataDirectory);

  // The private shed when aPrivate is true, the regular shed otherwise.
  Result<nsCOMPtr<nsIFile>, nsresult> GetShedDirectory(bool aPrivate) const;

  // Which shed the shelf of a bucket is in, and the name of the bucket.
  // Persistence types are what QuotaManager asks with. They are turned into
  // a bucket location, and back, in the StorageLayout methods; everything
  // below those works with sheds, shelves and bucket names only.
  struct BucketLocation {
    bool mPrivate;
    nsLiteralString mBucketName;
  };

  static BucketLocation BucketLocationFromPersistenceType(
      PersistenceType aPersistenceType);

  // Fails with NS_ERROR_MALFORMED_URI for a bucket no persistence type is
  // kept in.
  static Result<PersistenceType, nsresult> PersistenceTypeFromBucketLocation(
      bool aPrivate, const nsAString& aBucketName);

  // Receives a bucket directory and the name of the bucket.
  using BucketDirectoryCallback =
      FunctionRef<Result<Ok, nsresult>(nsCOMPtr<nsIFile>&&, const nsAString&)>;

  Result<nsCOMPtr<nsIFile>, nsresult> GetBucketDirectory(
      const PrincipalMetadata& aPrincipalMetadata,
      const BucketLocation& aLocation) const;

  // Walks one shed and invokes aCallback for every bucket named in
  // aBucketNames.
  Result<Ok, nsresult> CollectBucketDirectories(
      bool aPrivate, Span<const nsLiteralString> aBucketNames,
      const Atomic<bool>* aCanceled, const BucketDirectoryCallback& aCallback);

  nsresult RemoveBucketDirectories(const BucketLocation& aLocation);

  // The origin a shelf belongs to. aPrivate tells whether the shelf is in the
  // private shed.
  Result<nsCString, nsresult> GetOriginOfShelf(nsIFile& aShelfDirectory,
                                               bool aPrivate);

  // Returns the storage origin of aOrigin's shelf, synthesizing a new one
  // when the origin is not known yet.
  Result<nsCString, nsresult> GetOrAssignStorageOrigin(
      const nsACString& aOrigin) const;

  Maybe<nsCString> GetOriginForShelfDirectoryName(
      const nsAString& aShelfDirectoryName) const;

  // Writes the shelf row for aOrigin unless it has been written already.
  Result<Ok, nsresult> RecordShelf(const nsACString& aOrigin);

  // Recovers every shelf directory which has no row in the shelf table.
  Result<Ok, nsresult> RecoverUnrecordedShelves();

  // Learns the origin of a shelf that has no row in the shelf table from the
  // metadata file of the shelf and records it.
  Result<Ok, nsresult> RecoverShelf(nsIFile& aShelfDirectory);

  // Removes aShelfDirectory with its metadata file, its shelf row and its
  // in-memory entries once it holds no bucket any more, so that a cleared
  // origin leaves no trace and gets a new storage origin when it comes back.
  Result<Ok, nsresult> RemoveShelfIfEmpty(nsIFile& aShelfDirectory);

  QuotaManager& mQuotaManager;

  // IO thread only.
  nsCOMPtr<mozIStorageConnection> mConnection;

  // IO thread only. Filled by AcceptOriginDataDirectory and emptied by
  // InitQuota.
  nsTArray<nsCOMPtr<nsIFile>> mDirectoriesToRepair;

  mutable Mutex mMutex;
  // The storage origin of every shelf assigned so far, keyed by origin,
  // whether or not the shelf has a row in the shelf table yet. Private
  // browsing origins are not tracked here.
  mutable nsTHashMap<nsCStringHashKey, nsCString> mStorageOriginsByOrigin
      MOZ_GUARDED_BY(mMutex);
  // The origins in mStorageOriginsByOrigin that have a row in the shelf table.
  mutable nsTHashSet<nsCString> mRecordedOrigins MOZ_GUARDED_BY(mMutex);
  // Keyed by the sanitized storage origin, which is the shelf directory name.
  mutable nsTHashMap<nsStringHashKey, nsCString> mOriginsByShelfDirectoryName
      MOZ_GUARDED_BY(mMutex);
};

}  // namespace mozilla::dom::quota

#endif  // DOM_QUOTA_BUCKETSTORAGELAYOUT_H_
