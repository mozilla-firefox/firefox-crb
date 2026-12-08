/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef DOM_QUOTA_REPOSITORYSTORAGELAYOUT_H_
#define DOM_QUOTA_REPOSITORYSTORAGELAYOUT_H_

#include "mozilla/dom/quota/StorageLayout.h"

namespace mozilla::dom::quota {

class QuotaManager;

// The storage/<persistence type>/<sanitized origin>/<client> layout. Origin
// directories are named after the origin and carry a .metadata-v2 file.
class RepositoryStorageLayout final : public StorageLayout {
 public:
  explicit RepositoryStorageLayout(QuotaManager& aQuotaManager);

  nsresult Init(mozIStorageConnection& aConnection) override;

  void Shutdown() override;

  Result<nsCOMPtr<nsIFile>, nsresult> GetOriginDirectory(
      const OriginMetadata& aOriginMetadata) const override;

  Maybe<nsString> GetSanitizedOriginDirectoryName(
      const OriginMetadata& aOriginMetadata) const override;

  Result<bool, nsresult> EnsureOriginDirectory(
      const OriginMetadata& aOriginMetadata,
      nsIFile& aOriginDirectory) override;

  Result<Ok, nsresult> RemoveOriginDirectory(
      nsIFile& aOriginDirectory) override;

  Result<Ok, nsresult> OriginDirectoryRemoved(
      nsIFile& aOriginDirectory) override;

  Result<Ok, nsresult> ArchiveOriginDirectory(
      nsIFile& aOriginDirectory, nsIFile& aArchiveDirectory) override;

  Result<Ok, nsresult> EnsureRepository(
      PersistenceType aPersistenceType) override;

  Result<bool, nsresult> DoesRepositoryExist(
      PersistenceType aPersistenceType) override;

  Result<Ok, nsresult> CollectOriginDirectories(
      PersistenceType aPersistenceType, const Atomic<bool>* aCanceled,
      const OriginDirectoryCallback& aCallback) override;

  nsresult RemoveRepository(PersistenceType aPersistenceType) override;

  Result<OriginMetadata, nsresult> GetOriginMetadata(
      nsIFile& aOriginDirectory) override;

  Result<std::pair<FullOriginMetadata, bool>, nsresult>
  LoadFullOriginMetadataWithRestoreAndStatus(
      nsIFile& aOriginDirectory) override;

  nsresult PersistOriginMetadata(
      nsIFile& aOriginDirectory,
      const FullOriginMetadata& aFullOriginMetadata) override;

 private:
  Result<nsCOMPtr<nsIFile>, nsresult> GetRepositoryDirectory(
      PersistenceType aPersistenceType) const;

  QuotaManager& mQuotaManager;
};

}  // namespace mozilla::dom::quota

#endif  // DOM_QUOTA_REPOSITORYSTORAGELAYOUT_H_
