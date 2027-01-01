/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include <algorithm>

#include "QuotaManagerDependencyFixture.h"
#include "gtest/gtest.h"
#include "mozilla/BasePrincipal.h"
#include "mozilla/dom/quota/CommonMetadata.h"
#include "mozilla/dom/quota/PQuota.h"
#include "mozilla/dom/quota/QuotaManager.h"
#include "mozilla/dom/quota/StorageBucketStore.h"
#include "mozilla/ipc/BackgroundUtils.h"
#include "mozilla/ipc/PBackgroundSharedTypes.h"
#include "nsIPrefBranch.h"
#include "nsIPrefService.h"
#include "nsIPrincipal.h"
#include "prtime.h"

namespace mozilla::dom::quota::test {

constexpr auto kLayoutPref = "dom.quotaManager.shelfBucketLayout.enabled";

// Storage buckets are only supported with the bucket storage layout. The pref
// is read when QuotaManager is created, so it has to be flipped before the
// fixture creates it.
class TestStorageBuckets : public QuotaManagerDependencyFixture {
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

 protected:
  static mozilla::ipc::PrincipalInfo GetPrincipalInfo(
      const OriginMetadata& aOriginMetadata = GetTestOriginMetadata()) {
    nsCOMPtr<nsIPrincipal> principal =
        BasePrincipal::CreateContentPrincipal(aOriginMetadata.mOrigin);
    MOZ_RELEASE_ASSERT(principal);

    mozilla::ipc::PrincipalInfo principalInfo;
    MOZ_RELEASE_ASSERT(NS_SUCCEEDED(
        mozilla::ipc::PrincipalToPrincipalInfo(principal, &principalInfo)));

    return principalInfo;
  }

  // Runs a QuotaManager request on the background thread and returns the
  // settled value of its promise.
  template <typename Func>
  static auto Request(Func&& aFunc) {
    return PerformOnBackgroundThread([&aFunc]() {
      QuotaManager* quotaManager = QuotaManager::Get();
      MOZ_RELEASE_ASSERT(quotaManager);

      return Await(aFunc(*quotaManager));
    });
  }

  static StorageBucketMetadata Open(const mozilla::ipc::PrincipalInfo& aInfo,
                                    const nsACString& aName,
                                    bool aPersisted = false,
                                    const Maybe<uint64_t>& aQuota = Nothing(),
                                    const Maybe<double>& aExpires = Nothing()) {
    auto value = Request([&](QuotaManager& aQuotaManager) {
      return aQuotaManager.OpenStorageBucket(aInfo, aName, aPersisted, aQuota,
                                             aExpires);
    });
    MOZ_RELEASE_ASSERT(value.IsResolve());
    return value.ResolveValue();
  }

  static CStringArray List(const mozilla::ipc::PrincipalInfo& aInfo) {
    auto value = Request([&](QuotaManager& aQuotaManager) {
      return aQuotaManager.ListStorageBuckets(aInfo);
    });
    MOZ_RELEASE_ASSERT(value.IsResolve());
    return std::move(value.ResolveValue());
  }

  static bool Delete(const mozilla::ipc::PrincipalInfo& aInfo,
                     const nsACString& aName) {
    auto value = Request([&](QuotaManager& aQuotaManager) {
      return aQuotaManager.DeleteStorageBucket(aInfo, aName);
    });
    MOZ_RELEASE_ASSERT(value.IsResolve());
    return value.ResolveValue();
  }

  static double Now() {
    return static_cast<double>(PR_Now() / PR_USEC_PER_MSEC);
  }
};

TEST(StorageBucketStoreStatics, Names)
{
  nsAutoCString longestName;
  longestName.SetLength(64);
  std::fill_n(longestName.BeginWriting(), 64, 'a');

  nsAutoCString tooLongName(longestName);
  tooLongName.Append('a');

  for (const auto& name :
       {nsCString("abcdefghijklmnopqrstuvwxyz0123456789-_"_ns),
        nsCString("2021-01-01"_ns), nsCString("2021_01_01_"_ns),
        nsCString("a"_ns), nsCString(longestName)}) {
    EXPECT_TRUE(StorageBucketStore::IsValidName(name)) << name.get();
  }

  for (const auto& name :
       {nsCString(""_ns), nsCString("_bucket"_ns), nsCString("-bucket"_ns),
        nsCString("bucket name"_ns), nsCString("bUcKet123"_ns),
        nsCString("2021/01/01"_ns), nsCString("   "_ns),
        nsCString("_default"_ns), nsCString("_permanent"_ns),
        nsCString("bucket\xe2\x99\xa6"_ns), nsCString(tooLongName)}) {
    EXPECT_FALSE(StorageBucketStore::IsValidName(name)) << name.get();
  }
}

TEST_F(TestStorageBuckets, OpenListDelete) {
  const auto principalInfo = GetPrincipalInfo();

  EXPECT_TRUE(List(principalInfo).IsEmpty());

  const auto bucket3 = Open(principalInfo, "bucket_name3"_ns);
  const auto bucket1 = Open(principalInfo, "bucket_name1"_ns);
  const auto bucket2 = Open(principalInfo, "bucket_name2"_ns);

  EXPECT_TRUE(bucket1.name().EqualsLiteral("bucket_name1"));
  EXPECT_FALSE(bucket1.persisted());
  EXPECT_TRUE(bucket1.quota().isNothing());
  EXPECT_TRUE(bucket1.expires().isNothing());
  EXPECT_NE(bucket1.id(), bucket2.id());
  EXPECT_NE(bucket2.id(), bucket3.id());

  // Opening an existing bucket returns that bucket.
  EXPECT_EQ(Open(principalInfo, "bucket_name1"_ns).id(), bucket1.id());

  {
    const auto names = List(principalInfo);
    ASSERT_EQ(names.Length(), 3u);
    EXPECT_TRUE(names[0].EqualsLiteral("bucket_name1"));
    EXPECT_TRUE(names[1].EqualsLiteral("bucket_name2"));
    EXPECT_TRUE(names[2].EqualsLiteral("bucket_name3"));
  }

  EXPECT_TRUE(Delete(principalInfo, "bucket_name1"_ns));
  EXPECT_FALSE(Delete(principalInfo, "does-not-exist"_ns));

  {
    const auto names = List(principalInfo);
    ASSERT_EQ(names.Length(), 2u);
    EXPECT_TRUE(names[0].EqualsLiteral("bucket_name2"));
    EXPECT_TRUE(names[1].EqualsLiteral("bucket_name3"));
  }
}

TEST_F(TestStorageBuckets, InvalidArguments) {
  const auto principalInfo = GetPrincipalInfo();

  auto invalidName = Request([&](QuotaManager& aQuotaManager) {
    return aQuotaManager.OpenStorageBucket(principalInfo, "_default"_ns, false,
                                           Nothing(), Nothing());
  });
  EXPECT_TRUE(invalidName.IsReject());

  auto zeroQuota = Request([&](QuotaManager& aQuotaManager) {
    return aQuotaManager.OpenStorageBucket(principalInfo, "bucket"_ns, false,
                                           Some(uint64_t(0)), Nothing());
  });
  EXPECT_TRUE(zeroQuota.IsReject());

  auto expired = Request([&](QuotaManager& aQuotaManager) {
    return aQuotaManager.OpenStorageBucket(principalInfo, "bucket"_ns, false,
                                           Nothing(), Some(Now() - 60000.0));
  });
  EXPECT_TRUE(expired.IsReject());

  EXPECT_TRUE(List(principalInfo).IsEmpty());
}

// A StorageBucket object refers to the bucket it was created for, not to
// whatever bucket carries the name later.
TEST_F(TestStorageBuckets, RemovedBucketIsGone) {
  const auto principalInfo = GetPrincipalInfo();

  const auto bucket = Open(principalInfo, "bucket_name"_ns);

  {
    auto value = Request([&](QuotaManager& aQuotaManager) {
      return aQuotaManager.GetStorageBucket(principalInfo, bucket.id());
    });
    ASSERT_TRUE(value.IsResolve());
    EXPECT_EQ(value.ResolveValue().id(), bucket.id());
  }

  EXPECT_TRUE(Delete(principalInfo, "bucket_name"_ns));

  const auto reopened = Open(principalInfo, "bucket_name"_ns);
  EXPECT_NE(reopened.id(), bucket.id());

  {
    auto value = Request([&](QuotaManager& aQuotaManager) {
      return aQuotaManager.GetStorageBucket(principalInfo, bucket.id());
    });
    ASSERT_TRUE(value.IsReject());
    EXPECT_EQ(value.RejectValue(), NS_ERROR_NOT_AVAILABLE);
  }

  {
    auto value = Request([&](QuotaManager& aQuotaManager) {
      return aQuotaManager.UpdateStorageBucket(principalInfo, bucket.id(), true,
                                               Nothing());
    });
    ASSERT_TRUE(value.IsReject());
    EXPECT_EQ(value.RejectValue(), NS_ERROR_NOT_AVAILABLE);
  }

  {
    auto value = Request([&](QuotaManager& aQuotaManager) {
      return aQuotaManager.EstimateStorageBucket(principalInfo, bucket.id());
    });
    ASSERT_TRUE(value.IsReject());
  }
}

TEST_F(TestStorageBuckets, PersistAndExpire) {
  const auto principalInfo = GetPrincipalInfo();

  const double expires = Now() + 24 * 60 * 60 * 1000.0;

  const auto bucket =
      Open(principalInfo, "bucket_name"_ns, false, Nothing(), Some(expires));
  EXPECT_FALSE(bucket.persisted());
  ASSERT_TRUE(bucket.expires().isSome());
  EXPECT_EQ(*bucket.expires(), expires);

  {
    auto value = Request([&](QuotaManager& aQuotaManager) {
      return aQuotaManager.UpdateStorageBucket(principalInfo, bucket.id(), true,
                                               Nothing());
    });
    ASSERT_TRUE(value.IsResolve());
    EXPECT_TRUE(value.ResolveValue().persisted());
    EXPECT_EQ(*value.ResolveValue().expires(), expires);
  }

  // Opening without options keeps what the bucket has.
  {
    const auto same = Open(principalInfo, "bucket_name"_ns);
    EXPECT_EQ(same.id(), bucket.id());
    EXPECT_TRUE(same.persisted());
    EXPECT_EQ(*same.expires(), expires);
  }

  // A bucket whose expiration has passed is removed when buckets are listed.
  {
    auto value = Request([&](QuotaManager& aQuotaManager) {
      return aQuotaManager.UpdateStorageBucket(principalInfo, bucket.id(),
                                               false, Some(Now() - 60000.0));
    });
    ASSERT_TRUE(value.IsResolve());
  }

  EXPECT_TRUE(List(principalInfo).IsEmpty());

  auto value = Request([&](QuotaManager& aQuotaManager) {
    return aQuotaManager.GetStorageBucket(principalInfo, bucket.id());
  });
  EXPECT_TRUE(value.IsReject());
}

TEST_F(TestStorageBuckets, Estimate) {
  const auto principalInfo = GetPrincipalInfo();

  const auto limited = Open(principalInfo, "limited"_ns, false, Some(1024u));
  const auto unlimited = Open(principalInfo, "unlimited"_ns);

  auto limitedEstimate = Request([&](QuotaManager& aQuotaManager) {
    return aQuotaManager.EstimateStorageBucket(principalInfo, limited.id());
  });
  ASSERT_TRUE(limitedEstimate.IsResolve());
  EXPECT_EQ(limitedEstimate.ResolveValue().quota(), 1024u);
  EXPECT_EQ(limitedEstimate.ResolveValue().usage(), 0u);

  auto unlimitedEstimate = Request([&](QuotaManager& aQuotaManager) {
    return aQuotaManager.EstimateStorageBucket(principalInfo, unlimited.id());
  });
  ASSERT_TRUE(unlimitedEstimate.IsResolve());
  EXPECT_GT(unlimitedEstimate.ResolveValue().quota(), 1024u);
  EXPECT_EQ(unlimitedEstimate.ResolveValue().usage(), 0u);
}

TEST_F(TestStorageBuckets, BucketsSurviveStorageShutdown) {
  const auto principalInfo = GetPrincipalInfo();

  const auto bucket =
      Open(principalInfo, "bucket_name"_ns, true, Some(4096u), Nothing());

  ASSERT_NO_FATAL_FAILURE(ShutdownStorage());

  const auto names = List(principalInfo);
  ASSERT_EQ(names.Length(), 1u);
  EXPECT_TRUE(names[0].EqualsLiteral("bucket_name"));

  const auto same = Open(principalInfo, "bucket_name"_ns);
  EXPECT_EQ(same.id(), bucket.id());
  EXPECT_TRUE(same.persisted());
  ASSERT_TRUE(same.quota().isSome());
  EXPECT_EQ(*same.quota(), 4096u);
}

TEST_F(TestStorageBuckets, BucketsAreScopedToTheOrigin) {
  const auto principalInfo = GetPrincipalInfo();
  const auto otherPrincipalInfo =
      GetPrincipalInfo(GetOtherTestOriginMetadata());

  const auto bucket = Open(principalInfo, "bucket_name"_ns);

  EXPECT_TRUE(List(otherPrincipalInfo).IsEmpty());

  auto value = Request([&](QuotaManager& aQuotaManager) {
    return aQuotaManager.GetStorageBucket(otherPrincipalInfo, bucket.id());
  });
  EXPECT_TRUE(value.IsReject());

  EXPECT_FALSE(Delete(otherPrincipalInfo, "bucket_name"_ns));
  EXPECT_EQ(List(principalInfo).Length(), 1u);
}

TEST_F(TestStorageBuckets, ClearingAnOriginRemovesItsBuckets) {
  const auto principalInfo = GetPrincipalInfo();
  const auto otherPrincipalInfo =
      GetPrincipalInfo(GetOtherTestOriginMetadata());

  Open(principalInfo, "bucket_name"_ns);
  Open(otherPrincipalInfo, "other_bucket"_ns);

  ASSERT_NO_FATAL_FAILURE(ClearStoragesForOrigin(GetTestOriginMetadata()));

  EXPECT_TRUE(List(principalInfo).IsEmpty());
  EXPECT_EQ(List(otherPrincipalInfo).Length(), 1u);

  // The removal also reached storage.sqlite.
  ASSERT_NO_FATAL_FAILURE(ShutdownStorage());

  EXPECT_TRUE(List(principalInfo).IsEmpty());
  EXPECT_EQ(List(otherPrincipalInfo).Length(), 1u);
}

}  // namespace mozilla::dom::quota::test
