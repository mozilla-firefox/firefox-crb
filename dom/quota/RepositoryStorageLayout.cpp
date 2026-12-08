/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "RepositoryStorageLayout.h"

#include "SanitizationUtils.h"
#include "mozilla/dom/quota/CommonMetadata.h"
#include "mozilla/dom/quota/QuotaCommon.h"
#include "mozilla/dom/quota/QuotaManager.h"
#include "mozilla/dom/quota/ResultExtensions.h"
#include "nsIFile.h"

namespace mozilla::dom::quota {

RepositoryStorageLayout::RepositoryStorageLayout(QuotaManager& aQuotaManager)
    : mQuotaManager(aQuotaManager) {}

nsresult RepositoryStorageLayout::Init(mozIStorageConnection& aConnection) {
  // Paths are a pure function of the origin, there is no state to load.
  return NS_OK;
}

void RepositoryStorageLayout::Shutdown() {}

Result<nsCOMPtr<nsIFile>, nsresult> RepositoryStorageLayout::GetOriginDirectory(
    const OriginMetadata& aOriginMetadata) const {
  QM_TRY_UNWRAP(auto directory, QM_NewLocalFile(mQuotaManager.GetStoragePath(
                                    aOriginMetadata.mPersistenceType)));

  QM_TRY(MOZ_TO_RESULT(directory->Append(
      MakeSanitizedOriginString(aOriginMetadata.mStorageOrigin))));

  return directory;
}

Maybe<nsString> RepositoryStorageLayout::GetSanitizedOriginDirectoryName(
    const OriginMetadata& aOriginMetadata) const {
  return Some(nsString(MakeSanitizedOriginString(aOriginMetadata.mOrigin)));
}

Result<bool, nsresult> RepositoryStorageLayout::EnsureOriginDirectory(
    const OriginMetadata& aOriginMetadata, nsIFile& aOriginDirectory) {
  return mQuotaManager.EnsureRepositoryOriginDirectory(aOriginDirectory);
}

Result<Ok, nsresult> RepositoryStorageLayout::RemoveOriginDirectory(
    nsIFile& aOriginDirectory) {
  return mQuotaManager.RemoveOrDeferDirectoryRemoval(aOriginDirectory);
}

Result<Ok, nsresult> RepositoryStorageLayout::OriginDirectoryRemoved(
    nsIFile& aOriginDirectory) {
  return Ok{};
}

Result<Ok, nsresult> RepositoryStorageLayout::ArchiveOriginDirectory(
    nsIFile& aOriginDirectory, nsIFile& aArchiveDirectory) {
  // The caller decides which failures are expected, so that an origin
  // directory that is already gone is not reported as an error here.
  return MOZ_TO_RESULT(aOriginDirectory.MoveTo(&aArchiveDirectory, u""_ns));
}

Result<nsCOMPtr<nsIFile>, nsresult>
RepositoryStorageLayout::GetRepositoryDirectory(
    PersistenceType aPersistenceType) const {
  return QM_NewLocalFile(mQuotaManager.GetStoragePath(aPersistenceType));
}

Result<Ok, nsresult> RepositoryStorageLayout::EnsureRepository(
    PersistenceType aPersistenceType) {
  QM_TRY_INSPECT(const auto& directory,
                 GetRepositoryDirectory(aPersistenceType));

  QM_TRY_INSPECT(const bool& created, EnsureDirectory(*directory));

  (void)created;

  return Ok{};
}

Result<bool, nsresult> RepositoryStorageLayout::DoesRepositoryExist(
    PersistenceType aPersistenceType) {
  QM_TRY_INSPECT(const auto& directory,
                 GetRepositoryDirectory(aPersistenceType));

  QM_TRY_RETURN(MOZ_TO_RESULT_INVOKE_MEMBER(directory, Exists));
}

Result<Ok, nsresult> RepositoryStorageLayout::CollectOriginDirectories(
    PersistenceType aPersistenceType, const Atomic<bool>* aCanceled,
    const OriginDirectoryCallback& aCallback) {
  QM_TRY_INSPECT(const auto& directory,
                 GetRepositoryDirectory(aPersistenceType));

  QM_TRY_INSPECT(const bool& exists,
                 MOZ_TO_RESULT_INVOKE_MEMBER(directory, Exists));

  if (!exists) {
    return Ok{};
  }

  if (aCanceled) {
    return CollectEachFileAtomicCancelable(*directory, *aCanceled, aCallback);
  }

  return CollectEachFile(*directory, aCallback);
}

nsresult RepositoryStorageLayout::RemoveRepository(
    PersistenceType aPersistenceType) {
  QM_TRY_INSPECT(const auto& directory,
                 GetRepositoryDirectory(aPersistenceType));

  nsresult rv = directory->Remove(true);
  if (rv != NS_ERROR_FILE_NOT_FOUND && NS_FAILED(rv)) {
    return rv;
  }

  return NS_OK;
}

Result<OriginMetadata, nsresult> RepositoryStorageLayout::GetOriginMetadata(
    nsIFile& aOriginDirectory) {
  return mQuotaManager.GetRepositoryOriginMetadata(&aOriginDirectory);
}

Result<std::pair<FullOriginMetadata, bool>, nsresult>
RepositoryStorageLayout::LoadFullOriginMetadataWithRestoreAndStatus(
    nsIFile& aOriginDirectory) {
  return mQuotaManager.LoadRepositoryFullOriginMetadataWithRestoreAndStatus(
      &aOriginDirectory);
}

nsresult RepositoryStorageLayout::PersistOriginMetadata(
    nsIFile& aOriginDirectory, const FullOriginMetadata& aFullOriginMetadata) {
  return mQuotaManager.WriteRepositoryDirectoryMetadata2(aOriginDirectory,
                                                         aFullOriginMetadata);
}

}  // namespace mozilla::dom::quota
