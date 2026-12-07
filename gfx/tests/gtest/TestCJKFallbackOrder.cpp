/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "gfxPlatform.h"
#include "gfxPlatformFontList.h"
#include "gtest/gtest.h"
#include "mozilla/Preferences.h"

using mozilla::Preferences;

static eFontPrefLang FirstCJKFallbackLang(bool aResistFingerprinting) {
  eFontPrefLang langs[kMaxLenPrefLangList];
  uint32_t len = 0;
  gfxPlatformFontList::PlatformFontList()->GetLangPrefs(
      langs, len, eFontPrefLang_CJKSet, eFontPrefLang_Western,
      aResistFingerprinting);
  return len ? langs[0] : eFontPrefLang_Others;
}

TEST(Gfx_CJKFallbackOrder, IgnoresLocalesUnderRFP)
{
  gfxPlatform::GetPlatform();
  auto* pfl = gfxPlatformFontList::PlatformFontList();

  Preferences::SetCString("intl.accept_languages", "ja");
  pfl->ClearLangGroupPrefFonts();

  EXPECT_EQ(FirstCJKFallbackLang(false), eFontPrefLang_Japanese);
  EXPECT_EQ(FirstCJKFallbackLang(true), eFontPrefLang_ChineseCN);

  Preferences::ClearUser("intl.accept_languages");
  pfl->ClearLangGroupPrefFonts();
}

TEST(Gfx_CJKFallbackOrder, KeepsPageLanguageFirstUnderRFP)
{
  gfxPlatform::GetPlatform();
  eFontPrefLang langs[kMaxLenPrefLangList];
  uint32_t len = 0;
  gfxPlatformFontList::PlatformFontList()->GetLangPrefs(
      langs, len, eFontPrefLang_CJKSet, eFontPrefLang_Korean,
      /* aResistFingerprinting */ true);
  ASSERT_GT(len, 0u);
  EXPECT_EQ(langs[0], eFontPrefLang_Korean);
}
