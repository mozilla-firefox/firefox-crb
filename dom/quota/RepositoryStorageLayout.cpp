/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "RepositoryStorageLayout.h"

#include "SanitizationUtils.h"
#include "mozilla/dom/quota/Assertions.h"
#include "mozilla/dom/quota/CommonMetadata.h"
#include "mozilla/dom/quota/QuotaCommon.h"
#include "mozilla/dom/quota/QuotaManager.h"
#include "mozilla/dom/quota/ResultExtensions.h"
#include "nsIFile.h"

namespace mozilla::dom::quota {

RepositoryStorageLayout::RepositoryStorageLayout(QuotaManager& aQuotaManager)
    : mQuotaManager(aQuotaManager) {}

nsLiteralCString RepositoryStorageLayout::Name() const {
  return "repository"_ns;
}

nsresult RepositoryStorageLayout::Init(mozIStorageConnection& aConnection) {
  // Paths are a pure function of the origin, there is no state to load.
  return NS_OK;
}

void RepositoryStorageLayout::Shutdown() {}

void RepositoryStorageLayout::StorageRemoved() {}

Result<nsCOMPtr<nsIFile>, nsresult>
RepositoryStorageLayout::GetOriginDataDirectory(
    const OriginMetadata& aOriginMetadata) const {
  QM_TRY_UNWRAP(auto directory, QM_NewLocalFile(mQuotaManager.GetStoragePath(
                                    aOriginMetadata.mPersistenceType)));

  QM_TRY(MOZ_TO_RESULT(directory->Append(
      MakeSanitizedOriginString(aOriginMetadata.mStorageOrigin))));

  return directory;
}

Maybe<nsString> RepositoryStorageLayout::GetSanitizedOriginDataDirectoryName(
    const OriginMetadata& aOriginMetadata) const {
  return Some(nsString(MakeSanitizedOriginString(aOriginMetadata.mOrigin)));
}

Result<std::pair<nsCOMPtr<nsIFile>, bool>, nsresult>
RepositoryStorageLayout::InitOrigin(const OriginMetadata& aOriginMetadata,
                                    bool aCreateIfNonExistent) {
  AssertIsOnIOThread();

  QM_TRY_UNWRAP(auto directory, GetOriginDataDirectory(aOriginMetadata));

  if (!aCreateIfNonExistent) {
    return std::pair(std::move(directory), false);
  }

  QM_TRY_INSPECT(const bool& created,
                 EnsureOriginDataDirectory(aOriginMetadata, *directory));

  return std::pair(std::move(directory), created);
}

Result<bool, nsresult> RepositoryStorageLayout::EnsureOriginDataDirectory(
    const OriginMetadata& aOriginMetadata, nsIFile& aOriginDataDirectory) {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(const bool& exists,
                 MOZ_TO_RESULT_INVOKE_MEMBER(aOriginDataDirectory, Exists));

  if (!exists) {
    QM_TRY_INSPECT(const auto& leafName,
                   MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                       nsString, aOriginDataDirectory, GetLeafName)
                       .map([](const auto& leafName) {
                         return NS_ConvertUTF16toUTF8(leafName);
                       }));

    QM_TRY(OkIf(mQuotaManager.IsSanitizedOriginValid(leafName)),
           Err(NS_ERROR_FAILURE), [](const auto&) {
             QM_WARNING(
                 "Preventing creation of a new origin directory which is not "
                 "supported by our origin parser or is obsolete!");
           });
  }

  QM_TRY_RETURN(EnsureDirectory(aOriginDataDirectory));
}

Result<Ok, nsresult> RepositoryStorageLayout::RemoveOriginDataDirectory(
    nsIFile& aOriginDataDirectory) {
  return mQuotaManager.RemoveOrDeferDirectoryRemoval(aOriginDataDirectory);
}

Result<Ok, nsresult> RepositoryStorageLayout::OriginDataDirectoryRemoved(
    nsIFile& aOriginDataDirectory) {
  return Ok{};
}

}  // namespace mozilla::dom::quota
