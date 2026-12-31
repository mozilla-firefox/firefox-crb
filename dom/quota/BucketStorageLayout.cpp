/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "BucketStorageLayout.h"

#include "FileUtils.h"
#include "SanitizationUtils.h"
#include "mozIStorageConnection.h"
#include "mozIStorageStatement.h"
#include "mozilla/BasePrincipal.h"
#include "mozilla/SystemPrincipal.h"
#include "mozilla/dom/quota/Assertions.h"
#include "mozilla/dom/quota/ClientUsageArray.h"
#include "mozilla/dom/quota/CommonMetadata.h"
#include "mozilla/dom/quota/Constants.h"
#include "mozilla/dom/quota/Date.h"
#include "mozilla/dom/quota/PrincipalUtils.h"
#include "mozilla/dom/quota/QuotaCommon.h"
#include "mozilla/dom/quota/QuotaManager.h"
#include "mozilla/dom/quota/ResultExtensions.h"
#include "mozilla/ipc/BackgroundUtils.h"
#include "mozilla/ipc/PBackgroundSharedTypes.h"
#include "nsID.h"
#include "nsIFile.h"
#include "prtime.h"

namespace mozilla::dom::quota {

namespace {

constexpr auto kShedDirectoryName = u"shelves"_ns;
constexpr auto kPrivateShedDirectoryName = u"private-shelves"_ns;

constexpr auto kDefaultBucketName = u"_default"_ns;
constexpr auto kPermanentBucketName = u"_permanent"_ns;

// The sanitized form of the uuid:// prefix of a storage origin.
constexpr auto kSanitizedStorageOriginPrefix = u"uuid+++"_ns;

nsCString GenerateStorageOrigin() {
  return kUUIDOriginScheme + "://"_ns +
         NSID_TrimBracketsASCII(nsID::GenerateUUID());
}

Result<PrincipalMetadata, nsresult> PrincipalMetadataFromOrigin(
    QuotaManager& aQuotaManager, const nsACString& aOrigin) {
  QM_TRY_INSPECT(const auto& principal,
                 ([&aOrigin]() -> Result<nsCOMPtr<nsIPrincipal>, nsresult> {
                   if (aOrigin.EqualsLiteral(kChromeOrigin)) {
                     return nsCOMPtr<nsIPrincipal>(SystemPrincipal::Get());
                   }

                   return nsCOMPtr<nsIPrincipal>(
                       BasePrincipal::CreateContentPrincipal(aOrigin));
                 }()));
  QM_TRY(OkIf(principal), Err(NS_ERROR_MALFORMED_URI));

  mozilla::ipc::PrincipalInfo principalInfo;
  QM_TRY(MOZ_TO_RESULT(
      mozilla::ipc::PrincipalToPrincipalInfo(principal, &principalInfo)));

  QM_TRY(MOZ_TO_RESULT(IsPrincipalInfoValid(principalInfo)),
         Err(NS_ERROR_MALFORMED_URI));

  QM_TRY_RETURN(
      GetInfoFromValidatedPrincipalInfo(aQuotaManager, principalInfo));
}

Result<bool, nsresult> IsDirectory(nsIFile& aFile) {
  QM_TRY_INSPECT(const auto& dirEntryKind, GetDirEntryKind(aFile));

  return dirEntryKind == nsIFileKind::ExistsAsDirectory;
}

nsresult RemoveDirectoryIfExists(nsIFile& aDirectory) {
  nsresult rv = aDirectory.Remove(true);
  if (rv != NS_ERROR_FILE_NOT_FOUND && NS_FAILED(rv)) {
    return rv;
  }

  return NS_OK;
}

Result<bool, nsresult> IsInPrivateShed(nsIFile& aBucketDirectory) {
  QM_TRY_INSPECT(const auto& shelfDirectory,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsCOMPtr<nsIFile>, aBucketDirectory, GetParent));

  QM_TRY_INSPECT(const auto& shedDirectory,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(nsCOMPtr<nsIFile>,
                                                   shelfDirectory, GetParent));

  QM_TRY_INSPECT(const auto& shedName,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(nsAutoString, shedDirectory,
                                                   GetLeafName));

  return shedName.Equals(kPrivateShedDirectoryName);
}

}  // namespace

BucketStorageLayout::BucketStorageLayout(QuotaManager& aQuotaManager)
    : mQuotaManager(aQuotaManager), mMutex("BucketStorageLayout::mMutex") {}

// static
nsLiteralString BucketStorageLayout::ShedDirectoryName() {
  return kShedDirectoryName;
}

// static
nsLiteralString BucketStorageLayout::PrivateShedDirectoryName() {
  return kPrivateShedDirectoryName;
}

// static
nsLiteralString BucketStorageLayout::BucketNameFromPersistenceType(
    PersistenceType aPersistenceType) {
  switch (aPersistenceType) {
    case PERSISTENCE_TYPE_PERSISTENT:
      return kPermanentBucketName;

    case PERSISTENCE_TYPE_DEFAULT:
    case PERSISTENCE_TYPE_PRIVATE:
      return kDefaultBucketName;

    case PERSISTENCE_TYPE_INVALID:
    default:
      MOZ_CRASH("Bad persistence type value!");
  }
}

nsLiteralCString BucketStorageLayout::Name() const { return "bucket"_ns; }

nsresult BucketStorageLayout::Init(mozIStorageConnection& aConnection) {
  AssertIsOnIOThread();

  QM_TRY(MOZ_TO_RESULT(
      aConnection.ExecuteSimpleSQL("CREATE TABLE IF NOT EXISTS shelf"
                                   "( origin TEXT NOT NULL PRIMARY KEY"
                                   ", storage_origin TEXT NOT NULL UNIQUE"
                                   ");"_ns)));

  QM_TRY_INSPECT(
      const auto& stmt,
      MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
          nsCOMPtr<mozIStorageStatement>, aConnection, CreateStatement,
          "SELECT origin, storage_origin FROM shelf"_ns));

  nsTArray<std::pair<nsCString, nsCString>> rows;

  QM_TRY(
      CollectWhileHasResult(*stmt, [&rows](auto& stmt) -> Result<Ok, nsresult> {
        QM_TRY_INSPECT(const auto& origin,
                       MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(nsCString, stmt,
                                                         GetUTF8String, 0));
        QM_TRY_INSPECT(const auto& storageOrigin,
                       MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(nsCString, stmt,
                                                         GetUTF8String, 1));

        rows.EmplaceBack(origin, storageOrigin);

        return Ok{};
      }));

  {
    MutexAutoLock lock(mMutex);

    for (const auto& [origin, storageOrigin] : rows) {
      // A storage origin may have been assigned before the table was loaded,
      // for example by a request that resolved a path early. The table wins.
      if (auto assigned = mStorageOriginsByOrigin.Lookup(origin)) {
        if (assigned.Data() != storageOrigin) {
          mOriginsByShelfDirectoryName.Remove(
              MakeSanitizedOriginString(assigned.Data()));
        }
      }

      mStorageOriginsByOrigin.InsertOrUpdate(origin, storageOrigin);
      mRecordedOrigins.Insert(origin);
      mOriginsByShelfDirectoryName.InsertOrUpdate(
          MakeSanitizedOriginString(storageOrigin), origin);
    }
  }

  mConnection = &aConnection;

  // Without this, an origin whose row is missing would be given a new shelf
  // the first time it is used, and the data in its existing shelf would be
  // unreachable from then on.
  QM_WARNONLY_TRY(RecoverUnrecordedShelves());

  return NS_OK;
}

Result<Ok, nsresult> BucketStorageLayout::RecoverUnrecordedShelves() {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(const auto& shelvesDirectory,
                 GetShedDirectory(/* aPrivate */ false));

  QM_TRY_INSPECT(const bool& exists,
                 MOZ_TO_RESULT_INVOKE_MEMBER(shelvesDirectory, Exists));

  if (!exists) {
    return Ok{};
  }

  QM_TRY(CollectEachFile(
      *shelvesDirectory,
      [this](const nsCOMPtr<nsIFile>& aShelfDirectory) -> Result<Ok, nsresult> {
        QM_TRY_INSPECT(const bool& isShelfDirectory,
                       IsDirectory(*aShelfDirectory));

        if (!isShelfDirectory) {
          return Ok{};
        }

        QM_TRY_INSPECT(const auto& shelfName,
                       MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                           nsAutoString, aShelfDirectory, GetLeafName));

        if (!StringBeginsWith(shelfName, kSanitizedStorageOriginPrefix) ||
            GetOriginForShelfDirectoryName(shelfName)) {
          return Ok{};
        }

        QM_WARNONLY_TRY(RecoverShelf(*aShelfDirectory));

        return Ok{};
      }));

  return Ok{};
}

void BucketStorageLayout::Shutdown() {
  AssertIsOnIOThread();

  mConnection = nullptr;

  // storage.sqlite may be gone when storage is initialized again, so every
  // shelf has to be recorded again at that point. The storage origins are kept
  // so that directories resolved before the shutdown stay valid.
  MutexAutoLock lock(mMutex);

  mRecordedOrigins.Clear();
}

void BucketStorageLayout::StorageRemoved() {
  AssertIsOnIOThread();

  MutexAutoLock lock(mMutex);

  mStorageOriginsByOrigin.Clear();
  mRecordedOrigins.Clear();
  mOriginsByShelfDirectoryName.Clear();
}

Result<nsCOMPtr<nsIFile>, nsresult> BucketStorageLayout::GetShedDirectory(
    bool aPrivate) const {
  QM_TRY_UNWRAP(auto directory,
                QM_NewLocalFile(mQuotaManager.GetStoragePath()));

  QM_TRY(MOZ_TO_RESULT(directory->Append(aPrivate ? kPrivateShedDirectoryName
                                                  : kShedDirectoryName)));

  return directory;
}

Result<nsCString, nsresult> BucketStorageLayout::GetOrAssignStorageOrigin(
    const nsACString& aOrigin) const {
  MutexAutoLock lock(mMutex);

  if (auto assigned = mStorageOriginsByOrigin.Lookup(aOrigin)) {
    return assigned.Data();
  }

  nsCString storageOrigin = GenerateStorageOrigin();

  mStorageOriginsByOrigin.InsertOrUpdate(aOrigin, storageOrigin);
  mOriginsByShelfDirectoryName.InsertOrUpdate(
      MakeSanitizedOriginString(storageOrigin), nsCString(aOrigin));

  return storageOrigin;
}

Maybe<nsCString> BucketStorageLayout::GetOriginForShelfDirectoryName(
    const nsAString& aShelfDirectoryName) const {
  MutexAutoLock lock(mMutex);

  return mOriginsByShelfDirectoryName.MaybeGet(aShelfDirectoryName);
}

// static
BucketStorageLayout::BucketLocation
BucketStorageLayout::BucketLocationFromPersistenceType(
    PersistenceType aPersistenceType) {
  return {aPersistenceType == PERSISTENCE_TYPE_PRIVATE,
          BucketNameFromPersistenceType(aPersistenceType)};
}

// static
Result<PersistenceType, nsresult>
BucketStorageLayout::PersistenceTypeFromBucketLocation(
    bool aPrivate, const nsAString& aBucketName) {
  if (aBucketName.Equals(kDefaultBucketName)) {
    return aPrivate ? PERSISTENCE_TYPE_PRIVATE : PERSISTENCE_TYPE_DEFAULT;
  }

  QM_TRY(OkIf(!aPrivate && aBucketName.Equals(kPermanentBucketName)),
         Err(NS_ERROR_MALFORMED_URI));

  return PERSISTENCE_TYPE_PERSISTENT;
}

Result<nsCOMPtr<nsIFile>, nsresult> BucketStorageLayout::GetOriginDataDirectory(
    const OriginMetadata& aOriginMetadata) const {
  return GetBucketDirectory(
      aOriginMetadata,
      BucketLocationFromPersistenceType(aOriginMetadata.mPersistenceType));
}

Result<nsCOMPtr<nsIFile>, nsresult> BucketStorageLayout::GetBucketDirectory(
    const PrincipalMetadata& aPrincipalMetadata,
    const BucketLocation& aLocation) const {
  QM_TRY_UNWRAP(auto directory, GetShedDirectory(aLocation.mPrivate));

  // QuotaManager already keeps a synthesized storage origin for private
  // browsing origins for the lifetime of the session.
  if (aPrincipalMetadata.mIsPrivate) {
    QM_TRY(OkIf(StringBeginsWith(aPrincipalMetadata.mStorageOrigin,
                                 kUUIDOriginScheme)),
           Err(NS_ERROR_UNEXPECTED));

    QM_TRY(MOZ_TO_RESULT(directory->Append(
        MakeSanitizedOriginString(aPrincipalMetadata.mStorageOrigin))));
  } else {
    QM_TRY_INSPECT(const auto& storageOrigin,
                   GetOrAssignStorageOrigin(aPrincipalMetadata.mOrigin));

    QM_TRY(MOZ_TO_RESULT(
        directory->Append(MakeSanitizedOriginString(storageOrigin))));
  }

  QM_TRY(MOZ_TO_RESULT(directory->Append(aLocation.mBucketName)));

  return directory;
}

Result<Ok, nsresult> BucketStorageLayout::RecordShelf(
    const nsACString& aOrigin) {
  AssertIsOnIOThread();
  MOZ_ASSERT(mConnection);

  nsCString storageOrigin;
  {
    MutexAutoLock lock(mMutex);

    if (mRecordedOrigins.Contains(aOrigin)) {
      return Ok{};
    }

    auto assigned = mStorageOriginsByOrigin.Lookup(aOrigin);
    QM_TRY(OkIf(static_cast<bool>(assigned)), Err(NS_ERROR_UNEXPECTED));

    storageOrigin = assigned.Data();
  }

  QM_TRY_INSPECT(
      const auto& stmt,
      MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
          nsCOMPtr<mozIStorageStatement>, mConnection, CreateStatement,
          "INSERT OR REPLACE INTO shelf (origin, storage_origin) "
          "VALUES (:origin, :storage_origin)"_ns));

  QM_TRY(MOZ_TO_RESULT(stmt->BindUTF8StringByName("origin"_ns, aOrigin)));
  QM_TRY(MOZ_TO_RESULT(
      stmt->BindUTF8StringByName("storage_origin"_ns, storageOrigin)));
  QM_TRY(MOZ_TO_RESULT(stmt->Execute()));

  MutexAutoLock lock(mMutex);

  mRecordedOrigins.Insert(aOrigin);

  return Ok{};
}

Result<Ok, nsresult> BucketStorageLayout::RecoverShelf(
    nsIFile& aShelfDirectory) {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(const auto& shelfName,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsAutoString, aShelfDirectory, GetLeafName));

  QM_TRY(OkIf(StringBeginsWith(shelfName, kSanitizedStorageOriginPrefix)),
         Err(NS_ERROR_MALFORMED_URI));

  // Only the origin is needed, and storage may not be initialized yet.
  QM_TRY_INSPECT(const auto& fullOriginMetadata,
                 mQuotaManager.ReadFullOriginMetadata(aShelfDirectory));

  const nsCString storageOrigin =
      kUUIDOriginScheme + "://"_ns +
      NS_ConvertUTF16toUTF8(
          Substring(shelfName, kSanitizedStorageOriginPrefix.Length()));

  // A storage origin may have been assigned to the origin already, by a
  // request which resolved its directory before this shelf was seen. Such an
  // assignment gives way as long as nothing has been stored under it.
  Maybe<nsCString> unusedStorageOrigin;
  {
    MutexAutoLock lock(mMutex);

    if (const auto assigned =
            mStorageOriginsByOrigin.Lookup(fullOriginMetadata.mOrigin)) {
      // The origin already has another shelf, so this one cannot be reached.
      QM_TRY(OkIf(!mRecordedOrigins.Contains(fullOriginMetadata.mOrigin)),
             Err(NS_ERROR_FILE_ALREADY_EXISTS));

      unusedStorageOrigin.emplace(assigned.Data());
    }
  }

  if (unusedStorageOrigin) {
    QM_TRY_INSPECT(const auto& otherShelfDirectory,
                   GetShedDirectory(/* aPrivate */ false));

    QM_TRY(MOZ_TO_RESULT(otherShelfDirectory->Append(
        MakeSanitizedOriginString(*unusedStorageOrigin))));

    QM_TRY_INSPECT(const bool& otherShelfExists,
                   MOZ_TO_RESULT_INVOKE_MEMBER(otherShelfDirectory, Exists));

    QM_TRY(OkIf(!otherShelfExists), Err(NS_ERROR_FILE_ALREADY_EXISTS));
  }

  {
    MutexAutoLock lock(mMutex);

    if (unusedStorageOrigin) {
      mOriginsByShelfDirectoryName.Remove(
          MakeSanitizedOriginString(*unusedStorageOrigin));
    }

    mStorageOriginsByOrigin.InsertOrUpdate(fullOriginMetadata.mOrigin,
                                           storageOrigin);
    mOriginsByShelfDirectoryName.InsertOrUpdate(shelfName,
                                                fullOriginMetadata.mOrigin);
  }

  return RecordShelf(fullOriginMetadata.mOrigin);
}

Result<std::pair<nsCOMPtr<nsIFile>, bool>, nsresult>
BucketStorageLayout::InitOrigin(const OriginMetadata& aOriginMetadata,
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

Result<bool, nsresult> BucketStorageLayout::EnsureOriginDataDirectory(
    const OriginMetadata& aOriginMetadata, nsIFile& aOriginDataDirectory) {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(const bool& exists,
                 MOZ_TO_RESULT_INVOKE_MEMBER(aOriginDataDirectory, Exists));

  if (exists) {
    if (!aOriginMetadata.mIsPrivate) {
      // storage.sqlite may have been replaced since the shelf was recorded.
      QM_TRY(RecordShelf(aOriginMetadata.mOrigin));
    }

    return false;
  }

  if (!aOriginMetadata.mIsPrivate) {
    QM_TRY(OkIf(mQuotaManager.IsSanitizedOriginValid(NS_ConvertUTF16toUTF8(
               MakeSanitizedOriginString(aOriginMetadata.mOrigin)))),
           Err(NS_ERROR_FAILURE), [](const auto&) {
             QM_WARNING(
                 "Preventing creation of a new origin directory for an origin "
                 "which is not supported by our origin parser or is obsolete!");
           });

    // The shelf is recorded before its directory exists, so that an
    // interrupted creation leaves a row without a directory rather than a
    // directory that cannot be attributed to an origin.
    QM_TRY(RecordShelf(aOriginMetadata.mOrigin));
  }

  QM_TRY_RETURN(EnsureDirectory(aOriginDataDirectory));
}

Result<Ok, nsresult> BucketStorageLayout::RemoveOriginDataDirectory(
    nsIFile& aOriginDataDirectory) {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(const auto& shelfDirectory,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsCOMPtr<nsIFile>, aOriginDataDirectory, GetParent));

  // A removal which is retried must still get to the shelf.
  QM_TRY(QM_OR_ELSE_LOG_VERBOSE_IF(
      // Expression.
      mQuotaManager.RemoveOrDeferDirectoryRemoval(aOriginDataDirectory),
      // Predicate.
      IsSpecificError<NS_ERROR_FILE_NOT_FOUND>,
      // Fallback.
      ErrToDefaultOk<>));

  return RemoveShelfIfEmpty(*shelfDirectory);
}

Result<Ok, nsresult> BucketStorageLayout::OriginDataDirectoryRemoved(
    nsIFile& aOriginDataDirectory) {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(const auto& shelfDirectory,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsCOMPtr<nsIFile>, aOriginDataDirectory, GetParent));

  return RemoveShelfIfEmpty(*shelfDirectory);
}

Result<Ok, nsresult> BucketStorageLayout::ArchiveOriginDataDirectory(
    nsIFile& aOriginDataDirectory, nsIFile& aArchiveDirectory) {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(const auto& shelfDirectory,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsCOMPtr<nsIFile>, aOriginDataDirectory, GetParent));

  QM_TRY_INSPECT(const auto& shelfName,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(nsAutoString, shelfDirectory,
                                                   GetLeafName));

  // Buckets of different origins share their name, the shelf name is what
  // tells them apart.
  QM_TRY(MOZ_TO_RESULT(
      aOriginDataDirectory.MoveTo(&aArchiveDirectory, shelfName)));

  return RemoveShelfIfEmpty(*shelfDirectory);
}

Result<Ok, nsresult> BucketStorageLayout::RemoveShelfIfEmpty(
    nsIFile& aShelfDirectory) {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(const bool& exists,
                 MOZ_TO_RESULT_INVOKE_MEMBER(aShelfDirectory, Exists));

  if (exists) {
    // Neither the metadata file nor files left by the operating system keep a
    // shelf alive.
    bool hasChildren = false;
    QM_TRY(CollectEachFile(
        aShelfDirectory,
        [&hasChildren](const nsCOMPtr<nsIFile>& aFile) -> Result<Ok, nsresult> {
          QM_TRY_INSPECT(const bool& isDirectory, IsDirectory(*aFile));

          if (!isDirectory) {
            QM_TRY_INSPECT(const auto& leafName,
                           MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                               nsAutoString, aFile, GetLeafName));

            if (IsOSMetadata(leafName) || IsDotFile(leafName)) {
              return Ok{};
            }
          }

          hasChildren = true;
          return Ok{};
        }));

    if (hasChildren) {
      return Ok{};
    }

    QM_TRY(MOZ_TO_RESULT(aShelfDirectory.Remove(true)));
  }

  QM_TRY_INSPECT(const auto& shelfName,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsAutoString, aShelfDirectory, GetLeafName));

  // Shelves of private browsing origins are not tracked here.
  const auto maybeOrigin = GetOriginForShelfDirectoryName(shelfName);
  if (!maybeOrigin) {
    return Ok{};
  }

  const bool recorded = [&] {
    MutexAutoLock lock(mMutex);
    return mRecordedOrigins.Contains(*maybeOrigin);
  }();

  // Nothing was ever stored for the origin. Its storage origin is kept, since
  // a request which holds a lock for another bucket of the origin may have
  // resolved a path with it already.
  if (!exists && !recorded) {
    return Ok{};
  }

  if (recorded) {
    MOZ_ASSERT(mConnection);

    QM_TRY_INSPECT(
        const auto& stmt,
        MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
            nsCOMPtr<mozIStorageStatement>, mConnection, CreateStatement,
            "DELETE FROM shelf WHERE origin = :origin"_ns));

    QM_TRY(
        MOZ_TO_RESULT(stmt->BindUTF8StringByName("origin"_ns, *maybeOrigin)));
    QM_TRY(MOZ_TO_RESULT(stmt->Execute()));
  }

  MutexAutoLock lock(mMutex);

  mStorageOriginsByOrigin.Remove(*maybeOrigin);
  mRecordedOrigins.Remove(*maybeOrigin);
  mOriginsByShelfDirectoryName.Remove(shelfName);

  return Ok{};
}

Result<Ok, nsresult> BucketStorageLayout::InitQuota(
    PersistenceTypes aScope, const InitQuotaCallback& aCallback) {
  AssertIsOnIOThread();

  mDirectoriesToRepair.Clear();

  // A shelf is visited once, whichever of its buckets are asked for.
  for (const bool isPrivate : {false, true}) {
    nsTArray<nsLiteralString> bucketNames;

    for (const PersistenceType persistenceType : aScope) {
      const auto location = BucketLocationFromPersistenceType(persistenceType);

      if (location.mPrivate == isPrivate) {
        bucketNames.AppendElement(location.mBucketName);
      }
    }

    if (bucketNames.IsEmpty()) {
      continue;
    }

    QM_TRY_INSPECT(const auto& shedDirectory, GetShedDirectory(isPrivate));

    QM_TRY_INSPECT(const bool& created, EnsureDirectory(*shedDirectory));

    (void)created;

    QM_TRY(CollectBucketDirectories(
        isPrivate, bucketNames, /* aCanceled */ nullptr,
        [isPrivate, &aCallback](
            nsCOMPtr<nsIFile>&& aBucketDirectory,
            const nsAString& aBucketName) -> Result<Ok, nsresult> {
          QM_TRY_INSPECT(
              const PersistenceType& persistenceType,
              PersistenceTypeFromBucketLocation(isPrivate, aBucketName));

          return aCallback(std::move(aBucketDirectory), persistenceType);
        }));
  }

  const auto directoriesToRepair = std::move(mDirectoriesToRepair);

  for (const auto& directoryToRepair : directoriesToRepair) {
    QM_TRY(MOZ_TO_RESULT(RestoreOriginMetadata(*directoryToRepair)));

    QM_TRY_INSPECT(const PersistenceType& persistenceType,
                   GetPersistenceType(*directoryToRepair));

    QM_TRY(aCallback(nsCOMPtr<nsIFile>(directoryToRepair), persistenceType));
  }

  return Ok{};
}

Result<bool, nsresult> BucketStorageLayout::AcceptOriginDataDirectory(
    nsIFile& aOriginDataDirectory, const OriginMetadata& aOriginMetadata) {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(const auto& shelfDirectory,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsCOMPtr<nsIFile>, aOriginDataDirectory, GetParent));

  QM_TRY_INSPECT(const auto& shelfName,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(nsAutoString, shelfDirectory,
                                                   GetLeafName));

  // The shelf of a private browsing origin is named by the storage origin in
  // its metadata, and nothing else knows the origin.
  QM_TRY_INSPECT(const bool& isPrivate, IsInPrivateShed(aOriginDataDirectory));

  if (isPrivate) {
    if (shelfName.Equals(
            MakeSanitizedOriginString(aOriginMetadata.mStorageOrigin))) {
      return true;
    }

    QM_WARNING(
        "The metadata of a private browsing shelf doesn't belong to it!");

    return false;
  }

  const auto maybeOrigin = GetOriginForShelfDirectoryName(shelfName);

  if (maybeOrigin && *maybeOrigin == aOriginMetadata.mOrigin) {
    return true;
  }

  QM_WARNING(
      "The origin in the metadata of a shelf doesn't match the origin the "
      "shelf is recorded for!");

  if (!maybeOrigin) {
    return false;
  }

  // The shelf table is what directories are resolved with, so it wins and the
  // metadata is written anew from it.
  mDirectoriesToRepair.AppendElement(&aOriginDataDirectory);

  return false;
}

Result<bool, nsresult> BucketStorageLayout::MayHaveOriginDataDirectories(
    PersistenceType aPersistenceType) {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(
      const auto& directory,
      GetShedDirectory(
          BucketLocationFromPersistenceType(aPersistenceType).mPrivate));

  QM_TRY_RETURN(MOZ_TO_RESULT_INVOKE_MEMBER(directory, Exists));
}

Result<Ok, nsresult> BucketStorageLayout::CollectOriginDataDirectories(
    PersistenceType aPersistenceType, const Atomic<bool>* aCanceled,
    const OriginDataDirectoryCallback& aCallback) {
  AssertIsOnIOThread();

  const auto location = BucketLocationFromPersistenceType(aPersistenceType);

  return CollectBucketDirectories(
      location.mPrivate, Span(&location.mBucketName, 1), aCanceled,
      [&aCallback](nsCOMPtr<nsIFile>&& aBucketDirectory,
                   const nsAString&) -> Result<Ok, nsresult> {
        return aCallback(std::move(aBucketDirectory));
      });
}

Result<Ok, nsresult> BucketStorageLayout::CollectBucketDirectories(
    bool aPrivate, Span<const nsLiteralString> aBucketNames,
    const Atomic<bool>* aCanceled, const BucketDirectoryCallback& aCallback) {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(const auto& shedDirectory, GetShedDirectory(aPrivate));

  QM_TRY_INSPECT(const bool& exists,
                 MOZ_TO_RESULT_INVOKE_MEMBER(shedDirectory, Exists));

  if (!exists) {
    return Ok{};
  }

  const auto body =
      [this, aPrivate, aBucketNames, &aCallback](
          const nsCOMPtr<nsIFile>& aShelfDirectory) -> Result<Ok, nsresult> {
    QM_TRY_INSPECT(const bool& isShelfDirectory, IsDirectory(*aShelfDirectory));

    if (!isShelfDirectory) {
      return Ok{};
    }

    QM_TRY_INSPECT(const auto& shelfName,
                   MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                       nsAutoString, aShelfDirectory, GetLeafName));

    Maybe<bool> attributed;

    for (const auto& bucketName : aBucketNames) {
      QM_TRY_UNWRAP(auto bucketDirectory,
                    CloneFileAndAppend(*aShelfDirectory, bucketName));

      QM_TRY_INSPECT(const bool& isBucketDirectory,
                     IsDirectory(*bucketDirectory));

      if (!isBucketDirectory) {
        continue;
      }

      if (!aPrivate && attributed.isNothing()) {
        if (const auto maybeOrigin =
                GetOriginForShelfDirectoryName(shelfName)) {
          // storage.sqlite may have been replaced since the shelf was
          // recorded.
          QM_WARNONLY_TRY(RecordShelf(*maybeOrigin));

          attributed.emplace(true);
        } else {
          // A shelf without a row cannot be attributed to an origin unless it
          // still has a readable metadata file.
          QM_WARNONLY_TRY_UNWRAP(const auto recovered,
                                 RecoverShelf(*aShelfDirectory));

          attributed.emplace(recovered.isSome());
        }
      }

      if (!aPrivate && !*attributed) {
        UNKNOWN_FILE_WARNING(shelfName);
        break;
      }

      QM_TRY(aCallback(std::move(bucketDirectory), bucketName));
    }

    return Ok{};
  };

  if (aCanceled) {
    QM_TRY(CollectEachFileAtomicCancelable(*shedDirectory, *aCanceled, body));
  } else {
    QM_TRY(CollectEachFile(*shedDirectory, body));
  }

  return Ok{};
}

nsresult BucketStorageLayout::RemoveOriginDataDirectories(
    PersistenceType aPersistenceType) {
  AssertIsOnIOThread();

  return RemoveBucketDirectories(
      BucketLocationFromPersistenceType(aPersistenceType));
}

nsresult BucketStorageLayout::RemoveBucketDirectories(
    const BucketLocation& aLocation) {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(const auto& shelvesDirectory,
                 GetShedDirectory(aLocation.mPrivate));

  // The shelves of the private shed only have the one bucket.
  if (aLocation.mPrivate) {
    return RemoveDirectoryIfExists(*shelvesDirectory);
  }

  QM_TRY_INSPECT(const bool& exists,
                 MOZ_TO_RESULT_INVOKE_MEMBER(shelvesDirectory, Exists));

  if (!exists) {
    return NS_OK;
  }

  QM_TRY(CollectEachFile(
      *shelvesDirectory,
      [this, &aLocation](
          const nsCOMPtr<nsIFile>& aShelfDirectory) -> Result<Ok, nsresult> {
        QM_TRY_INSPECT(const bool& isShelfDirectory,
                       IsDirectory(*aShelfDirectory));

        if (!isShelfDirectory) {
          return Ok{};
        }

        QM_TRY_INSPECT(const auto& shelfName,
                       MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                           nsAutoString, aShelfDirectory, GetLeafName));

        if (!StringBeginsWith(shelfName, kSanitizedStorageOriginPrefix)) {
          return Ok{};
        }

        QM_TRY_INSPECT(
            const auto& bucketDirectory,
            CloneFileAndAppend(*aShelfDirectory, aLocation.mBucketName));

        QM_TRY(MOZ_TO_RESULT(RemoveDirectoryIfExists(*bucketDirectory)));

        return RemoveShelfIfEmpty(*aShelfDirectory);
      }));

  return NS_OK;
}

Result<PersistenceType, nsresult> BucketStorageLayout::GetPersistenceType(
    nsIFile& aBucketDirectory) {
  QM_TRY_INSPECT(const auto& bucketName,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsAutoString, aBucketDirectory, GetLeafName));

  QM_TRY_INSPECT(const bool& isPrivate, IsInPrivateShed(aBucketDirectory));

  return PersistenceTypeFromBucketLocation(isPrivate, bucketName);
}

Result<nsCString, nsresult> BucketStorageLayout::GetOriginOfShelf(
    nsIFile& aShelfDirectory, bool aPrivate) {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(const auto& shelfName,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsAutoString, aShelfDirectory, GetLeafName));

  QM_TRY(OkIf(StringBeginsWith(shelfName, kSanitizedStorageOriginPrefix)),
         Err(NS_ERROR_MALFORMED_URI));

  if (const auto maybeOrigin = GetOriginForShelfDirectoryName(shelfName)) {
    return *maybeOrigin;
  }

  // The shelf of a private browsing origin is named by the storage
  // origin QuotaManager keeps for it.
  QM_TRY_RETURN(QM_OR_ELSE_WARN(
      // Expression.
      mQuotaManager.GetOriginFromStorageOrigin(
          kUUIDOriginScheme + "://"_ns +
          NS_ConvertUTF16toUTF8(
              Substring(shelfName, kSanitizedStorageOriginPrefix.Length()))),
      // Fallback.
      ([&](const nsresult rv) -> Result<nsCString, nsresult> {
        QM_TRY(OkIf(!aPrivate), Err(NS_ERROR_MALFORMED_URI));

        QM_TRY(RecoverShelf(aShelfDirectory));

        const auto maybeOrigin = GetOriginForShelfDirectoryName(shelfName);
        QM_TRY(OkIf(maybeOrigin.isSome()), Err(NS_ERROR_MALFORMED_URI));

        return *maybeOrigin;
      })));
}

Result<OriginMetadata, nsresult> BucketStorageLayout::GetOriginMetadata(
    nsIFile& aOriginDataDirectory) {
  AssertIsOnIOThread();

  QM_TRY_INSPECT(const PersistenceType& persistenceType,
                 GetPersistenceType(aOriginDataDirectory));

  QM_TRY_INSPECT(const auto& shelfDirectory,
                 MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                     nsCOMPtr<nsIFile>, aOriginDataDirectory, GetParent));

  QM_TRY_INSPECT(const auto& origin,
                 GetOriginOfShelf(*shelfDirectory,
                                  persistenceType == PERSISTENCE_TYPE_PRIVATE));

  QM_TRY_UNWRAP(auto principalMetadata,
                PrincipalMetadataFromOrigin(mQuotaManager, origin));

  return OriginMetadata{std::move(principalMetadata), persistenceType};
}

Result<nsCOMPtr<nsIFile>, nsresult> BucketStorageLayout::GetMetadataDirectory(
    nsIFile& aOriginDataDirectory) {
  QM_TRY_RETURN(MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
      nsCOMPtr<nsIFile>, aOriginDataDirectory, GetParent));
}

nsresult BucketStorageLayout::RestoreOriginMetadata(
    nsIFile& aOriginDataDirectory) {
  AssertIsOnIOThread();

  // The metadata file is unusable, so the origin can only come from the shelf
  // table.
  QM_TRY_UNWRAP(auto originMetadata, GetOriginMetadata(aOriginDataDirectory));

  QM_TRY_INSPECT(
      const int64_t& lastModifiedTime,
      MOZ_TO_RESULT_INVOKE_MEMBER(aOriginDataDirectory, GetLastModifiedTime));

  const int64_t timestamp = lastModifiedTime * int64_t(PR_USEC_PER_MSEC);

  FullOriginMetadata restoredMetadata{
      std::move(originMetadata),
      OriginStateMetadata{timestamp, Date::FromTimestamp(timestamp).ToDays(),
                          /* aAccessed */ true,
                          /* aPersisted */ false,
                          /* aDirty */ false},
      ClientUsageArray(), /* aUsage */ 0, kNoQuotaVersion};

  QM_TRY(MOZ_TO_RESULT(mQuotaManager.CreateDirectoryMetadata2(
      aOriginDataDirectory, restoredMetadata)));

  return NS_OK;
}

}  // namespace mozilla::dom::quota
