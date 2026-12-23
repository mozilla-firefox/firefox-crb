/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Verifies that the about:addons theme pane shows a notice when the active
// theme has a fixed color scheme.

const { LightweightThemeManager } = ChromeUtils.importESModule(
  "resource://gre/modules/LightweightThemeManager.sys.mjs"
);

const DEFAULT_THEME_ID = "default-theme@mozilla.org";
const LIGHT_THEME_ID = "firefox-compact-light@mozilla.org";
const DARK_THEME_ID = "firefox-compact-dark@mozilla.org";
const ALPENGLOW_THEME_ID = "firefox-alpenglow@mozilla.org";

const getNotice = win =>
  win.document.querySelector("theme-color-scheme-notice");

async function assertNotice(win, { expectVisible, message }) {
  const notice = getNotice(win);
  Assert.equal(BrowserTestUtils.isVisible(notice), expectVisible, message);
  if (expectVisible) {
    const messageBar = notice.querySelector("moz-message-bar");
    Assert.ok(
      BrowserTestUtils.isVisible(messageBar),
      "Expect a visible moz-message-bar inside the notice"
    );
    Assert.ok(messageBar.dismissable, "moz-message-bar should be dismissable");
    await win.document.l10n.translateFragment(notice);
    Assert.ok(messageBar.message, "Expect the localized message to be set");
  }
}

async function enableTheme(themeId) {
  const theme = await AddonManager.getAddonByID(themeId);
  const themeChanged = TestUtils.topicObserved(
    "lightweight-theme-styling-update",
    () =>
      (LightweightThemeManager.themeData.theme?.id ?? DEFAULT_THEME_ID) ==
      themeId
  );
  await theme.enable();
  await themeChanged;
}

async function dismissNotice(win) {
  const messageBar = getNotice(win).querySelector("moz-message-bar");
  await messageBar.updateComplete;
  messageBar.closeButton.click();
}

registerCleanupFunction(async () => {
  const theme = await AddonManager.getAddonByID(DEFAULT_THEME_ID);
  await theme.enable();
});

add_task(async function test_notice_visibility() {
  const win = await loadInitialView("theme");
  await assertNotice(win, {
    expectVisible: false,
    message: "Notice hidden with the default theme",
  });

  for (const [themeId, expectVisible] of [
    [LIGHT_THEME_ID, true],
    [DARK_THEME_ID, true],
    [ALPENGLOW_THEME_ID, false],
    [DEFAULT_THEME_ID, false],
  ]) {
    await enableTheme(themeId);
    await assertNotice(win, {
      expectVisible,
      message: `Notice should be ${expectVisible ? "shown" : "hidden"} with ${themeId}`,
    });
  }

  await closeView(win);
});

add_task(async function test_notice_dismiss() {
  await enableTheme(LIGHT_THEME_ID);
  let win = await loadInitialView("theme");
  await assertNotice(win, {
    expectVisible: true,
    message: "Notice shown before dismissing",
  });

  await dismissNotice(win);
  Assert.ok(
    !getNotice(win).querySelector("moz-message-bar"),
    "Notice hidden after dismissing"
  );

  await enableTheme(DARK_THEME_ID);
  await assertNotice(win, {
    expectVisible: true,
    message: "Notice shown again after changing themes",
  });

  await dismissNotice(win);
  Assert.ok(
    !getNotice(win).querySelector("moz-message-bar"),
    "Notice hidden after dismissing again"
  );

  await switchView(win, "extension");
  await switchView(win, "theme");
  await assertNotice(win, {
    expectVisible: true,
    message: "Notice shown again after going back to the themes list",
  });

  await closeView(win);
  await enableTheme(DEFAULT_THEME_ID);
});
