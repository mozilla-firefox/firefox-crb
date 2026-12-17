/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

add_task(async function test_save_page_from_content_context_menu() {
  const { Downloads } = ChromeUtils.importESModule(
    "resource://gre/modules/Downloads.sys.mjs"
  );
  const pageURL =
    "https://example.org/document-builder.sjs?html=" +
    encodeURIComponent(
      "<title>Save page</title><p id='content'>Save this page</p>"
    );
  const list = await Downloads.getList(Downloads.PUBLIC);
  const directory = await IOUtils.createUniqueDirectory(
    PathUtils.tempDir,
    "save-page"
  );
  const target = PathUtils.join(directory, "page.html");
  const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  file.initWithPath(target);

  // Other downloads can remain in the public list from earlier tests.
  async function findSavedPage() {
    const downloads = await list.getAll();
    return downloads.find(download => download.target.path === target);
  }

  const menu = document.getElementById("contentAreaContextMenu");
  const picker = SpecialPowers.MockFilePicker;
  picker.init(window.browsingContext);
  try {
    // Select the destination without opening a native file picker.
    picker.setFiles([file]);
    picker.returnValue = Ci.nsIFilePicker.returnOK;

    info("Opening the local page to save");
    await BrowserTestUtils.withNewTab(pageURL, async browser => {
      await BrowserTestUtils.waitForPaintingUnsuppressed(
        browser.browsingContext
      );
      const shown = BrowserTestUtils.waitForPopupEvent(menu, "shown");
      await BrowserTestUtils.synthesizeMouseAtCenter(
        "#content",
        { type: "contextmenu", button: 2 },
        browser
      );
      await shown;
      info("Activating Save Page As");
      menu.activateItem(document.getElementById("context-savepage"));

      const download = await TestUtils.waitForCondition(async () => {
        const entry = await findSavedPage();
        // A download that has yet to start can also be marked stopped.
        if (
          entry?.stopped &&
          (entry.succeeded || entry.error || entry.canceled)
        ) {
          return entry;
        }
        return null;
      }, "Save Page As finishes writing to the selected file");
      Assert.ok(download.succeeded, "The page download succeeded");
      Assert.ok(
        (await IOUtils.readUTF8(target)).includes("Save this page"),
        "The saved file contains the page content"
      );
    });
  } finally {
    if (menu.state !== "closed") {
      menu.hidePopup();
    }
    picker.cleanup();

    try {
      const download = await findSavedPage();
      if (download) {
        await list.remove(download);
        await download.finalize(true);
      }
    } finally {
      await IOUtils.remove(directory, { recursive: true });
    }
  }
});
