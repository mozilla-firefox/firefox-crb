/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const TEST_DIALOG_PATH = getRootDirectory(gTestPath) + "subdialog.xhtml";

add_task(async function test_tabdialogbox_clips_overflow_in_narrow_browser() {
  await BrowserTestUtils.withNewTab("https://example.com", async browser => {
    let { dialog, closedPromise } = gBrowser
      .getTabDialogBox(browser)
      .open(TEST_DIALOG_PATH);
    await dialog._dialogReady;

    let container = browser.closest(".browserSidebarContainer");
    let stack = container.querySelector(".tab-prompt-dialog");
    let overlay = dialog._overlay;

    try {
      container.style.maxWidth = "200px";

      let stackRect = stack.getBoundingClientRect();
      let boxRect = dialog._box.getBoundingClientRect();
      Assert.less(
        stackRect.width,
        boxRect.width,
        "Dialog box is wider than the stack so there is overflow to clip"
      );

      let y = boxRect.top + boxRect.height / 2;
      let insideX = stackRect.left + stackRect.width / 2;
      let outsideX =
        boxRect.right > stackRect.right
          ? stackRect.right + 1
          : stackRect.left - 1;

      Assert.ok(
        overlay.contains(document.elementFromPoint(insideX, y)),
        "The dialog overlay receives hits inside the stack"
      );
      Assert.ok(
        !overlay.contains(document.elementFromPoint(outsideX, y)),
        "The dialog overlay is clipped outside the stack"
      );

      stack.style.overflowX = "visible";
      Assert.ok(
        overlay.contains(document.elementFromPoint(outsideX, y)),
        "The same point hits the overlay when clipping is disabled"
      );
    } finally {
      stack.style.removeProperty("overflow-x");
      container.style.removeProperty("max-width");
      dialog.close();
      await closedPromise;
    }
  });
});
