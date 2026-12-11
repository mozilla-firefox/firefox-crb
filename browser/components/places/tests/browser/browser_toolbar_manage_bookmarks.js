/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Tests that "Manage Bookmarks" in the bookmarks toolbar context menu opens
 * the Library on the item the context menu was opened on.
 */
"use strict";

let folder;
let bookmark;

add_setup(async function () {
  let toolbar = document.getElementById("PersonalToolbar");
  let wasCollapsed = toolbar.collapsed;
  await promiseSetToolbarVisibility(toolbar, true);

  folder = await PlacesUtils.bookmarks.insert({
    parentGuid: PlacesUtils.bookmarks.toolbarGuid,
    type: PlacesUtils.bookmarks.TYPE_FOLDER,
    title: "Folder",
  });
  bookmark = await PlacesUtils.bookmarks.insert({
    parentGuid: PlacesUtils.bookmarks.toolbarGuid,
    url: "https://example.com/",
    title: "Bookmark",
  });
  await TestUtils.waitForCondition(
    () => getToolbarNodeForItemGuid(bookmark.guid),
    "The bookmark should be on the toolbar"
  );

  registerCleanupFunction(async () => {
    let library = Services.wm.getMostRecentWindow("Places:Organizer");
    if (library) {
      await promiseLibraryClosed(library);
    }
    if (wasCollapsed) {
      await promiseSetToolbarVisibility(toolbar, false);
    }
    await PlacesUtils.bookmarks.eraseEverything();
  });
});

/**
 * Opens the context menu and activates "Manage Bookmarks".
 *
 * @param {Element} target The element to open the context menu on.
 * @param {number} [offsetX] Horizontal offset in target, defaults to center.
 * @returns {Promise<Window>} The Library window.
 */
async function manageBookmarksFrom(target, offsetX) {
  let placesContext = document.getElementById("placesContext");
  let shown = BrowserTestUtils.waitForEvent(placesContext, "popupshown");
  let rect = target.getBoundingClientRect();
  EventUtils.synthesizeMouse(
    target,
    offsetX ?? rect.width / 2,
    rect.height / 2,
    {
      button: 2,
      type: "contextmenu",
    }
  );
  await shown;

  let library = Services.wm.getMostRecentWindow("Places:Organizer");
  let opened = library ? null : BrowserTestUtils.domWindowOpenedAndLoaded();
  placesContext.activateItem(
    document.getElementById("placesContext_showAllBookmarks")
  );
  library ??= await opened;
  await SimpleTest.promiseFocus(library);
  return library;
}

function leftPaneGuid(library) {
  let node = library.PlacesOrganizer._places.selectedNode;
  return node && PlacesUtils.getConcreteItemGuid(node);
}

add_task(async function test_from_bookmark() {
  let library = await manageBookmarksFrom(
    getToolbarNodeForItemGuid(bookmark.guid)
  );
  await TestUtils.waitForCondition(
    () => library.ContentTree.view.selectedNode?.bookmarkGuid == bookmark.guid,
    "The bookmark should be selected in the right pane"
  );
  Assert.equal(
    leftPaneGuid(library),
    PlacesUtils.bookmarks.toolbarGuid,
    "The parent folder of the bookmark should be selected in the left pane"
  );
});

add_task(async function test_from_folder_with_library_open() {
  let library = await manageBookmarksFrom(
    getToolbarNodeForItemGuid(folder.guid)
  );
  await TestUtils.waitForCondition(
    () => leftPaneGuid(library) == folder.guid,
    "The folder should be selected in the left pane"
  );
  await promiseLibraryClosed(library);
});

add_task(async function test_from_empty_area() {
  let items = document.getElementById("PlacesToolbarItems");
  let library = await manageBookmarksFrom(
    items,
    items.getBoundingClientRect().width - 2
  );
  Assert.equal(
    leftPaneGuid(library),
    PlacesUtils.bookmarks.unfiledGuid,
    "Other Bookmarks should be selected in the left pane"
  );
  await promiseLibraryClosed(library);
});
