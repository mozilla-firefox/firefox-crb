/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

add_task(async function test_save_page_from_content_context_menu() {
  const { Downloads } = ChromeUtils.importESModule(
    "resource://gre/modules/Downloads.sys.mjs"
  );
  const pageURL =
    "https://example.org/document-builder.sjs?html=" +
    encodeURIComponent("<title>Save page</title><p id='content'>Save this page</p>");
  const directory = await IOUtils.createUniqueDirectory(
    PathUtils.tempDir,
    "save-page"
  );
  const target = PathUtils.join(directory, "page.html");
  const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  file.initWithPath(target);
  const picker = SpecialPowers.MockFilePicker;
  picker.init(window.browsingContext);
  const list = await Downloads.getList(Downloads.PUBLIC);
  const menu = document.getElementById("contentAreaContextMenu");
  // Other downloads can remain in the public list from earlier tests.
  let download;
  const view = {
    onDownloadChanged(entry) {
      if (entry.target.path === target) {
        download = entry;
      }
    },
  };
  await list.addView(view);
  try {
    // Select the destination without opening a native file picker.
    picker.showCallback = () => {
      picker.setFiles([file]);
      return Ci.nsIFilePicker.returnOK;
    };
    info("Opening the local page to save");
    await BrowserTestUtils.withNewTab(pageURL, async browser => {
      await BrowserTestUtils.waitForPaintingUnsuppressed(browser);
      const shown = BrowserTestUtils.waitForPopupEvent(menu, "shown");
      await BrowserTestUtils.synthesizeMouseAtCenter(
        "#content",
        { type: "contextmenu", button: 2 },
        browser
      );
      await shown;
      info("Activating Save Page As");
      menu.activateItem(document.getElementById("context-savepage"));
      await TestUtils.waitForCondition(
        () => download?.stopped,
        "Save Page As finishes writing to the selected file"
      );
      Assert.ok(download.succeeded, "The page download succeeded");
      Assert.ok(
        (await IOUtils.readUTF8(target)).includes("Save this page"),
        "The saved file contains the page content"
      );
    });
  } finally {
    await list.removeView(view);
    if (download) {
      await list.remove(download);
      await download.finalize(true);
    }
    await IOUtils.remove(directory, { recursive: true });
    if (menu.state !== "closed") {
      menu.hidePopup();
    }
    picker.cleanup();
  }
});
