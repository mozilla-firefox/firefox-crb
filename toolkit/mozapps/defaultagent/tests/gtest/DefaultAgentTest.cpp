/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
#include "gtest/gtest.h"

#include <string>
#include <windows.h>
#include "common.h"
#include "nsCOMPtr.h"
#include "Registry.h"
#include "DefaultAgent.h"
#include "Telemetry.h"
#include "nsComponentManagerUtils.h"
#include "nsLiteralString.h"
#include "mozilla/Maybe.h"
#include "mozilla/glean/GleanPings.h"
#include "mozilla/glean/ToolkitMozappsDefaultagentMetrics.h"
#include "mozilla/glean/fog_ffi_generated.h"

using namespace mozilla::default_agent;

const wchar_t* REG_KEY = L"AppLastRunTime";
const wchar_t* DISABLE_TELEMETRY_REG_NAME = L"DisableTelemetry";
const wchar_t* LAST_PING_SENT_REG_NAME = L"LastPingSentAt";
const wchar_t* PING_CURRENT_DEFAULT_V2_REG_NAME = L"PingCurrentDefaultV2";
const char* DEFAULT_AGENT_CONTRACT_ID = "@mozilla.org/default-agent;1";

class DefaultAgentTest : public ::testing::Test {
 protected:
  void SetUp() override {
    m_lastRunTimestamp = 0;
    m_lastRunRegistryEntryExisted = false;
    m_lastRunRegisterEntryWasModified = false;
    // Save whatever the registry setting was...
    MaybeQwordResult lastRunTimeResult =
        RegistryGetValueQword(IsPrefixed::Prefixed, REG_KEY);
    if (!lastRunTimeResult.isErr()) {
      mozilla::Maybe<ULONGLONG> lastRunTimeMaybe = lastRunTimeResult.unwrap();
      if (lastRunTimeMaybe.isSome()) {
        m_lastRunRegistryEntryExisted = true;
        m_lastRunTimestamp = lastRunTimeMaybe.value();
      }
    }
  }

  void TearDown() override {
    if (m_lastRunRegisterEntryWasModified) {
      if (m_lastRunRegistryEntryExisted) {
        // Restore registry value
        mozilla::WindowsErrorResult<mozilla::Ok> writeResult =
            RegistrySetValueQword(IsPrefixed::Prefixed, REG_KEY,
                                  m_lastRunTimestamp);
        ASSERT_FALSE(writeResult.isErr());

      } else {
        mozilla::WindowsErrorResult<mozilla::Ok> deleteResult =
            RegistryDeleteValue(IsPrefixed::Prefixed, REG_KEY);
        ASSERT_FALSE(deleteResult.isErr());
      }
    }
  }

  ULONGLONG m_lastRunTimestamp;
  bool m_lastRunRegistryEntryExisted;
  bool m_lastRunRegisterEntryWasModified;
};

TEST_F(DefaultAgentTest, SecondsSinceLastRun) {
  // Now let's overwrite the value
  ULONGLONG now = GetCurrentTimestamp();
  mozilla::WindowsErrorResult<mozilla::Ok> writeResult =
      RegistrySetValueQword(IsPrefixed::Prefixed, REG_KEY, now);
  ASSERT_FALSE(writeResult.isErr());
  m_lastRunRegisterEntryWasModified = true;
  int64_t secondsSinceLastRun;
  nsresult result = getSecondsSinceLastAppRun(&secondsSinceLastRun);
  ASSERT_EQ(result, NS_OK);
  ASSERT_GE(secondsSinceLastRun, 0);  // should be a positive number
  ASSERT_LE(secondsSinceLastRun, 5);  // should be close to zero
}

TEST_F(DefaultAgentTest, AgentSecondsSinceLastRun) {
  int64_t secondsSinceLastRun;
  ULONGLONG now = GetCurrentTimestamp();
  mozilla::WindowsErrorResult<mozilla::Ok> writeResult =
      RegistrySetValueQword(IsPrefixed::Prefixed, REG_KEY, now);
  ASSERT_FALSE(writeResult.isErr());
  m_lastRunRegisterEntryWasModified = true;

  nsCOMPtr<nsIDefaultAgent> defaultAgent =
      do_CreateInstance(DEFAULT_AGENT_CONTRACT_ID);

  nsresult result = defaultAgent->SecondsSinceLastAppRun(&secondsSinceLastRun);
  ASSERT_EQ(result, NS_OK);
  ASSERT_GE(secondsSinceLastRun, 0);  // should be a positive number
  ASSERT_LE(secondsSinceLastRun, 5);  // should be close to zero
}

TEST_F(DefaultAgentTest, SendDefaultAgentPing) {
  DefaultBrowserInfo browserInfo = {Browser::InternetExplorer, Browser::Opera};
  DefaultPdfInfo pdfInfo = {PDFHandler::AdobeAcrobat};
  NotificationActivities activities = {NotificationType::Initial,
                                       NotificationShown::NotShown,
                                       NotificationAction::NoAction};
  uint32_t daysSinceAppLaunch = 12;
  std::string isTaskbarPinned = "NotPinned";
  InstallInfo installInfo = {false, "", "full", false, true};
  HRESULT result =
      SendDefaultAgentPing(browserInfo, pdfInfo, activities, daysSinceAppLaunch,
                           isTaskbarPinned, installInfo);
  ASSERT_EQ(S_OK, result);
}

TEST_F(DefaultAgentTest, SendPing) {
  nsCOMPtr<nsIDefaultAgent> defaultAgent =
      do_CreateInstance(DEFAULT_AGENT_CONTRACT_ID);

  auto currentBrowser = u"ie"_ns;
  auto previousBrowser = u"opera"_ns;
  auto pdfHandler = u"Adobe Acrobat"_ns;
  auto notificationShown = u"not-shown"_ns;
  auto notificationAction = u"no-action"_ns;
  uint32_t daysSinceLaunch = 12;

  auto isTaskbarPinned = u"NotPinned"_ns;
  auto winPackageFamilyName = u"Mozilla.Firefox_n80bbvh6b1yt2"_ns;
  auto installerType = u"msix"_ns;
  nsresult result = defaultAgent->SendPing(
      currentBrowser, previousBrowser, pdfHandler, notificationShown,
      notificationAction, daysSinceLaunch, isTaskbarPinned, true,
      winPackageFamilyName, installerType, false, false);
  ASSERT_EQ(result, NS_OK);
}

// Toggles the registry reflection of the telemetry opt-out pref and checks
// whether SendDefaultAgentPing submits the Glean ping.
class DefaultAgentPingTest : public ::testing::Test {
 protected:
  void SetUp() override {
    MaybeBoolResult readResult =
        RegistryGetValueBool(IsPrefixed::Prefixed, DISABLE_TELEMETRY_REG_NAME);
    ASSERT_TRUE(readResult.isOk());
    mSavedDisableTelemetry = readResult.unwrap();
  }

  void TearDown() override {
    if (mSavedDisableTelemetry.isSome()) {
      VoidResult writeResult =
          RegistrySetValueBool(IsPrefixed::Prefixed, DISABLE_TELEMETRY_REG_NAME,
                               mSavedDisableTelemetry.value());
      ASSERT_TRUE(writeResult.isOk());
    } else {
      (void)RegistryDeleteValue(IsPrefixed::Prefixed,
                                DISABLE_TELEMETRY_REG_NAME);
    }
  }

  bool PingSubmitted(bool aDisableTelemetry) {
    VoidResult writeResult = RegistrySetValueBool(
        IsPrefixed::Prefixed, DISABLE_TELEMETRY_REG_NAME, aDisableTelemetry);
    EXPECT_TRUE(writeResult.isOk());

    DefaultBrowserInfo browserInfo = {Browser::InternetExplorer,
                                      Browser::Opera};
    DefaultPdfInfo pdfInfo = {PDFHandler::AdobeAcrobat};
    NotificationActivities activities = {NotificationType::Initial,
                                         NotificationShown::NotShown,
                                         NotificationAction::NoAction};
    InstallInfo installInfo = {false, "", "full", true, false};
    return mozilla::glean_pings::DefaultAgent.TestSubmission(
        [](const nsACString& aReason) {},
        [&]() {
          HRESULT result = SendDefaultAgentPing(
              browserInfo, pdfInfo, activities, 12, "NotPinned", installInfo);
          EXPECT_EQ(S_OK, result);
        });
  }

  mozilla::Maybe<bool> mSavedDisableTelemetry;
};

TEST_F(DefaultAgentPingTest, SubmitsWhenTelemetryEnabled) {
  ASSERT_TRUE(PingSubmitted(false));
}

TEST_F(DefaultAgentPingTest, DoesNotSubmitWhenTelemetryDisabled) {
  ASSERT_FALSE(PingSubmitted(true));
}

// Checks the previous default browsers (old and v2) SendDefaultAgentPing
// reports, given the agent's cached previous default and the default reported
// in the last ping.
class DefaultAgentPreviousBrowserV2Test : public ::testing::Test {
 protected:
  // Resetting FOG again later in the same process loses metric values, so
  // this happens once per suite rather than per test.
  static void SetUpTestSuite() {
    nsCString empty;
    ASSERT_EQ(NS_OK, mozilla::glean::impl::fog_test_reset(&empty, &empty));
  }

  void SetUp() override {
    MaybeQwordResult lastPingResult =
        RegistryGetValueQword(IsPrefixed::Unprefixed, LAST_PING_SENT_REG_NAME);
    ASSERT_TRUE(lastPingResult.isOk());
    mSavedLastPingSentAt = lastPingResult.unwrap();

    MaybeStringResult pingDefaultResult = RegistryGetValueString(
        IsPrefixed::Unprefixed, PING_CURRENT_DEFAULT_V2_REG_NAME);
    ASSERT_TRUE(pingDefaultResult.isOk());
    mSavedPingCurrentDefault = pingDefaultResult.unwrap();

    MaybeBoolResult disableResult =
        RegistryGetValueBool(IsPrefixed::Prefixed, DISABLE_TELEMETRY_REG_NAME);
    ASSERT_TRUE(disableResult.isOk());
    mSavedDisableTelemetry = disableResult.unwrap();

    ASSERT_TRUE(RegistrySetValueBool(IsPrefixed::Prefixed,
                                     DISABLE_TELEMETRY_REG_NAME, false)
                    .isOk());
  }

  void TearDown() override {
    if (mSavedLastPingSentAt.isSome()) {
      (void)RegistrySetValueQword(IsPrefixed::Unprefixed,
                                  LAST_PING_SENT_REG_NAME,
                                  mSavedLastPingSentAt.value());
    } else {
      (void)RegistryDeleteValue(IsPrefixed::Unprefixed,
                                LAST_PING_SENT_REG_NAME);
    }
    if (mSavedPingCurrentDefault.isSome()) {
      (void)RegistrySetValueString(IsPrefixed::Unprefixed,
                                   PING_CURRENT_DEFAULT_V2_REG_NAME,
                                   mSavedPingCurrentDefault->c_str());
    } else {
      (void)RegistryDeleteValue(IsPrefixed::Unprefixed,
                                PING_CURRENT_DEFAULT_V2_REG_NAME);
    }
    if (mSavedDisableTelemetry.isSome()) {
      (void)RegistrySetValueBool(IsPrefixed::Prefixed,
                                 DISABLE_TELEMETRY_REG_NAME,
                                 mSavedDisableTelemetry.value());
    } else {
      (void)RegistryDeleteValue(IsPrefixed::Prefixed,
                                DISABLE_TELEMETRY_REG_NAME);
    }
  }

  struct ReportedBrowsers {
    nsCString previous;
    nsCString previousV2;
  };

  ReportedBrowsers SendPing(Browser aCurrent, Browser aCachedPrevious) {
    (void)RegistryDeleteValue(IsPrefixed::Unprefixed, LAST_PING_SENT_REG_NAME);

    DefaultBrowserInfo browserInfo = {aCurrent, aCachedPrevious};
    DefaultPdfInfo pdfInfo = {PDFHandler::AdobeAcrobat};
    NotificationActivities activities = {NotificationType::Initial,
                                         NotificationShown::NotShown,
                                         NotificationAction::NoAction};
    InstallInfo installInfo = {false, "", "full", false, false};
    ReportedBrowsers reported;
    bool submitted = mozilla::glean_pings::DefaultAgent.TestSubmission(
        [&](const nsACString& aReason) {
          reported.previous =
              mozilla::glean::system_default::previous_browser.TestGetValue()
                  .unwrap()
                  .valueOr(nsCString());
          reported.previousV2 =
              mozilla::glean::system_default::previous_browser_v2.TestGetValue()
                  .unwrap()
                  .valueOr(nsCString());
        },
        [&]() {
          HRESULT result = SendDefaultAgentPing(
              browserInfo, pdfInfo, activities, 12, "NotPinned", installInfo);
          EXPECT_EQ(S_OK, result);
        });
    EXPECT_TRUE(submitted);
    return reported;
  }

  mozilla::Maybe<ULONGLONG> mSavedLastPingSentAt;
  mozilla::Maybe<std::string> mSavedPingCurrentDefault;
  mozilla::Maybe<bool> mSavedDisableTelemetry;
};

TEST_F(DefaultAgentPreviousBrowserV2Test, ReportsChangeMissedByCache) {
  ASSERT_TRUE(RegistrySetValueString(IsPrefixed::Unprefixed,
                                     PING_CURRENT_DEFAULT_V2_REG_NAME,
                                     "firefox")
                  .isOk());

  ReportedBrowsers first = SendPing(Browser::Chrome, Browser::Chrome);
  ASSERT_STREQ("chrome", first.previous.get());
  ASSERT_STREQ("firefox", first.previousV2.get());

  ReportedBrowsers second = SendPing(Browser::Chrome, Browser::Chrome);
  ASSERT_STREQ("chrome", second.previous.get());
  ASSERT_STREQ("chrome", second.previousV2.get());
}

TEST_F(DefaultAgentPreviousBrowserV2Test, KeepsLastDefaultAcrossError) {
  ASSERT_TRUE(RegistrySetValueString(IsPrefixed::Unprefixed,
                                     PING_CURRENT_DEFAULT_V2_REG_NAME,
                                     "firefox")
                  .isOk());

  ReportedBrowsers failed = SendPing(Browser::Error, Browser::Firefox);
  ASSERT_STREQ("firefox", failed.previous.get());
  ASSERT_STREQ("firefox", failed.previousV2.get());

  ReportedBrowsers recovered = SendPing(Browser::Firefox, Browser::Error);
  ASSERT_STREQ("error", recovered.previous.get());
  ASSERT_STREQ("firefox", recovered.previousV2.get());
}

TEST_F(DefaultAgentPreviousBrowserV2Test, FallsBackToCacheWithoutStoredValue) {
  (void)RegistryDeleteValue(IsPrefixed::Unprefixed,
                            PING_CURRENT_DEFAULT_V2_REG_NAME);

  ReportedBrowsers reported =
      SendPing(Browser::InternetExplorer, Browser::Opera);
  ASSERT_STREQ("opera", reported.previous.get());
  ASSERT_STREQ("opera", reported.previousV2.get());
}
