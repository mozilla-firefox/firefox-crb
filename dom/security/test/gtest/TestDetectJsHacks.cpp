/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "gtest/gtest.h"
#include "mozilla/Atomics.h"
#include "mozilla/Preferences.h"
#include "nsContentSecurityUtils.h"

using namespace mozilla;

extern Atomic<bool, mozilla::Relaxed> sJSHacksChecked;
extern Atomic<bool, mozilla::Relaxed> sJSHacksPresent;
extern Atomic<bool, mozilla::Relaxed> sAutoConfigUnsandboxed;

static constexpr char kSignaturesPref[] = "xpinstall.signatures.required";
static constexpr char kConfigFilenamePref[] = "general.config.filename";

static bool RedetectJsHacks() {
  sJSHacksPresent = false;
  sJSHacksChecked = false;
  nsContentSecurityUtils::DetectJsHacks();
  EXPECT_TRUE(sJSHacksChecked);
  return sJSHacksPresent;
}

TEST(DetectJsHacks, AutoConfigSandbox)
{
  if (Preferences::HasDefaultValue("autoadmin.global_config_url") ||
      Preferences::HasUserValue("autoadmin.global_config_url") ||
      Preferences::GetBool("autoadmin.failover_to_cached", false)) {
    GTEST_SKIP() << "autoadmin prefs would mark JS hacks as present";
  }

  bool origChecked = sJSHacksChecked;
  bool origPresent = sJSHacksPresent;
  bool origUnsandboxed = sAutoConfigUnsandboxed;
  bool origSignaturesDefault =
      Preferences::GetBool(kSignaturesPref, true, PrefValueKind::Default);
  bool hadSignaturesUser = Preferences::HasUserValue(kSignaturesPref);
  bool origSignaturesUser = Preferences::GetBool(kSignaturesPref);
  bool hadConfigFilenameUser = Preferences::HasUserValue(kConfigFilenamePref);
  nsAutoCString origConfigFilename;
  Preferences::GetCString(kConfigFilenamePref, origConfigFilename);

  Preferences::SetBool(kSignaturesPref, true, PrefValueKind::Default);
  Preferences::ClearUser(kSignaturesPref);
  Preferences::ClearUser(kConfigFilenamePref);
  sAutoConfigUnsandboxed = false;

  EXPECT_FALSE(RedetectJsHacks()) << "No hacks without AutoConfig";

  Preferences::SetCString(kConfigFilenamePref, "autoconfig.cfg");
  EXPECT_FALSE(RedetectJsHacks()) << "A sandboxed AutoConfig is not a JS hack";

  nsContentSecurityUtils::NotifyUnsandboxedAutoConfig();
  EXPECT_FALSE(sJSHacksChecked)
      << "An unsandboxed AutoConfig forces JS hacks to be re-checked";
  EXPECT_TRUE(RedetectJsHacks()) << "An unsandboxed AutoConfig is a JS hack";

  sAutoConfigUnsandboxed = false;
  EXPECT_FALSE(RedetectJsHacks());
  nsContentSecurityUtils::NotifyUnsandboxedAutoConfig();
  nsContentSecurityUtils::DetectJsHacks();
  EXPECT_TRUE(sJSHacksPresent)
      << "An unsandboxed AutoConfig overrides an earlier check";

  if (hadConfigFilenameUser) {
    Preferences::SetCString(kConfigFilenamePref, origConfigFilename);
  } else {
    Preferences::ClearUser(kConfigFilenamePref);
  }
  Preferences::SetBool(kSignaturesPref, origSignaturesDefault,
                       PrefValueKind::Default);
  if (hadSignaturesUser) {
    Preferences::SetBool(kSignaturesPref, origSignaturesUser);
  }
  sAutoConfigUnsandboxed = origUnsandboxed;
  sJSHacksPresent = origPresent;
  sJSHacksChecked = origChecked;
}
