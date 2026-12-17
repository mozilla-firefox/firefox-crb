/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

add_task(async function test_take_screenshot_from_content_context_menu() {
  // Serve the suite's short-page fixture from the local HTTPS test alias.
  const pageURL = "https://example.org" + new URL(SHORT_TEST_PAGE).pathname;

  info("Opening the local screenshot fixture");
  await BrowserTestUtils.withNewTab(pageURL, async browser => {
    const menu = document.getElementById("contentAreaContextMenu");
    const helper = new ScreenshotsHelper(browser);
    Assert.ok(
      !helper.panel || BrowserTestUtils.isHidden(helper.panel),
      "The screenshot UI starts hidden"
    );

    try {
      await BrowserTestUtils.waitForPaintingUnsuppressed(
        browser.browsingContext
      );
      const shown = BrowserTestUtils.waitForPopupEvent(menu, "shown");
      await BrowserTestUtils.synthesizeMouseAtCenter(
        "#testPageElement",
        { type: "contextmenu", button: 2 },
        browser
      );
      await shown;
      info("Activating Take Screenshot");
      const hidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
      menu.activateItem(menu.querySelector("#context-take-screenshot"));
      await hidden;
      await helper.waitForOverlay();
    } finally {
      if (menu.state !== "closed") {
        menu.hidePopup();
      }
      if (helper.panel && BrowserTestUtils.isVisible(helper.panel)) {
        // The overlay handles Escape in the content process.
        await helper.escapeKeyInContent();
        await helper.waitForOverlayClosed();
      }
    }
  });
});
