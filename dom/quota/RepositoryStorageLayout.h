/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef DOM_QUOTA_REPOSITORYSTORAGELAYOUT_H_
#define DOM_QUOTA_REPOSITORYSTORAGELAYOUT_H_

#include "mozilla/dom/quota/StorageLayout.h"
#include "nsTArray.h"

namespace mozilla::dom::quota {

class QuotaManager;

// The storage/<persistence type>/<sanitized origin>/<client> layout. Origin
// data directories are named after the origin and carry a .metadata-v2 file.
class RepositoryStorageLayout final : public StorageLayout {
 public:
  explicit RepositoryStorageLayout(QuotaManager& aQuotaManager);

  Type GetType() const override;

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

  // An origin data directory has to be named by the sanitized origin recorded
  // in its metadata. One whose name only lost a trailing dot is renamed and
  // presented again.
  Result<bool, nsresult> AcceptOriginDataDirectory(
      nsIFile& aOriginDataDirectory,
      const OriginMetadata& aOriginMetadata) override;

  Result<bool, nsresult> MayHaveOriginDataDirectories(
      PersistenceType aPersistenceType) override;

  Result<Ok, nsresult> CollectOriginDataDirectories(
      PersistenceType aPersistenceType, const Atomic<bool>* aCanceled,
      const OriginDataDirectoryCallback& aCallback) override;

  nsresult RemovePrivateOriginDataDirectories() override;

  Result<OriginMetadata, nsresult> GetOriginMetadata(
      nsIFile& aOriginDataDirectory) override;

  Result<PersistenceType, nsresult> GetPersistenceType(
      nsIFile& aOriginDataDirectory) override;

  // The origin data directory itself.
  Result<nsCOMPtr<nsIFile>, nsresult> GetMetadataDirectory(
      nsIFile& aOriginDataDirectory) override;

  nsresult RestoreOriginMetadata(nsIFile& aOriginDataDirectory) override;

 private:
  // Creates aOriginDataDirectory and whatever bookkeeping the layout needs for
  // it. Returns true when the directory was newly created.
  Result<bool, nsresult> EnsureOriginDataDirectory(
      const OriginMetadata& aOriginMetadata, nsIFile& aOriginDataDirectory);

  Result<nsCOMPtr<nsIFile>, nsresult> GetRepositoryDirectory(
      PersistenceType aPersistenceType) const;

  struct DirectoryToRename {
    nsCOMPtr<nsIFile> mDirectory;
    nsString mName;
    PersistenceType mPersistenceType;
  };

  QuotaManager& mQuotaManager;

  // IO thread only. Filled by AcceptOriginDataDirectory and emptied by
  // InitQuota.
  nsTArray<DirectoryToRename> mDirectoriesToRename;
};

}  // namespace mozilla::dom::quota

#endif  // DOM_QUOTA_REPOSITORYSTORAGELAYOUT_H_
