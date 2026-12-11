/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/**
 * Opening the report dialog on one New Tab must not open it on New Tabs
 * opened later (bug 2023464).
 */

const SECTIONS_FEED_URL =
  "https://example.com/browser/browser/extensions/newtab/test/browser/newtab_sections.json";

async function openNewTab() {
  const tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "about:newtab",
    false
  );
  await waitForPreloaded(tab.linkedBrowser);
  return tab;
}

function waitForSectionCards(browser) {
  return SpecialPowers.spawn(browser, [], async () => {
    await ContentTaskUtils.waitForCondition(
      () =>
        content.document.querySelector(
          ".ds-section-wrapper article.ds-card .context-menu-position-container"
        ) && content.document.getElementById("dialog-report"),
      "Section cards and the report dialog render"
    );
  });
}

add_task(async function test_report_dialog_stays_in_its_tab() {
  sinon
    .stub(DiscoveryStreamFeed.prototype, "generateFeedUrl")
    .returns(SECTIONS_FEED_URL);
  registerCleanupFunction(() => sinon.restore());
  registerCleanupFunction(() =>
    Services.prefs.clearUserPref(
      "browser.newtabpage.activity-stream.discoverystream.sections.interestPicker.visibleSections"
    )
  );

  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.newtab.preload", false],
      [
        "browser.newtabpage.activity-stream.discoverystream.sections.enabled",
        true,
      ],
      [
        "browser.newtabpage.activity-stream.discoverystream.reportContent.enabled",
        true,
      ],
      [
        "browser.newtabpage.activity-stream.discoverystream.config",
        JSON.stringify({
          collapsible: true,
          enabled: true,
          personalized: true,
        }),
      ],
      [
        "browser.newtabpage.activity-stream.discoverystream.endpoints",
        "https://example.com",
      ],
    ],
  });

  const firstTab = await openNewTab();
  await waitForSectionCards(firstTab.linkedBrowser);

  const reportOpenReachedMain = new Promise(resolve => {
    const { feeds } = AboutNewTab.activityStream.store;
    feeds.set("test-report-observer", {
      onAction(action) {
        if (action.type === "REPORT_CONTENT_OPEN") {
          feeds.delete("test-report-observer");
          resolve();
        }
      },
    });
  });

  await SpecialPowers.spawn(firstTab.linkedBrowser, [], async () => {
    const { document } = content;
    const reportItem = document
      .querySelector(
        ".ds-section-wrapper article.ds-card .context-menu-position-container"
      )
      .querySelector("panel-item span[data-l10n-id='newtab-menu-report']")
      .closest("panel-item");
    reportItem.click();
    const dialog = document.getElementById("dialog-report");
    await ContentTaskUtils.waitForCondition(
      () => dialog.open,
      "The report dialog opens in the tab it was summoned from"
    );
    // Dismiss it the way Esc does, without clicking Cancel.
    dialog.close();
  });
  await reportOpenReachedMain;

  Assert.ok(
    !AboutNewTab.activityStream.store.getState().DiscoveryStream.report.visible,
    "The parent store doesn't mark the report dialog as visible"
  );

  const secondTab = await openNewTab();
  await waitForSectionCards(secondTab.linkedBrowser);
  await SpecialPowers.spawn(secondTab.linkedBrowser, [], async () => {
    // Give the dialog's effect a chance to run.
    await new Promise(resolve => content.requestAnimationFrame(resolve));
    Assert.ok(
      !content.document.getElementById("dialog-report").open,
      "The report dialog isn't open in a later New Tab"
    );
  });

  BrowserTestUtils.removeTab(secondTab);
  BrowserTestUtils.removeTab(firstTab);
});
