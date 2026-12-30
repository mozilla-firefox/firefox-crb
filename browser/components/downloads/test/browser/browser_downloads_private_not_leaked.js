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
      ["browser.download.enableDeletePrivate", false],
      ["browser.download.useDownloadDir", true],
    ],
  });
  await setDownloadDir();
  await task_resetState();
  // about:downloads also lists downloads from history.
  await PlacesUtils.history.clear();
});

async function assertAboutDownloadsCount(win, expected, message) {
  await BrowserTestUtils.withNewTab(
    { gBrowser: win.gBrowser, url: "about:blank" },
    async browser => {
      const loaded = BrowserTestUtils.waitForEvent(
        browser,
        "InitialDownloadsLoaded",
        true
      );
      BrowserTestUtils.startLoadingURIString(browser, "about:downloads");
      await loaded;
      await SpecialPowers.spawn(
        browser,
        [expected, message],
        async (count, description) => {
          await ContentTaskUtils.waitForCondition(
            () =>
              content.document.getElementById("downloadsListBox")
                .childElementCount == count,
            description
          );
          Assert.equal(
            content.document.getElementById("downloadsListBox")
              .childElementCount,
            count,
            description
          );
        }
      );
    }
  );
}

add_task(async function test_private_download_not_shown_in_normal_window() {
  const privateList = await Downloads.getList(Downloads.PRIVATE);
  const privateWindow = await BrowserTestUtils.openNewBrowserWindow({
    private: true,
  });
  registerCleanupFunction(async () => {
    for (const download of await privateList.getAll()) {
      await privateList.remove(download);
      await download.finalize(true);
    }
    await BrowserTestUtils.closeWindow(privateWindow);
  });

  await BrowserTestUtils.withNewTab(
    { gBrowser: privateWindow.gBrowser, url: "about:blank" },
    async browser => {
      const finished = promiseDownloadFinished(privateList);
      BrowserTestUtils.startLoadingURIString(
        browser,
        `${TEST_ROOT}downloads-unknown-type.sjs`
      );
      const download = await finished;
      ok(download.succeeded, "The download succeeded");
      ok(download.source.isPrivate, "The download is marked as private");
    }
  );

  await assertAboutDownloadsCount(
    privateWindow,
    1,
    "The private window lists the private download"
  );
  await assertAboutDownloadsCount(
    window,
    0,
    "The normal window does not list the private download"
  );

  const publicList = await Downloads.getList(Downloads.PUBLIC);
  Assert.equal(
    (await publicList.getAll()).length,
    0,
    "The public list is empty"
  );
});
