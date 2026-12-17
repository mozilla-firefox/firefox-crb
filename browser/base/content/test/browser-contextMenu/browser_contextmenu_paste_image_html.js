/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Mochitest serves the same fixture on both origins.
const FIXTURE_PATH =
  getRootDirectory(gTestPath).replace("chrome://mochitests/content", "") +
  "file_contextmenu_paste_image_html.html";
const SOURCE_URL = `https://example.org${FIXTURE_PATH}`;
const DESTINATION_URL = `https://test1.example.org${FIXTURE_PATH}`;
const GLOBAL_CLIPBOARD = Ci.nsIClipboard.kGlobalClipboard;

async function copyUsingContentMenu(browser, selector, itemId) {
  const menu = document.getElementById("contentAreaContextMenu");
  const shown = BrowserTestUtils.waitForPopupEvent(menu, "shown");
  await BrowserTestUtils.synthesizeMouseAtCenter(
    selector,
    { type: "contextmenu", button: 2 },
    browser
  );
  await shown;
  try {
    const item = document.getElementById(itemId);
    Assert.ok(!item.hidden && !item.disabled, itemId + " is available");
    menu.activateItem(item);
  } finally {
    if (menu.state !== "closed") {
      const hidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
      menu.hidePopup();
      await hidden;
    }
  }
}

async function pasteInTab(tab) {
  await BrowserTestUtils.switchTab(gBrowser, tab);
  const browser = tab.linkedBrowser;
  await SpecialPowers.spawn(browser, [], () => {
    content.document.querySelector("#paste-target").focus();
    content.document.body.removeAttribute("data-paste-result");
  });
  EventUtils.synthesizeKey("v", { accelKey: true });
  return SpecialPowers.spawn(browser, [], async () => {
    const result = await ContentTaskUtils.waitForCondition(
      () => content.document.body.getAttribute("data-paste-result"),
      "The destination page handled the paste event"
    );
    return JSON.parse(result);
  });
}

add_task(async function test_paste_image_and_selected_html_between_origins() {
  await SpecialPowers.pushPrefEnv({
    set: [["clipboard.imageAsFile.enabled", false]],
  });
  // A known text-only clipboard also prevents a previous image from satisfying
  // the image-flavor wait.
  Cc["@mozilla.org/widget/clipboardhelper;1"]
    .getService(Ci.nsIClipboardHelper)
    .copyString("before copying from the content menu");

  info("Opening the destination clipboard fixture");
  const destinationTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    DESTINATION_URL
  );
  try {
    info("Opening the source clipboard fixture");
    await BrowserTestUtils.withNewTab(SOURCE_URL, async browser => {
      info("Copying the image through the context menu");
      const sourceTab = gBrowser.getTabForBrowser(browser);
      await BrowserTestUtils.waitForPaintingUnsuppressed(browser);
      await copyUsingContentMenu(
        browser,
        "#source-image",
        "context-copyimage-contents"
      );
      await TestUtils.waitForCondition(
        () =>
          Services.clipboard.hasDataMatchingFlavors(
            ["image/png"],
            GLOBAL_CLIPBOARD
          ),
        "Copy Image publishes PNG data"
      );
      Assert.deepEqual(
        await pasteInTab(destinationTab),
        { image: [2, 2, 255, 0, 0, 255] },
        "Pasting transfers the image bytes and preserves the pixel"
      );

      info("Copying the selected HTML through the context menu");
      await BrowserTestUtils.switchTab(gBrowser, sourceTab);
      await SpecialPowers.spawn(browser, [], () => {
        const range = content.document.createRange();
        range.selectNodeContents(content.document.querySelector("#source-text"));
        const selection = content.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      });
      await SimpleTest.promiseClipboardChange(
        markup => markup.includes("clipboard"),
        () =>
          copyUsingContentMenu(browser, "#source-text strong", "context-copy"),
        "text/html"
      );
      Assert.deepEqual(
        await pasteInTab(destinationTab),
        { plain: "Rich clipboard sample", bold: "clipboard" },
        "Pasting transfers plain text and preserves the selected HTML markup"
      );
    });
  } finally {
    BrowserTestUtils.removeTab(destinationTab);
    Services.clipboard.emptyClipboard(GLOBAL_CLIPBOARD);
  }
});
