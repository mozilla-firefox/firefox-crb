/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_bookmarks_menu_alignmentcorner() {
  CustomizableUI.addWidgetToArea(
    "bookmarks-menu-button",
    CustomizableUI.AREA_NAVBAR
  );
  registerCleanupFunction(() => CustomizableUI.reset());

  const button = document.getElementById("bookmarks-menu-button");
  const popup = document.getElementById("BMB_bookmarksPopup");

  let positioned = BrowserTestUtils.waitForEvent(popup, "popuppositioned");
  let shown = BrowserTestUtils.waitForPopupEvent(popup, "shown");
  EventUtils.synthesizeMouseAtCenter(button, {});
  let event = await positioned;
  await shown;

  ok(event.isAnchored, "The bookmarks menu is anchored to its button");
  ok(
    ["topleft", "topright", "bottomleft", "bottomright"].includes(
      popup.getAttribute("alignmentcorner")
    ),
    `The bookmarks menu reflects the corner it hangs from, got ${popup.getAttribute("alignmentcorner")}`
  );

  let hidden = BrowserTestUtils.waitForPopupEvent(popup, "hidden");
  popup.hidePopup();
  await hidden;
});
