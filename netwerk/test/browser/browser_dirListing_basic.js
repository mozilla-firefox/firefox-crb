/*
 * Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

"use strict";

add_task(async function test_file_dir_listing_is_styled() {
  const dir = await IOUtils.createUniqueDirectory(
    PathUtils.tempDir,
    "dirListing"
  );
  registerCleanupFunction(() => IOUtils.remove(dir, { recursive: true }));

  await IOUtils.makeDirectory(PathUtils.join(dir, "subdir"));
  await IOUtils.writeUTF8(PathUtils.join(dir, "b.txt"), "b");
  await IOUtils.writeUTF8(PathUtils.join(dir, "a.txt"), "a");
  await IOUtils.writeUTF8(PathUtils.join(dir, ".hidden"), "hidden");

  const url = Services.io.newFileURI(new FileUtils.File(dir)).spec;
  const expectHidden = AppConstants.platform != "win";

  await BrowserTestUtils.withNewTab(
    { gBrowser, url },
    async function (browser) {
      await SpecialPowers.spawn(browser, [expectHidden], async hidden => {
        const doc = content.document;
        const sheet = Array.from(doc.styleSheets).find(s =>
          s.href?.endsWith("/dirListing/dirListing.css")
        );
        ok(sheet, "dirListing.css is linked");
        Assert.greater(sheet.cssRules.length, 0, "dirListing.css loaded");

        const table = doc.querySelector("table");
        is(table.getAttribute("order"), "", "dirListing.js ran");

        const nameHeader = table.tHead.rows[0].cells[0];
        nameHeader.click();
        is(table.getAttribute("order"), "asc", "Sorted ascending");
        nameHeader.click();
        is(table.getAttribute("order"), "desc", "Sorted descending");

        const showHidden = doc.getElementById("UI_showHidden");
        if (!hidden) {
          return;
        }
        const hiddenRow = doc.querySelector("tr.hidden-object");
        ok(hiddenRow, "Have a hidden row");
        is(
          content.getComputedStyle(showHidden).display,
          "block",
          "Show hidden toggle is visible"
        );
        isnot(
          content.getComputedStyle(hiddenRow).display,
          "none",
          "Hidden row shown while toggle is checked"
        );
        showHidden.querySelector("input").click();
        is(
          content.getComputedStyle(hiddenRow).display,
          "none",
          "Hidden row hidden after unchecking the toggle"
        );
      });
    }
  );
});
