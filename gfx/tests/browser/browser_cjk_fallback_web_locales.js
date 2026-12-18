/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// The default CJK fallback font order depends on the web content locales, which
// are derived from the app locale when intl.accept_languages is not set.
// The page language is set explicitly so that only the fallback order differs.
const PAGE_URL =
  "data:text/html;charset=utf-8," +
  encodeURIComponent(
    `<html lang="en"><body><p id="p" style="font-family: serif">漢字</p></body></html>`
  );

function getFallbackFont(browser) {
  return SpecialPowers.spawn(browser, [], () => {
    const range = content.document.createRange();
    range.selectNode(content.document.getElementById("p"));
    const faces = InspectorUtils.getUsedFontFaces(range);
    return faces.map(face => face.CSSFamilyName).join(",");
  });
}

function setAppLocale(locale) {
  Services.locale.requestedLocales = [locale];
  Assert.equal(
    Services.locale.acceptLanguages[0],
    locale,
    `The web locales follow the ${locale} app locale`
  );
}

add_setup(async function () {
  const originalAvailableLocales = Services.locale.availableLocales;
  const originalRequestedLocales = Services.locale.requestedLocales;
  registerCleanupFunction(() => {
    Services.locale.availableLocales = originalAvailableLocales;
    Services.locale.requestedLocales = originalRequestedLocales;
  });

  await SpecialPowers.pushPrefEnv({ clear: [["intl.accept_languages"]] });
  Services.locale.availableLocales = ["en-US", "ja", "zh-CN"];
});

add_task(async function test_new_page_follows_app_locale() {
  async function getNewPageFont(locale) {
    setAppLocale(locale);
    return BrowserTestUtils.withNewTab(PAGE_URL, getFallbackFont);
  }

  const jaFont = await getNewPageFont("ja");
  const zhFont = await getNewPageFont("zh-CN");
  Assert.notEqual(
    zhFont,
    jaFont,
    "Changing the app locale changes the CJK fallback font"
  );

  Assert.equal(
    await getNewPageFont("ja"),
    jaFont,
    "Changing the app locale back restores the CJK fallback font"
  );
});

// Content that is already displayed has to be reflowed when the web content
// locales change.
add_task(async function test_open_page_follows_web_locales() {
  setAppLocale("ja");

  await BrowserTestUtils.withNewTab(PAGE_URL, async browser => {
    const jaFont = await getFallbackFont(browser);

    setAppLocale("zh-CN");
    const zhFont = await getFallbackFont(browser);
    Assert.notEqual(
      zhFont,
      jaFont,
      "The open page is reflowed when the app locale changes the web locales"
    );

    setAppLocale("ja");
    Assert.equal(
      await getFallbackFont(browser),
      jaFont,
      "The open page follows the app locale back"
    );

    // Setting the pref changes the web locales independently of the app locale.
    await SpecialPowers.pushPrefEnv({
      set: [["intl.accept_languages", "zh-CN"]],
    });
    Assert.equal(
      await getFallbackFont(browser),
      zhFont,
      "The open page is reflowed when the pref changes the web locales"
    );
  });
});
