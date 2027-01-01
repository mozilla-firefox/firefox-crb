/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "QuotaManagerDependencyFixture.h"
#include "QuotaManagerTestHelpers.h"
#include "gtest/gtest.h"
#include "mozilla/BasePrincipal.h"
#include "mozilla/ScopeExit.h"
#include "mozilla/dom/quota/BucketStorageLayout.h"
#include "mozilla/dom/quota/ClientUsageArray.h"
#include "mozilla/dom/quota/CommonMetadata.h"
#include "mozilla/dom/quota/Constants.h"
#include "mozilla/dom/quota/Date.h"
#include "mozilla/dom/quota/PrincipalUtils.h"
#include "mozilla/dom/quota/QuotaCommon.h"
#include "mozilla/dom/quota/QuotaManager.h"
#include "mozilla/dom/quota/ResultExtensions.h"
#include "mozilla/gtest/MozAssertions.h"
#include "mozilla/ipc/BackgroundUtils.h"
#include "mozilla/ipc/PBackgroundSharedTypes.h"
#include "nsIFile.h"
#include "nsIPrefBranch.h"
#include "nsIPrefService.h"
#include "nsIPrincipal.h"
#include "prtime.h"

namespace mozilla::dom::quota::test {

namespace {

constexpr auto kLayoutPref = "dom.quotaManager.shelfBucketLayout.enabled";

nsString GetLeafName(nsIFile& aFile) {
  nsString leafName;
  EXPECT_NS_SUCCEEDED(aFile.GetLeafName(leafName));
  return leafName;
}

nsCOMPtr<nsIFile> GetParent(nsIFile& aFile) {
  nsCOMPtr<nsIFile> parent;
  EXPECT_NS_SUCCEEDED(aFile.GetParent(getter_AddRefs(parent)));
  return parent;
}

bool Exists(nsIFile& aFile) {
  bool exists = false;
  EXPECT_NS_SUCCEEDED(aFile.Exists(&exists));
  return exists;
}

OriginMetadata WithPersistenceType(OriginMetadata aOriginMetadata,
                                   PersistenceType aPersistenceType) {
  aOriginMetadata.mPersistenceType = aPersistenceType;
  return aOriginMetadata;
}

// The metadata of an origin in private browsing, for which QuotaManager
// synthesizes a storage origin.
OriginMetadata GetPrivateOriginMetadata(const nsACString& aOrigin) {
  nsCOMPtr<nsIPrincipal> principal =
      BasePrincipal::CreateContentPrincipal(aOrigin);
  EXPECT_TRUE(principal);

  mozilla::ipc::PrincipalInfo principalInfo;
  EXPECT_NS_SUCCEEDED(
      mozilla::ipc::PrincipalToPrincipalInfo(principal, &principalInfo));

  QuotaManager* quotaManager = QuotaManager::Get();
  EXPECT_TRUE(quotaManager);

  auto principalMetadataOrErr =
      GetInfoFromValidatedPrincipalInfo(*quotaManager, principalInfo);
  EXPECT_TRUE(principalMetadataOrErr.isOk());

  auto principalMetadata = principalMetadataOrErr.unwrap();
  EXPECT_TRUE(principalMetadata.mIsPrivate);

  return OriginMetadata{std::move(principalMetadata), PERSISTENCE_TYPE_PRIVATE};
}

void CreateOriginDataDirectory(QuotaManager& aQuotaManager,
                               const OriginMetadata& aOriginMetadata,
                               nsCOMPtr<nsIFile>& aDirectory) {
  QM_TRY_UNWRAP(auto originDirectory,
                aQuotaManager.EnsureOriginDataDirectory(aOriginMetadata),
                QM_TEST_FAIL);

  aDirectory = std::move(originDirectory.first);
  EXPECT_TRUE(originDirectory.second);
}

uint32_t CountOriginDataDirectories(QuotaManager& aQuotaManager,
                                    PersistenceType aPersistenceType) {
  uint32_t count = 0;
  QM_TRY(aQuotaManager.CollectOriginDataDirectories(
             aPersistenceType, nullptr,
             [&count, aPersistenceType](
                 nsCOMPtr<nsIFile>&& aDirectory) -> Result<Ok, nsresult> {
               EXPECT_EQ(GetLeafName(*aDirectory),
                         BucketStorageLayout::BucketNameFromPersistenceType(
                             aPersistenceType));
               count++;
               return Ok{};
             }),
         0u);
  return count;
}

}  // namespace

// The pref is read when QuotaManager is created, so it has to be flipped
// before the fixture creates it.
class TestBucketStorageLayout : public QuotaManagerDependencyFixture {
 public:
  static void SetUpTestCase() {
    // Data of the repository layout left behind by other tests would keep
    // QuotaManager from using the bucket layout.
    ASSERT_NO_FATAL_FAILURE(InitializeFixture());
    ASSERT_NO_FATAL_FAILURE(ClearStorage());
    ASSERT_NO_FATAL_FAILURE(ShutdownFixture());

    nsCOMPtr<nsIPrefBranch> prefs = do_GetService(NS_PREFSERVICE_CONTRACTID);
    prefs->SetBoolPref(kLayoutPref, true);

    ASSERT_NO_FATAL_FAILURE(InitializeFixture());
  }

  static void TearDownTestCase() {
    ASSERT_NO_FATAL_FAILURE(ShutdownFixture());

    nsCOMPtr<nsIPrefBranch> prefs = do_GetService(NS_PREFSERVICE_CONTRACTID);
    prefs->ClearUserPref(kLayoutPref);
  }

  void SetUp() override { ASSERT_NO_FATAL_FAILURE(ClearStorage()); }

  void TearDown() override { ASSERT_NO_FATAL_FAILURE(ClearStorage()); }
};

// A profile which only holds data of the repository layout keeps using that
// layout when the bucket layout is asked for.
class TestBucketStorageLayoutFallback : public QuotaManagerDependencyFixture {
 public:
  static void SetUpTestCase() {
    ASSERT_NO_FATAL_FAILURE(InitializeFixture());
    ASSERT_NO_FATAL_FAILURE(ClearStorage());
    ASSERT_NO_FATAL_FAILURE(InitializeStorage());

    PerformOnIOThread([]() {
      QuotaManager* quotaManager = QuotaManager::Get();
      ASSERT_TRUE(quotaManager);

      nsCOMPtr<nsIFile> directory;
      ASSERT_NO_FATAL_FAILURE(CreateOriginDataDirectory(
          *quotaManager,
          GetOriginMetadata(""_ns, "example.com"_ns, "https://example.com"_ns),
          directory));
    });

    ASSERT_NO_FATAL_FAILURE(ShutdownFixture());

    nsCOMPtr<nsIPrefBranch> prefs = do_GetService(NS_PREFSERVICE_CONTRACTID);
    prefs->SetBoolPref(kLayoutPref, true);

    ASSERT_NO_FATAL_FAILURE(InitializeFixture());
  }

  static void TearDownTestCase() {
    ASSERT_NO_FATAL_FAILURE(ClearStorage());
    ASSERT_NO_FATAL_FAILURE(ShutdownFixture());

    nsCOMPtr<nsIPrefBranch> prefs = do_GetService(NS_PREFSERVICE_CONTRACTID);
    prefs->ClearUserPref(kLayoutPref);
  }
};

TEST_F(TestBucketStorageLayoutFallback, RepositoryDataKeepsRepositoryLayout) {
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  PerformOnIOThread([]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    QM_TRY_INSPECT(const auto& directory,
                   quotaManager->GetOriginDataDirectory(GetOriginMetadata(
                       ""_ns, "example.com"_ns, "https://example.com"_ns)),
                   QM_TEST_FAIL);

    EXPECT_TRUE(Exists(*directory));
    EXPECT_TRUE(GetLeafName(*GetParent(*directory)).EqualsLiteral("default"));
  });
}

TEST(BucketStorageLayoutStatics, BucketNames)
{
  EXPECT_TRUE(BucketStorageLayout::BucketNameFromPersistenceType(
                  PERSISTENCE_TYPE_DEFAULT)
                  .EqualsLiteral("_default"));
  EXPECT_TRUE(BucketStorageLayout::BucketNameFromPersistenceType(
                  PERSISTENCE_TYPE_PRIVATE)
                  .EqualsLiteral("_default"));
  EXPECT_TRUE(BucketStorageLayout::BucketNameFromPersistenceType(
                  PERSISTENCE_TYPE_PERSISTENT)
                  .EqualsLiteral("_permanent"));
}

// Origin data directories are <storage>/shelves/<shelf>/<bucket>. The shelf is
// named by a synthesized storage origin, is stable for an origin and is
// shared by its buckets.
TEST_F(TestBucketStorageLayout, OriginDataDirectoryShape) {
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  PerformOnIOThread([]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    const auto defaultMetadata =
        GetOriginMetadata(""_ns, "example.com"_ns, "https://example.com"_ns);

    QM_TRY_INSPECT(const auto& defaultDirectory,
                   quotaManager->GetOriginDataDirectory(defaultMetadata),
                   QM_TEST_FAIL);

    EXPECT_TRUE(GetLeafName(*defaultDirectory).EqualsLiteral("_default"));

    const auto shelfDirectory = GetParent(*defaultDirectory);
    ASSERT_TRUE(shelfDirectory);

    const nsString shelfName = GetLeafName(*shelfDirectory);
    EXPECT_TRUE(StringBeginsWith(shelfName, u"uuid+++"_ns));
    EXPECT_EQ(shelfName.Length(), 43u);
    EXPECT_EQ(shelfName.Find(u"example"_ns), kNotFound);

    const auto shelvesDirectory = GetParent(*shelfDirectory);
    ASSERT_TRUE(shelvesDirectory);
    EXPECT_EQ(GetLeafName(*shelvesDirectory),
              BucketStorageLayout::ShedDirectoryName());

    QM_TRY_INSPECT(const auto& storagePath,
                   MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                       nsString, GetParent(*shelvesDirectory), GetPath),
                   QM_TEST_FAIL);
    EXPECT_EQ(storagePath, quotaManager->GetStoragePath());

    QM_TRY_INSPECT(const auto& persistentDirectory,
                   quotaManager->GetOriginDataDirectory(WithPersistenceType(
                       defaultMetadata, PERSISTENCE_TYPE_PERSISTENT)),
                   QM_TEST_FAIL);

    EXPECT_TRUE(GetLeafName(*persistentDirectory).EqualsLiteral("_permanent"));
    EXPECT_EQ(GetLeafName(*GetParent(*persistentDirectory)), shelfName);

    QM_TRY_INSPECT(const auto& defaultDirectoryAgain,
                   quotaManager->GetOriginDataDirectory(defaultMetadata),
                   QM_TEST_FAIL);

    bool equals = false;
    ASSERT_NS_SUCCEEDED(
        defaultDirectory->Equals(defaultDirectoryAgain, &equals));
    EXPECT_TRUE(equals);

    const auto otherMetadata =
        GetOriginMetadata(""_ns, "example.org"_ns, "https://example.org"_ns);

    QM_TRY_INSPECT(const auto& otherDirectory,
                   quotaManager->GetOriginDataDirectory(otherMetadata),
                   QM_TEST_FAIL);

    EXPECT_NE(GetLeafName(*GetParent(*otherDirectory)), shelfName);
  });
}

// A private browsing origin gets a shelf of its own in the private shed, next
// to the regular shed, and uses the _default bucket there. Clearing the private
// repository removes that tree and nothing else.
TEST_F(TestBucketStorageLayout, PrivateOriginsUseSeparateTree) {
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  const auto defaultMetadata =
      GetOriginMetadata(""_ns, "example.com"_ns, "https://example.com"_ns);

  const auto privateMetadata =
      GetPrivateOriginMetadata("https://example.com^privateBrowsingId=1"_ns);

  PerformOnIOThread([&defaultMetadata, &privateMetadata]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    nsCOMPtr<nsIFile> defaultDirectory;
    ASSERT_NO_FATAL_FAILURE(CreateOriginDataDirectory(
        *quotaManager, defaultMetadata, defaultDirectory));

    nsCOMPtr<nsIFile> privateDirectory;
    ASSERT_NO_FATAL_FAILURE(CreateOriginDataDirectory(
        *quotaManager, privateMetadata, privateDirectory));

    EXPECT_TRUE(GetLeafName(*privateDirectory).EqualsLiteral("_default"));

    const auto privateShelfDirectory = GetParent(*privateDirectory);
    ASSERT_TRUE(privateShelfDirectory);
    EXPECT_TRUE(
        StringBeginsWith(GetLeafName(*privateShelfDirectory), u"uuid+++"_ns));
    EXPECT_NE(GetLeafName(*privateShelfDirectory),
              GetLeafName(*GetParent(*defaultDirectory)));

    const auto privateShelvesDirectory = GetParent(*privateShelfDirectory);
    ASSERT_TRUE(privateShelvesDirectory);
    EXPECT_EQ(GetLeafName(*privateShelvesDirectory),
              BucketStorageLayout::PrivateShedDirectoryName());

    QM_TRY_INSPECT(const auto& privateShedParentPath,
                   MOZ_TO_RESULT_INVOKE_MEMBER_TYPED(
                       nsString, GetParent(*privateShelvesDirectory), GetPath),
                   QM_TEST_FAIL);
    EXPECT_EQ(privateShedParentPath, quotaManager->GetStoragePath());

    QM_TRY_INSPECT(const auto& resolvedMetadata,
                   quotaManager->GetOriginMetadata(privateDirectory),
                   QM_TEST_FAIL);
    EXPECT_TRUE(resolvedMetadata.Equals(privateMetadata));

    EXPECT_EQ(
        CountOriginDataDirectories(*quotaManager, PERSISTENCE_TYPE_DEFAULT),
        1u);
    EXPECT_EQ(
        CountOriginDataDirectories(*quotaManager, PERSISTENCE_TYPE_PRIVATE),
        1u);

    ASSERT_NS_SUCCEEDED(quotaManager->RemovePrivateOriginDataDirectories());

    EXPECT_FALSE(Exists(*privateShelvesDirectory));
    EXPECT_TRUE(Exists(*defaultDirectory));
    EXPECT_EQ(
        CountOriginDataDirectories(*quotaManager, PERSISTENCE_TYPE_DEFAULT),
        1u);
    EXPECT_EQ(
        CountOriginDataDirectories(*quotaManager, PERSISTENCE_TYPE_PRIVATE),
        0u);
  });
}

// Removing the last bucket of an origin removes its shelf and the mapping, so
// the origin gets a new shelf afterwards, also after a restart.
TEST_F(TestBucketStorageLayout, RemovingLastBucketRemovesShelf) {
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  const auto defaultMetadata =
      GetOriginMetadata(""_ns, "example.com"_ns, "https://example.com"_ns);

  const auto persistentMetadata =
      WithPersistenceType(defaultMetadata, PERSISTENCE_TYPE_PERSISTENT);

  nsString shelfName;

  PerformOnIOThread([&defaultMetadata, &persistentMetadata, &shelfName]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    nsCOMPtr<nsIFile> defaultDirectory;
    ASSERT_NO_FATAL_FAILURE(CreateOriginDataDirectory(
        *quotaManager, defaultMetadata, defaultDirectory));

    nsCOMPtr<nsIFile> persistentDirectory;
    ASSERT_NO_FATAL_FAILURE(CreateOriginDataDirectory(
        *quotaManager, persistentMetadata, persistentDirectory));

    const auto shelfDirectory = GetParent(*defaultDirectory);
    ASSERT_TRUE(shelfDirectory);
    shelfName = GetLeafName(*shelfDirectory);

    QM_TRY(quotaManager->RemoveOriginDataDirectory(*defaultDirectory),
           QM_TEST_FAIL);
    EXPECT_TRUE(Exists(*shelfDirectory));

    QM_TRY(quotaManager->RemoveOriginDataDirectory(*persistentDirectory),
           QM_TEST_FAIL);
    EXPECT_FALSE(Exists(*shelfDirectory));

    QM_TRY_INSPECT(const auto& newDirectory,
                   quotaManager->GetOriginDataDirectory(defaultMetadata),
                   QM_TEST_FAIL);
    EXPECT_NE(GetLeafName(*GetParent(*newDirectory)), shelfName);
  });

  ASSERT_NO_FATAL_FAILURE(ShutdownStorage());
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  PerformOnIOThread([&defaultMetadata, &shelfName]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    QM_TRY_INSPECT(const auto& directory,
                   quotaManager->GetOriginDataDirectory(defaultMetadata),
                   QM_TEST_FAIL);
    EXPECT_NE(GetLeafName(*GetParent(*directory)), shelfName);
  });
}

// Origin eviction removes the origin data directory itself and only tells the
// layout afterwards. The shelf and the mapping must go then as well, but only
// once no other bucket is left in the shelf.
TEST_F(TestBucketStorageLayout, EvictingLastBucketRemovesShelf) {
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  const auto defaultMetadata =
      GetOriginMetadata(""_ns, "example.com"_ns, "https://example.com"_ns);

  const auto persistentMetadata =
      WithPersistenceType(defaultMetadata, PERSISTENCE_TYPE_PERSISTENT);

  nsString shelfName;

  PerformOnIOThread([&defaultMetadata, &persistentMetadata, &shelfName]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    nsCOMPtr<nsIFile> defaultDirectory;
    ASSERT_NO_FATAL_FAILURE(CreateOriginDataDirectory(
        *quotaManager, defaultMetadata, defaultDirectory));

    nsCOMPtr<nsIFile> persistentDirectory;
    ASSERT_NO_FATAL_FAILURE(CreateOriginDataDirectory(
        *quotaManager, persistentMetadata, persistentDirectory));

    const auto shelfDirectory = GetParent(*defaultDirectory);
    ASSERT_TRUE(shelfDirectory);
    shelfName = GetLeafName(*shelfDirectory);

    ASSERT_NS_SUCCEEDED(defaultDirectory->Remove(true));
    quotaManager->NoteOriginDataDirectoryRemoved(defaultMetadata);
    EXPECT_TRUE(Exists(*shelfDirectory));

    QM_TRY_INSPECT(const auto& sameDirectory,
                   quotaManager->GetOriginDataDirectory(defaultMetadata),
                   QM_TEST_FAIL);
    EXPECT_EQ(GetLeafName(*GetParent(*sameDirectory)), shelfName);

    ASSERT_NS_SUCCEEDED(persistentDirectory->Remove(true));
    quotaManager->NoteOriginDataDirectoryRemoved(persistentMetadata);
    EXPECT_FALSE(Exists(*shelfDirectory));

    QM_TRY_INSPECT(const auto& newDirectory,
                   quotaManager->GetOriginDataDirectory(defaultMetadata),
                   QM_TEST_FAIL);
    EXPECT_NE(GetLeafName(*GetParent(*newDirectory)), shelfName);
  });

  ASSERT_NO_FATAL_FAILURE(ShutdownStorage());
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  PerformOnIOThread([&defaultMetadata, &shelfName]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    QM_TRY_INSPECT(const auto& directory,
                   quotaManager->GetOriginDataDirectory(defaultMetadata),
                   QM_TEST_FAIL);
    EXPECT_NE(GetLeafName(*GetParent(*directory)), shelfName);
  });
}

// The buckets of a shelf share the metadata file of the shelf. The persisted
// state in it is the one of the default bucket, and the file goes away with
// the shelf.
TEST_F(TestBucketStorageLayout, BucketsShareShelfMetadata) {
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  const auto defaultMetadata =
      GetOriginMetadata(""_ns, "example.com"_ns, "https://example.com"_ns);

  const auto persistentMetadata =
      WithPersistenceType(defaultMetadata, PERSISTENCE_TYPE_PERSISTENT);

  PerformOnIOThread([&defaultMetadata, &persistentMetadata]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    const auto writeMetadata = [quotaManager](
                                   const OriginMetadata& aOriginMetadata,
                                   nsIFile& aDirectory, bool aPersisted) {
      const int64_t timestamp = PR_Now();

      FullOriginMetadata fullOriginMetadata{
          aOriginMetadata,
          OriginStateMetadata{timestamp,
                              Date::FromTimestamp(timestamp).ToDays(),
                              /* aAccessed */ false, aPersisted,
                              /* aDirty */ false},
          ClientUsageArray(), /* aUsage */ 0, kCurrentQuotaVersion};

      ASSERT_NS_SUCCEEDED(quotaManager->CreateDirectoryMetadata2(
          aDirectory, fullOriginMetadata));
    };

    const auto hasMetadataFile = [](nsIFile& aDirectory) {
      QM_TRY_INSPECT(const auto& file,
                     CloneFileAndAppend(aDirectory,
                                        nsLiteralString(METADATA_V2_FILE_NAME)),
                     false);
      return Exists(*file);
    };

    nsCOMPtr<nsIFile> defaultDirectory;
    ASSERT_NO_FATAL_FAILURE(CreateOriginDataDirectory(
        *quotaManager, defaultMetadata, defaultDirectory));
    ASSERT_NO_FATAL_FAILURE(writeMetadata(defaultMetadata, *defaultDirectory,
                                          /* aPersisted */ false));

    nsCOMPtr<nsIFile> persistentDirectory;
    ASSERT_NO_FATAL_FAILURE(CreateOriginDataDirectory(
        *quotaManager, persistentMetadata, persistentDirectory));
    ASSERT_NO_FATAL_FAILURE(writeMetadata(
        persistentMetadata, *persistentDirectory, /* aPersisted */ true));

    const auto shelfDirectory = GetParent(*defaultDirectory);
    ASSERT_TRUE(shelfDirectory);

    EXPECT_TRUE(hasMetadataFile(*shelfDirectory));
    EXPECT_FALSE(hasMetadataFile(*defaultDirectory));
    EXPECT_FALSE(hasMetadataFile(*persistentDirectory));

    QM_TRY_INSPECT(
        const auto& loadedDefaultMetadata,
        quotaManager->LoadFullOriginMetadataWithRestore(defaultDirectory),
        QM_TEST_FAIL);
    EXPECT_EQ(loadedDefaultMetadata.mOrigin, defaultMetadata.mOrigin);
    EXPECT_EQ(loadedDefaultMetadata.mPersistenceType, PERSISTENCE_TYPE_DEFAULT);
    EXPECT_FALSE(loadedDefaultMetadata.mPersisted);

    QM_TRY_INSPECT(
        const auto& loadedPersistentMetadata,
        quotaManager->LoadFullOriginMetadataWithRestore(persistentDirectory),
        QM_TEST_FAIL);
    EXPECT_EQ(loadedPersistentMetadata.mOrigin, persistentMetadata.mOrigin);
    EXPECT_EQ(loadedPersistentMetadata.mPersistenceType,
              PERSISTENCE_TYPE_PERSISTENT);
    EXPECT_TRUE(loadedPersistentMetadata.mPersisted);

    ASSERT_NO_FATAL_FAILURE(writeMetadata(defaultMetadata, *defaultDirectory,
                                          /* aPersisted */ true));

    QM_TRY_INSPECT(
        const auto& persistedDefaultMetadata,
        quotaManager->LoadFullOriginMetadataWithRestore(defaultDirectory),
        QM_TEST_FAIL);
    EXPECT_TRUE(persistedDefaultMetadata.mPersisted);

    QM_TRY(quotaManager->RemoveOriginDataDirectory(*defaultDirectory),
           QM_TEST_FAIL);
    EXPECT_TRUE(hasMetadataFile(*shelfDirectory));

    QM_TRY(quotaManager->RemoveOriginDataDirectory(*persistentDirectory),
           QM_TEST_FAIL);
    EXPECT_FALSE(Exists(*shelfDirectory));
  });
}

// The shelf table decides which origin a shelf belongs to. When the metadata
// file of the shelf names another origin, loading quota from disk writes the
// file anew from the table.
TEST_F(TestBucketStorageLayout, MetadataIsRepairedFromShelfTable) {
  nsCOMPtr<nsIPrefBranch> prefs = do_GetService(NS_PREFSERVICE_CONTRACTID);
  prefs->SetBoolPref("dom.quotaManager.loadQuotaFromCache", false);
  const auto resetPref = MakeScopeExit([&prefs] {
    prefs->ClearUserPref("dom.quotaManager.loadQuotaFromCache");
  });

  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  const auto originMetadata =
      GetOriginMetadata(""_ns, "example.com"_ns, "https://example.com"_ns);

  const auto otherMetadata =
      GetOriginMetadata(""_ns, "example.org"_ns, "https://example.org"_ns);

  nsString shelfName;

  PerformOnIOThread([&originMetadata, &otherMetadata, &shelfName]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    nsCOMPtr<nsIFile> directory;
    ASSERT_NO_FATAL_FAILURE(
        CreateOriginDataDirectory(*quotaManager, originMetadata, directory));

    shelfName = GetLeafName(*GetParent(*directory));

    const int64_t timestamp = PR_Now();

    FullOriginMetadata fullOriginMetadata{
        otherMetadata,
        OriginStateMetadata{timestamp, Date::FromTimestamp(timestamp).ToDays(),
                            /* aAccessed */ false, /* aPersisted */ false,
                            /* aDirty */ false},
        ClientUsageArray(), /* aUsage */ 0, kCurrentQuotaVersion};

    ASSERT_NS_SUCCEEDED(
        quotaManager->CreateDirectoryMetadata2(*directory, fullOriginMetadata));
  });

  ASSERT_NO_FATAL_FAILURE(ShutdownStorage());
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());
  ASSERT_NO_FATAL_FAILURE(InitializeTemporaryStorage());

  PerformOnIOThread([&originMetadata, &shelfName]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    QM_TRY_INSPECT(const auto& directory,
                   quotaManager->GetOriginDataDirectory(originMetadata),
                   QM_TEST_FAIL);
    EXPECT_EQ(GetLeafName(*GetParent(*directory)), shelfName);

    QM_TRY_INSPECT(const auto& loadedMetadata,
                   quotaManager->LoadFullOriginMetadataWithRestore(directory),
                   QM_TEST_FAIL);
    EXPECT_EQ(loadedMetadata.mOrigin, originMetadata.mOrigin);
  });
}

// Creating an origin data directory records the shelf, so the same directory is
// handed out after storage is shut down and initialized again.
TEST_F(TestBucketStorageLayout, MappingSurvivesStorageShutdown) {
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  const auto originMetadata =
      GetOriginMetadata(""_ns, "example.com"_ns, "https://example.com"_ns);

  nsString shelfName;

  PerformOnIOThread([&originMetadata, &shelfName]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    nsCOMPtr<nsIFile> directory;
    ASSERT_NO_FATAL_FAILURE(
        CreateOriginDataDirectory(*quotaManager, originMetadata, directory));
    EXPECT_TRUE(Exists(*directory));

    shelfName = GetLeafName(*GetParent(*directory));
  });

  ASSERT_NO_FATAL_FAILURE(ShutdownStorage());
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  PerformOnIOThread([&originMetadata, &shelfName]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    QM_TRY_INSPECT(const auto& directory,
                   quotaManager->GetOriginDataDirectory(originMetadata),
                   QM_TEST_FAIL);

    EXPECT_EQ(GetLeafName(*GetParent(*directory)), shelfName);

    QM_TRY_INSPECT(const auto& resolvedMetadata,
                   quotaManager->GetOriginMetadata(directory), QM_TEST_FAIL);

    EXPECT_TRUE(resolvedMetadata.Equals(originMetadata));
  });
}

// When storage.sqlite is lost, the shelf of an origin is found again through
// the metadata file of the shelf.
TEST_F(TestBucketStorageLayout, MappingIsRecoveredFromMetadata) {
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  const auto originMetadata =
      GetOriginMetadata(""_ns, "example.com"_ns, "https://example.com"_ns);

  nsString shelfName;

  PerformOnIOThread([&originMetadata, &shelfName]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    nsCOMPtr<nsIFile> directory;
    ASSERT_NO_FATAL_FAILURE(
        CreateOriginDataDirectory(*quotaManager, originMetadata, directory));

    const int64_t timestamp = PR_Now();

    FullOriginMetadata fullOriginMetadata{
        originMetadata,
        OriginStateMetadata{timestamp, Date::FromTimestamp(timestamp).ToDays(),
                            /* aAccessed */ false, /* aPersisted */ false,
                            /* aDirty */ false},
        ClientUsageArray(), /* aUsage */ 0, kCurrentQuotaVersion};

    ASSERT_NS_SUCCEEDED(
        quotaManager->CreateDirectoryMetadata2(*directory, fullOriginMetadata));

    shelfName = GetLeafName(*GetParent(*directory));
  });

  ASSERT_NO_FATAL_FAILURE(ShutdownStorage());

  PerformOnIOThread([]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    QM_TRY_INSPECT(const auto& storageFile,
                   QM_NewLocalFile(quotaManager->GetBasePath()), QM_TEST_FAIL);
    ASSERT_NS_SUCCEEDED(
        storageFile->Append(quotaManager->GetStorageName() + u".sqlite"_ns));
    ASSERT_TRUE(Exists(*storageFile));
    ASSERT_NS_SUCCEEDED(storageFile->Remove(false));
  });

  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  PerformOnIOThread([&originMetadata, &shelfName]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    EXPECT_EQ(
        CountOriginDataDirectories(*quotaManager, PERSISTENCE_TYPE_DEFAULT),
        1u);

    QM_TRY_INSPECT(const auto& directory,
                   quotaManager->GetOriginDataDirectory(originMetadata),
                   QM_TEST_FAIL);

    EXPECT_EQ(GetLeafName(*GetParent(*directory)), shelfName);
  });
}

// The shelf table can be lost together with storage.sqlite while the shelves
// stay on disk. A later process has nothing in memory either, so the shelves
// must be found again when storage is initialized, also the ones which only
// hold a bucket no scan looks at before it is used, and also when the origin
// was looked up before that.
TEST_F(TestBucketStorageLayout, ShelvesAreRecoveredWithoutTableOrMemory) {
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  const auto defaultMetadata =
      GetOriginMetadata(""_ns, "example.com"_ns, "https://example.com"_ns);

  const auto persistentMetadata = WithPersistenceType(
      GetOriginMetadata(""_ns, "example.org"_ns, "https://example.org"_ns),
      PERSISTENCE_TYPE_PERSISTENT);

  nsString defaultShelfName;
  nsString persistentShelfName;

  const auto createWithMetadata = [](QuotaManager& aQuotaManager,
                                     const OriginMetadata& aOriginMetadata,
                                     nsString& aShelfName) {
    nsCOMPtr<nsIFile> directory;
    ASSERT_NO_FATAL_FAILURE(
        CreateOriginDataDirectory(aQuotaManager, aOriginMetadata, directory));

    const int64_t timestamp = PR_Now();

    FullOriginMetadata fullOriginMetadata{
        aOriginMetadata,
        OriginStateMetadata{timestamp, Date::FromTimestamp(timestamp).ToDays(),
                            /* aAccessed */ false, /* aPersisted */ false,
                            /* aDirty */ false},
        ClientUsageArray(), /* aUsage */ 0, kCurrentQuotaVersion};

    ASSERT_NS_SUCCEEDED(
        aQuotaManager.CreateDirectoryMetadata2(*directory, fullOriginMetadata));

    aShelfName = GetLeafName(*GetParent(*directory));
  };

  PerformOnIOThread([&]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    ASSERT_NO_FATAL_FAILURE(
        createWithMetadata(*quotaManager, defaultMetadata, defaultShelfName));
    ASSERT_NO_FATAL_FAILURE(createWithMetadata(
        *quotaManager, persistentMetadata, persistentShelfName));
  });

  ASSERT_NO_FATAL_FAILURE(ShutdownStorage());

  PerformOnIOThread([&]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    QM_TRY_INSPECT(const auto& storageFile,
                   QM_NewLocalFile(quotaManager->GetBasePath()), QM_TEST_FAIL);
    ASSERT_NS_SUCCEEDED(
        storageFile->Append(quotaManager->GetStorageName() + u".sqlite"_ns));
    ASSERT_NS_SUCCEEDED(storageFile->Remove(false));

    // Forget everything, like a new process would have.
    quotaManager->NoteStorageRemoved();

    // A request resolving an origin before its shelf has been found again
    // must not take the place of that shelf.
    QM_TRY_INSPECT(const auto& earlyDirectory,
                   quotaManager->GetOriginDataDirectory(defaultMetadata),
                   QM_TEST_FAIL);
    EXPECT_NE(GetLeafName(*GetParent(*earlyDirectory)), defaultShelfName);
  });

  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  PerformOnIOThread([&]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    QM_TRY_INSPECT(const auto& defaultDirectory,
                   quotaManager->GetOriginDataDirectory(defaultMetadata),
                   QM_TEST_FAIL);
    EXPECT_EQ(GetLeafName(*GetParent(*defaultDirectory)), defaultShelfName);

    QM_TRY_INSPECT(const auto& persistentDirectory,
                   quotaManager->GetOriginDataDirectory(persistentMetadata),
                   QM_TEST_FAIL);
    EXPECT_EQ(GetLeafName(*GetParent(*persistentDirectory)),
              persistentShelfName);
  });

  // The shelves were written back to the new storage.sqlite.
  ASSERT_NO_FATAL_FAILURE(ShutdownStorage());

  PerformOnIOThread([]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    quotaManager->NoteStorageRemoved();
  });

  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  PerformOnIOThread([&]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    QM_TRY_INSPECT(const auto& persistentDirectory,
                   quotaManager->GetOriginDataDirectory(persistentMetadata),
                   QM_TEST_FAIL);
    EXPECT_EQ(GetLeafName(*GetParent(*persistentDirectory)),
              persistentShelfName);
  });
}

// After all of storage has been cleared an origin starts over with a new
// shelf.
TEST_F(TestBucketStorageLayout, ClearingStorageForgetsShelves) {
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  const auto originMetadata =
      GetOriginMetadata(""_ns, "example.com"_ns, "https://example.com"_ns);

  nsString shelfName;

  PerformOnIOThread([&originMetadata, &shelfName]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    nsCOMPtr<nsIFile> directory;
    ASSERT_NO_FATAL_FAILURE(
        CreateOriginDataDirectory(*quotaManager, originMetadata, directory));

    shelfName = GetLeafName(*GetParent(*directory));
  });

  ASSERT_NO_FATAL_FAILURE(ClearStorage());
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  PerformOnIOThread([&originMetadata, &shelfName]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    QM_TRY_INSPECT(const auto& directory,
                   quotaManager->GetOriginDataDirectory(originMetadata),
                   QM_TEST_FAIL);
    EXPECT_NE(GetLeafName(*GetParent(*directory)), shelfName);
  });
}

// A file the operating system leaves in a shelf doesn't keep the shelf, and
// removing an origin data directory a second time is not an error.
TEST_F(TestBucketStorageLayout, RemovalIgnoresOSFilesAndCanBeRepeated) {
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  const auto originMetadata =
      GetOriginMetadata(""_ns, "example.com"_ns, "https://example.com"_ns);

  PerformOnIOThread([&originMetadata]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    nsCOMPtr<nsIFile> directory;
    ASSERT_NO_FATAL_FAILURE(
        CreateOriginDataDirectory(*quotaManager, originMetadata, directory));

    const auto shelfDirectory = GetParent(*directory);
    ASSERT_TRUE(shelfDirectory);

    nsCOMPtr<nsIFile> osFile;
    ASSERT_NS_SUCCEEDED(shelfDirectory->Clone(getter_AddRefs(osFile)));
    ASSERT_NS_SUCCEEDED(osFile->Append(u".DS_Store"_ns));
    ASSERT_NS_SUCCEEDED(osFile->Create(nsIFile::NORMAL_FILE_TYPE, 0644));

    QM_TRY(quotaManager->RemoveOriginDataDirectory(*directory), QM_TEST_FAIL);
    EXPECT_FALSE(Exists(*shelfDirectory));

    QM_TRY(quotaManager->RemoveOriginDataDirectory(*directory), QM_TEST_FAIL);
  });
}

// Clearing an origin asks for the origin of directories that do not exist,
// for every persistence type, so those have to resolve too.
TEST_F(TestBucketStorageLayout, MissingDirectoriesResolveToTheirOrigin) {
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  PerformOnIOThread([]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    const auto defaultMetadata =
        GetOriginMetadata(""_ns, "example.com"_ns, "https://example.com"_ns);

    for (const PersistenceType persistenceType : kAllPersistenceTypes) {
      const auto originMetadata =
          WithPersistenceType(defaultMetadata, persistenceType);

      QM_TRY_INSPECT(const auto& directory,
                     quotaManager->GetOriginDataDirectory(originMetadata),
                     QM_TEST_FAIL);
      EXPECT_FALSE(Exists(*directory));

      QM_TRY_INSPECT(const auto& resolvedMetadata,
                     quotaManager->GetOriginMetadata(directory), QM_TEST_FAIL);

      EXPECT_TRUE(resolvedMetadata.Equals(originMetadata));
    }
  });
}

// Enumeration yields the bucket directories of the persistence type.
TEST_F(TestBucketStorageLayout, EnumerationByPersistenceType) {
  ASSERT_NO_FATAL_FAILURE(InitializeStorage());

  PerformOnIOThread([]() {
    QuotaManager* quotaManager = QuotaManager::Get();
    ASSERT_TRUE(quotaManager);

    const auto defaultMetadata =
        GetOriginMetadata(""_ns, "example.com"_ns, "https://example.com"_ns);

    for (const auto& metadata :
         {defaultMetadata,
          WithPersistenceType(defaultMetadata, PERSISTENCE_TYPE_PERSISTENT)}) {
      nsCOMPtr<nsIFile> directory;
      ASSERT_NO_FATAL_FAILURE(
          CreateOriginDataDirectory(*quotaManager, metadata, directory));
    }

    EXPECT_EQ(
        CountOriginDataDirectories(*quotaManager, PERSISTENCE_TYPE_DEFAULT),
        1u);
    EXPECT_EQ(
        CountOriginDataDirectories(*quotaManager, PERSISTENCE_TYPE_PERSISTENT),
        1u);
    EXPECT_EQ(
        CountOriginDataDirectories(*quotaManager, PERSISTENCE_TYPE_PRIVATE),
        0u);
  });
}

}  // namespace mozilla::dom::quota::test
