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
    ],
  });
  await setDownloadDir();
  registerCleanupFunction(task_resetState);
});

add_task(async function test_panel_keeps_file_extension() {
  const list = await Downloads.getList(Downloads.PUBLIC);

  for (const extension of ["apk", "epub"]) {
    await task_resetState();
    await BrowserTestUtils.withNewTab("about:blank", async browser => {
      const finished = promiseDownloadFinished(list);
      BrowserTestUtils.startLoadingURIString(
        browser,
        `${TEST_ROOT}downloads-extension.sjs?${extension}`
      );
      const download = await finished;
      ok(download.succeeded, `The ${extension} download succeeded`);
    });

    await task_openPanel();
    const name = document.querySelector("#downloadsListBox .downloadTarget");
    Assert.stringMatches(
      name.textContent,
      new RegExp(`^sample.*\\.${extension}$`),
      `The panel shows the .${extension} extension`
    );
    DownloadsPanel.hidePanel();
  }
});
