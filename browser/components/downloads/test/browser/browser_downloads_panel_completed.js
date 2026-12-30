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
      ["browser.download.alwaysOpenPanel", false],
      ["browser.download.useDownloadDir", true],
      ["browser.safebrowsing.downloads.enabled", false],
    ],
  });
  await setDownloadDir();
  registerCleanupFunction(task_resetState);
});

add_task(async function test_completed_executable_download_in_panel() {
  await task_resetState();
  const list = await Downloads.getList(Downloads.PUBLIC);

  await BrowserTestUtils.withNewTab("about:blank", async browser => {
    const finished = promiseDownloadFinished(list);
    BrowserTestUtils.startLoadingURIString(
      browser,
      `${TEST_ROOT}downloads-exe.sjs`
    );
    const download = await finished;
    ok(download.succeeded, "The download succeeded");
  });

  await task_openPanel();
  const item = document.querySelector("#downloadsListBox richlistitem");
  Assert.stringMatches(
    item.querySelector(".downloadTarget").textContent,
    /^sample.*\.exe$/,
    "The panel shows the .exe extension"
  );
  Assert.equal(
    item.querySelector(".downloadProgress").getAttribute("value"),
    "100",
    "The panel shows the download as complete"
  );
  DownloadsPanel.hidePanel();
  // Leave the file on disk, as it can still be locked on Windows.
  await list.removeFinished();
});
