/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "RepositoryStorageLayout.h"

#include "FileUtils.h"
#include "OriginParser.h"
#include "SanitizationUtils.h"
#include "mozilla/BasePrincipal.h"
#include "mozilla/OriginAttributes.h"
#include "mozilla/ScopeExit.h"
#include "mozilla/SystemPrincipal.h"
#include "mozilla/dom/quota/Assertions.h"
#include "mozilla/dom/quota/CommonMetadata.h"
#include "mozilla/dom/quota/Constants.h"
#include "mozilla/dom/quota/PersistenceType.h"
#include "mozilla/dom/quota/PrincipalUtils.h"
#include "mozilla/dom/quota/QuotaCommon.h"
#include "mozilla/dom/quota/QuotaManager.h"
#include "mozilla/dom/quota/ResultExtensions.h"
#include "mozilla/ipc/BackgroundUtils.h"
#include "mozilla/ipc/PBackgroundSharedTypes.h"
#include "nsIFile.h"
#include "nsIPrincipal.h"
#include "nsIURI.h"
#include "nsNetUtil.h"

namespace mozilla::dom::quota {

RepositoryStorageLayout::RepositoryStorageLayout(QuotaManager& aQuotaManager)
    : mQuotaManager(aQuotaManager) {}

StorageLayout::Type RepositoryStorageLayout::GetType() const {
  return Type::Repository;
}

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

Result<Ok, nsresult> RepositoryStorageLayout::ArchiveOriginDataDirectory(
    nsIFile& aOriginDataDirectory, nsIFile& aArchiveDirectory) {
  // The caller decides which failures are expected, so that an origin data
  // directory that is already gone is not reported as an error here.
  return MOZ_TO_RESULT(aOriginDataDirectory.MoveTo(&aArchiveDirectory, u""_ns));
}

Result<nsCOMPtr<nsIFile>, nsresult>
RepositoryStorageLayout::GetRepositoryDirectory(
    PersistenceType aPersistenceType) const {
  return QM_NewLocalFile(mQuotaManager.GetStoragePath(aPersistenceType));
}

Result<Ok, nsresult> RepositoryStorageLayout::InitQuota(
    PersistenceTypes aScope, const InitQuotaCallback& aCallback) {
  AssertIsOnIOThread();

  mDirectoriesToRename.Clear();

  const auto clearDirectoriesToRename =
      MakeScopeExit([this] { mDirectoriesToRename.Clear(); });

  for (const PersistenceType persistenceType : aScope) {
    QM_TRY_INSPECT(const auto& directory,
                   GetRepositoryDirectory(persistenceType));

    QM_TRY_INSPECT(const bool& created, EnsureDirectory(*directory));

    (void)created;

    QM_TRY(CollectEachFile(
        *directory,
        [persistenceType,
         &aCallback](const nsCOMPtr<nsIFile>& aEntry) -> Result<Ok, nsresult> {
          QM_TRY_INSPECT(const auto& dirEntryKind, GetDirEntryKind(*aEntry));

          switch (dirEntryKind) {
            case nsIFileKind::ExistsAsDirectory:
              QM_TRY(aCallback(nsCOMPtr<nsIFile>(aEntry), persistenceType));
              break;

            case nsIFileKind::ExistsAsFile: {
              QM_TRY_INSPECT(const auto& leafName,
                             MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                                 nsAutoString, aEntry, GetLeafName));

              // Unknown files during initialization are now allowed.
              // Just warn if we find them.
              if (!IsOSMetadata(leafName) && !IsDotFile(leafName)) {
                UNKNOWN_FILE_WARNING(leafName);
              }

              break;
            }

            case nsIFileKind::DoesNotExist:
              // Ignore files that got removed externally while
              // iterating.
              break;
          }

          return Ok{};
        }));
  }

  // A directory cannot be renamed while its repository is being walked.
  const auto directoriesToRename = std::move(mDirectoriesToRename);

  for (const auto& directoryToRename : directoriesToRename) {
    // The directory is renamed in place, next to its siblings.
    QM_TRY_INSPECT(
        const auto& repositoryDirectory,
        MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
            nsCOMPtr<nsIFile>, directoryToRename.mDirectory, GetParent));

    QM_TRY_UNWRAP(
        auto targetDirectory,
        CloneFileAndAppend(*repositoryDirectory, directoryToRename.mName));

    QM_TRY_INSPECT(const bool& exists,
                   MOZ_TO_RESULT_INVOKE_MEMBER(targetDirectory, Exists));

    if (exists) {
      QM_TRY(MOZ_TO_RESULT(directoryToRename.mDirectory->Remove(true)));

      continue;
    }

    QM_TRY(MOZ_TO_RESULT(directoryToRename.mDirectory->RenameTo(
        nullptr, directoryToRename.mName)));

    QM_TRY(aCallback(std::move(targetDirectory),
                     directoryToRename.mPersistenceType));
  }

  return Ok{};
}

Result<bool, nsresult> RepositoryStorageLayout::AcceptOriginDataDirectory(
    nsIFile& aOriginDataDirectory, const OriginMetadata& aOriginMetadata) {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(const auto& leafName,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsAutoString, aOriginDataDirectory, GetLeafName));

  // FIXME(tt): The check for origin name consistency can
  // be removed once we have an upgrade to traverse origin data
  // directories and check through the directory metadata
  // files.
  const nsString expectedLeafName(
      MakeSanitizedOriginString(aOriginMetadata.mOrigin));

  if (expectedLeafName == leafName) {
    return true;
  }

  QM_WARNING(
      "The name of the origin directory (%s) doesn't "
      "match the sanitized origin string (%s) in the "
      "metadata file!",
      NS_ConvertUTF16toUTF8(leafName).get(),
      NS_ConvertUTF16toUTF8(expectedLeafName).get());

  // If it's the known case, we try to restore the
  // origin data directory name if it's possible.
  if (expectedLeafName.Equals(leafName + u"."_ns)) {
    mDirectoriesToRename.AppendElement(
        DirectoryToRename{&aOriginDataDirectory, expectedLeafName,
                          aOriginMetadata.mPersistenceType});

    return false;
  }

  // XXXtt: Try to restore the unknown cases base on the
  // content for their metadata files. Note that if the
  // restore fails, QM should maintain a list and ensure
  // they won't be accessed after initialization.

  return true;
}

Result<bool, nsresult> RepositoryStorageLayout::MayHaveOriginDataDirectories(
    PersistenceType aPersistenceType) {
  QM_TRY_INSPECT(const auto& directory,
                 GetRepositoryDirectory(aPersistenceType));

  QM_TRY_RETURN(MOZ_TO_RESULT_INVOKE_MEMBER(directory, Exists));
}

Result<Ok, nsresult> RepositoryStorageLayout::CollectOriginDataDirectories(
    PersistenceType aPersistenceType, const Atomic<bool>* aCanceled,
    const OriginDataDirectoryCallback& aCallback) {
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

nsresult RepositoryStorageLayout::RemovePrivateOriginDataDirectories() {
  QM_TRY_INSPECT(const auto& directory,
                 GetRepositoryDirectory(PERSISTENCE_TYPE_PRIVATE));

  nsresult rv = directory->Remove(true);
  if (rv != NS_ERROR_FILE_NOT_FOUND && NS_FAILED(rv)) {
    return rv;
  }

  return NS_OK;
}

Result<OriginMetadata, nsresult> RepositoryStorageLayout::GetOriginMetadata(
    nsIFile& aOriginDataDirectory) {
  QM_TRY_INSPECT(const auto& leafName,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsAutoString, aOriginDataDirectory, GetLeafName));

  // XXX Consider using QuotaManager::ParseOrigin here.
  nsCString spec;
  OriginAttributes attrs;
  nsCString originalSuffix;
  OriginParser::ResultType result = OriginParser::ParseOrigin(
      NS_ConvertUTF16toUTF8(leafName), spec, &attrs, originalSuffix);
  QM_TRY(MOZ_TO_RESULT(result == OriginParser::ValidOrigin));

  QM_TRY_INSPECT(
      const auto& principal,
      ([&spec, &attrs]() -> Result<nsCOMPtr<nsIPrincipal>, nsresult> {
        if (spec.EqualsLiteral(kChromeOrigin)) {
          return nsCOMPtr<nsIPrincipal>(SystemPrincipal::Get());
        }

        nsCOMPtr<nsIURI> uri;
        QM_TRY(MOZ_TO_RESULT(NS_NewURI(getter_AddRefs(uri), spec)));

        return nsCOMPtr<nsIPrincipal>(
            BasePrincipal::CreateContentPrincipal(uri, attrs));
      }()));
  QM_TRY(MOZ_TO_RESULT(principal));

  mozilla::ipc::PrincipalInfo principalInfo;
  QM_TRY(MOZ_TO_RESULT(
      mozilla::ipc::PrincipalToPrincipalInfo(principal, &principalInfo)));

  QM_TRY(MOZ_TO_RESULT(IsPrincipalInfoValid(principalInfo)),
         Err(NS_ERROR_MALFORMED_URI));

  QM_TRY_UNWRAP(auto principalMetadata, GetInfoFromValidatedPrincipalInfo(
                                            mQuotaManager, principalInfo));

  QM_TRY_INSPECT(const auto& parentDirectory,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsCOMPtr<nsIFile>, aOriginDataDirectory, GetParent));

  const auto maybePersistenceType =
      PersistenceTypeFromFile(*parentDirectory, fallible);
  QM_TRY(MOZ_TO_RESULT(maybePersistenceType.isSome()));

  return OriginMetadata{std::move(principalMetadata),
                        maybePersistenceType.value()};
}

Result<PersistenceType, nsresult> RepositoryStorageLayout::GetPersistenceType(
    nsIFile& aOriginDataDirectory) {
  QM_TRY_INSPECT(const auto& parentDirectory,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsCOMPtr<nsIFile>, aOriginDataDirectory, GetParent));

  const auto maybePersistenceType =
      PersistenceTypeFromFile(*parentDirectory, fallible);
  QM_TRY(OkIf(maybePersistenceType.isSome()), Err(NS_ERROR_FAILURE));

  return maybePersistenceType.value();
}

Result<nsCOMPtr<nsIFile>, nsresult>
RepositoryStorageLayout::GetMetadataDirectory(nsIFile& aOriginDataDirectory) {
  QM_TRY_RETURN(MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(nsCOMPtr<nsIFile>,
                                                  aOriginDataDirectory, Clone));
}

nsresult RepositoryStorageLayout::RestoreOriginMetadata(
    nsIFile& aOriginDataDirectory) {
  return mQuotaManager.RestoreDirectoryMetadata2(&aOriginDataDirectory);
}

}  // namespace mozilla::dom::quota
