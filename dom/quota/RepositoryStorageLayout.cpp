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

}  // namespace mozilla::dom::quota
