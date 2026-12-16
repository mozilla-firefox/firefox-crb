/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "HLSNetworkObserver.h"
#include "gtest/gtest.h"
#include "mozilla/RefPtr.h"
#include "nsIIOService.h"
#include "nsINetworkLinkService.h"
#include "nsIObserverService.h"
#include "nsString.h"
#include "nsTArray.h"

namespace mozilla {
namespace {

constexpr char kLinkTypeTopic[] = "contentchild:network-link-type-changed";

class HLSObserverService final : public nsIObserverService {
 public:
  NS_DECL_ISUPPORTS

  NS_IMETHOD AddObserver(nsIObserver* aObserver, const char* aTopic,
                         bool aOwnsWeak) override {
    EXPECT_FALSE(aOwnsWeak);
    if (++mAddCalls == mFailAddCall) {
      return NS_ERROR_FAILURE;
    }
    mObservers.AppendElement(Registration{nsCString(aTopic), aObserver});
    return NS_OK;
  }

  NS_IMETHOD RemoveObserver(nsIObserver* aObserver,
                            const char* aTopic) override {
    ++mRemoveCalls;
    for (size_t i = 0; i < mObservers.Length(); ++i) {
      if (mObservers[i].mObserver == aObserver &&
          mObservers[i].mTopic.Equals(aTopic)) {
        mObservers.RemoveElementAt(i);
        return NS_OK;
      }
    }
    return NS_ERROR_FAILURE;
  }

  NS_IMETHOD NotifyObservers(nsISupports*, const char*,
                             const char16_t*) override {
    return NS_ERROR_NOT_IMPLEMENTED;
  }

  bool HasObservers(const char* aTopic) override {
    for (const auto& entry : mObservers) {
      if (entry.mTopic.Equals(aTopic)) {
        return true;
      }
    }
    return false;
  }

  NS_IMETHOD EnumerateObservers(const char*,
                                nsISimpleEnumerator** aResult) override {
    *aResult = nullptr;
    return NS_ERROR_NOT_IMPLEMENTED;
  }

  uint32_t mAddCalls = 0;
  uint32_t mRemoveCalls = 0;
  uint32_t mFailAddCall = 0;

 private:
  ~HLSObserverService() = default;
  struct Registration {
    nsCString mTopic;
    nsCOMPtr<nsIObserver> mObserver;
  };
  nsTArray<Registration> mObservers;
};

NS_IMPL_ISUPPORTS(HLSObserverService, nsIObserverService)

class HLSNetworkObserverTest : public testing::Test {
 protected:
  void SetUp() override {
    mService = new HLSObserverService();
    mObserver = new HLSNetworkObserver(mService);
  }

  void TearDown() override { mObserver->Stop(); }

  nsresult Start() {
    return mObserver->Start([](HLSNetworkMode) {});
  }

  bool HasAnyObserver() {
    return mService->HasObservers(kLinkTypeTopic) ||
           mService->HasObservers(NS_IOSERVICE_OFFLINE_STATUS_TOPIC);
  }

  RefPtr<HLSObserverService> mService;
  RefPtr<HLSNetworkObserver> mObserver;
};

TEST_F(HLSNetworkObserverTest, MapsLinkTypesToModes) {
  EXPECT_EQ(HLSNetworkObserver::ToMode(nsINetworkLinkService::LINK_TYPE_UNKNOWN,
                                       true, false),
            HLSNetworkMode::Unknown);
  EXPECT_EQ(HLSNetworkObserver::ToMode(
                nsINetworkLinkService::LINK_TYPE_ETHERNET, true, false),
            HLSNetworkMode::Ethernet);
  EXPECT_EQ(HLSNetworkObserver::ToMode(nsINetworkLinkService::LINK_TYPE_USB,
                                       true, false),
            HLSNetworkMode::Usb);
  EXPECT_EQ(HLSNetworkObserver::ToMode(nsINetworkLinkService::LINK_TYPE_WIFI,
                                       true, false),
            HLSNetworkMode::Wifi);
  EXPECT_EQ(HLSNetworkObserver::ToMode(nsINetworkLinkService::LINK_TYPE_WIMAX,
                                       true, false),
            HLSNetworkMode::Wimax);
  EXPECT_EQ(HLSNetworkObserver::ToMode(nsINetworkLinkService::LINK_TYPE_MOBILE,
                                       true, false),
            HLSNetworkMode::Mobile);
  EXPECT_EQ(HLSNetworkObserver::ToMode(42, true, false),
            HLSNetworkMode::Unknown);
}

TEST_F(HLSNetworkObserverTest,
       ConnectivityAndOfflineBothDetermineDisconnected) {
  for (bool connectivity : {false, true}) {
    for (bool offline : {false, true}) {
      EXPECT_EQ(
          HLSNetworkObserver::ToMode(nsINetworkLinkService::LINK_TYPE_WIFI,
                                     connectivity, offline),
          connectivity && !offline ? HLSNetworkMode::Wifi
                                   : HLSNetworkMode::Disconnected);
    }
  }
}

TEST_F(HLSNetworkObserverTest, ReadModeRequiresContentChild) {
  EXPECT_FALSE(HLSNetworkObserver::ReadMode());
}

TEST_F(HLSNetworkObserverTest, RegistersBothTopicsOnce) {
  ASSERT_EQ(Start(), NS_OK);
  EXPECT_EQ(Start(), NS_ERROR_NOT_AVAILABLE);
  EXPECT_EQ(mService->mAddCalls, 2u);
  EXPECT_TRUE(mService->HasObservers(kLinkTypeTopic));
  EXPECT_TRUE(mService->HasObservers(NS_IOSERVICE_OFFLINE_STATUS_TOPIC));
}

TEST_F(HLSNetworkObserverTest, RollsBackPartialRegistrationAndAllowsRetry) {
  mService->mFailAddCall = 2;
  EXPECT_EQ(Start(), NS_ERROR_FAILURE);
  EXPECT_EQ(mService->mRemoveCalls, 1u);
  EXPECT_FALSE(HasAnyObserver());
  ASSERT_EQ(Start(), NS_OK);
  EXPECT_TRUE(mService->HasObservers(kLinkTypeTopic));
  EXPECT_TRUE(mService->HasObservers(NS_IOSERVICE_OFFLINE_STATUS_TOPIC));
}

TEST_F(HLSNetworkObserverTest, FailedFirstRegistrationNeedsNoRollback) {
  mService->mFailAddCall = 1;
  EXPECT_EQ(Start(), NS_ERROR_FAILURE);
  EXPECT_EQ(mService->mAddCalls, 1u);
  EXPECT_EQ(mService->mRemoveCalls, 0u);
  mObserver->Stop();
  EXPECT_EQ(mService->mRemoveCalls, 0u);
}

TEST_F(HLSNetworkObserverTest, MissingServiceIsUnavailable) {
  RefPtr<HLSNetworkObserver> observer = new HLSNetworkObserver(nullptr);
  EXPECT_EQ(observer->Start([](HLSNetworkMode) {}), NS_ERROR_NOT_AVAILABLE);
  observer->Stop();
}

TEST_F(HLSNetworkObserverTest, StopUnregistersAndIsTerminal) {
  ASSERT_EQ(Start(), NS_OK);
  mObserver->Stop();
  mObserver->Stop();
  EXPECT_EQ(mService->mRemoveCalls, 2u);
  EXPECT_FALSE(HasAnyObserver());
  EXPECT_EQ(Start(), NS_ERROR_NOT_AVAILABLE);
}

}  // namespace
}  // namespace mozilla
