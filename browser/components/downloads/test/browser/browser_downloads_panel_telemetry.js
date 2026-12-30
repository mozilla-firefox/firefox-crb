/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const TEST_ROOT = getRootDirectory(gTestPath).replace(
  "chrome://mochitests/content",
  "https://example.com"
);

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.download.always_ask_before_handling_new_types", false],
      ["browser.download.useDownloadDir", true],
    ],
  });
  await setDownloadDir();
  registerCleanupFunction(task_resetState);
});

async function downloadFile() {
  const list = await Downloads.getList(Downloads.PUBLIC);
  await BrowserTestUtils.withNewTab("about:blank", async browser => {
    const finished = promiseDownloadFinished(list);
    BrowserTestUtils.startLoadingURIString(
      browser,
      `${TEST_ROOT}downloads-unknown-type.sjs`
    );
    const download = await finished;
    ok(download.succeeded, "The download succeeded");
  });
}

// Leave the file on disk: on Windows it can still be locked right after the
// download finishes, and removing it then fails.
async function removeFromList() {
  const list = await Downloads.getList(Downloads.PUBLIC);
  await list.removeFinished();
}

async function hidePanelAndWait() {
  DownloadsPanel.hidePanel();
  await TestUtils.waitForCondition(
    () => DownloadsPanel.panel.state == "closed",
    "Waiting for the panel to close"
  );
}

add_task(async function test_panel_shown_not_recorded_without_panel() {
  await task_resetState();
  await SpecialPowers.pushPrefEnv({
    set: [["browser.download.alwaysOpenPanel", false]],
  });
  Services.fog.testResetFOG();

  await downloadFile();

  Assert.equal(
    Glean.downloads.panelShown.testGetValue(),
    null,
    "Nothing is recorded if the panel does not open"
  );
  await removeFromList();
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_panel_shown_counts_each_opening() {
  await task_resetState();
  await SpecialPowers.pushPrefEnv({
    set: [["browser.download.alwaysOpenPanel", true]],
  });
  Services.fog.testResetFOG();
  await promiseFocus();

  let shown = promisePanelOpened();
  await downloadFile();
  await shown;
  Assert.equal(
    Glean.downloads.panelShown.testGetValue(),
    1,
    "Opening the panel for a new download is recorded"
  );
  await hidePanelAndWait();

  const button = document.getElementById("downloads-button");
  for (let i = 0; i < 10; i++) {
    shown = promisePanelOpened();
    EventUtils.synthesizeMouseAtCenter(button, {});
    await shown;
    await hidePanelAndWait();
  }

  Assert.equal(
    Glean.downloads.panelShown.testGetValue(),
    11,
    "Each opening from the toolbar button is recorded"
  );
  await removeFromList();
  await SpecialPowers.popPrefEnv();
});
