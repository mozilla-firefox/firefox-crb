/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const TEST_DIALOG_PATH = getRootDirectory(gTestPath) + "subdialog.xhtml";

/**
 * Tests that the dialog overlay stays within the dialog stack when the
 * browser is narrower than the dialog box.
 */
add_task(async function test_tabdialogbox_overlay_fits_narrow_browser() {
  await BrowserTestUtils.withNewTab("https://example.com", async browser => {
    let { dialog, closedPromise } = gBrowser
      .getTabDialogBox(browser)
      .open(TEST_DIALOG_PATH);
    await dialog._dialogReady;

    let container = browser.closest(".browserSidebarContainer");
    let stack = container.querySelector(".tab-prompt-dialog");
    let overlay = dialog._overlay;

    Assert.equal(
      overlay.getBoundingClientRect().width,
      stack.getBoundingClientRect().width,
      "Overlay fills the dialog stack at the default width"
    );

    container.style.maxWidth = "200px";

    let stackRect = stack.getBoundingClientRect();
    let overlayRect = overlay.getBoundingClientRect();
    Assert.less(
      stackRect.width,
      dialog._box.getBoundingClientRect().width,
      "Dialog stack is narrower than the dialog box"
    );
    Assert.greaterOrEqual(
      overlayRect.left,
      stackRect.left,
      "Overlay does not overflow the dialog stack on the left"
    );
    Assert.lessOrEqual(
      overlayRect.right,
      stackRect.right,
      "Overlay does not overflow the dialog stack on the right"
    );

    container.style.removeProperty("max-width");
    dialog.close();
    await closedPromise;
  });
});
