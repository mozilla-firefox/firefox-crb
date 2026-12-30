/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { PlacesTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/PlacesTestUtils.sys.mjs"
);

const { showBookmarksSidebar } = SidebarTestUtils.bookmarks;

const UPDATED_BOOKMARKS_PREF = "sidebar.updatedBookmarks.enabled";

add_setup(async () => {
  await SpecialPowers.pushPrefEnv({
    set: [[UPDATED_BOOKMARKS_PREF, true]],
  });
  await PlacesUtils.bookmarks.eraseEverything();
  await SidebarTestUtils.waitForInitialized(window);
  registerCleanupFunction(async () => {
    await PlacesUtils.bookmarks.eraseEverything();
    SidebarTestUtils.closePanel(window);
  });
});

add_task(async function test_bookmarks_drag_reorders_items() {
  const bmA = await addBookmark({
    title: "Drag First",
    url: "https://example.com/a",
  });
  const bmB = await addBookmark({
    title: "Drag Second",
    url: "https://example.com/b",
  });

  const { component, contentWindow } = await showBookmarksSidebar(window);
  const tabList = component.bookmarkList;

  const rowA = await getBookmarkRow(tabList, bmA);
  const rowB = await getBookmarkRow(tabList, bmB);
  ok(rowA && rowB, "Both bookmark rows are visible.");

  let fetchA = await PlacesUtils.bookmarks.fetch(bmA.guid);
  let fetchB = await PlacesUtils.bookmarks.fetch(bmB.guid);
  Assert.less(fetchA.index, fetchB.index, "Bookmark A is before B initially.");

  const rectB = rowB.getBoundingClientRect();
  EventUtils.synthesizeDrop(
    rowA,
    rowB,
    null,
    "move",
    contentWindow,
    contentWindow,
    {
      clientX: rectB.left + rectB.width / 2,
      clientY: rectB.top + rectB.height * 0.75,
      _domDispatchOnly: true,
    }
  );

  await TestUtils.waitForCondition(async () => {
    fetchA = await PlacesUtils.bookmarks.fetch(bmA.guid);
    fetchB = await PlacesUtils.bookmarks.fetch(bmB.guid);
    return fetchA.index > fetchB.index;
  }, "Bookmark A moves after B.");

  await PlacesUtils.bookmarks.remove(bmA.guid);
  await PlacesUtils.bookmarks.remove(bmB.guid);
  SidebarTestUtils.closePanel(window);
});

add_task(async function test_bookmarks_drag_into_folder() {
  const folder = await addFolder("Drop Target Folder");
  await addBookmark({
    title: "Inside Folder Already",
    parentGuid: folder.guid,
  });
  const bm = await addBookmark({
    title: "Drag To Folder",
    url: "https://example.com/drag",
  });

  const { component, contentWindow } = await showBookmarksSidebar(window);
  const tabList = component.bookmarkList;

  const bookmarkRow = await getBookmarkRow(tabList, bm);
  const folderSummary = (
    await getBookmarkFolder(tabList, folder)
  ).querySelector("summary");
  ok(
    bookmarkRow && folderSummary,
    "Bookmark row and folder summary are found."
  );

  const rectSummary = folderSummary.getBoundingClientRect();
  EventUtils.synthesizeDrop(
    bookmarkRow,
    folderSummary,
    null,
    "move",
    contentWindow,
    contentWindow,
    {
      clientX: rectSummary.left + rectSummary.width / 2,
      clientY: rectSummary.top + rectSummary.height * 0.5,
      _domDispatchOnly: true,
    }
  );

  await TestUtils.waitForCondition(async () => {
    const fetchBm = await PlacesUtils.bookmarks.fetch(bm.guid);
    return fetchBm.parentGuid === folder.guid;
  }, "Bookmark is moved into the folder.");

  await PlacesUtils.bookmarks.remove({ guid: folder.guid });
  SidebarTestUtils.closePanel(window);
});

async function dropBookmarkOnFolderShortcut(targetFolderGuid) {
  await addBookmark({
    title: "Inside Shortcut Target",
    url: "https://example.com/inside-shortcut-target",
    parentGuid: targetFolderGuid,
  });
  const shortcut = await PlacesUtils.bookmarks.insert({
    parentGuid: PlacesUtils.bookmarks.toolbarGuid,
    title: "Drop Target Shortcut",
    url: `place:parent=${targetFolderGuid}`,
  });
  const bm = await addBookmark({
    title: "Drag To Shortcut",
    url: "https://example.com/drag-to-shortcut",
  });

  const { component, contentWindow } = await showBookmarksSidebar(window);
  const tabList = component.bookmarkList;

  const bookmarkRow = await getBookmarkRow(tabList, bm);
  const shortcutSummary = (
    await getBookmarkFolder(tabList, shortcut)
  ).querySelector("summary");
  ok(
    bookmarkRow && shortcutSummary,
    "Bookmark row and folder shortcut summary are found."
  );

  const rectSummary = shortcutSummary.getBoundingClientRect();
  EventUtils.synthesizeDrop(
    bookmarkRow,
    shortcutSummary,
    null,
    "move",
    contentWindow,
    contentWindow,
    {
      clientX: rectSummary.left + rectSummary.width / 2,
      clientY: rectSummary.top + rectSummary.height * 0.5,
      _domDispatchOnly: true,
    }
  );

  await TestUtils.waitForCondition(async () => {
    const fetchBm = await PlacesUtils.bookmarks.fetch(bm.guid);
    return fetchBm.parentGuid === targetFolderGuid;
  }, "Bookmark is moved into the folder the shortcut points to.");

  await PlacesUtils.bookmarks.eraseEverything();
  SidebarTestUtils.closePanel(window);
}

add_task(async function test_bookmarks_drag_into_folder_shortcut() {
  const folder = await addFolder("Shortcut Target Folder");
  await dropBookmarkOnFolderShortcut(folder.guid);
});

add_task(async function test_bookmarks_drag_into_root_folder_shortcut() {
  await dropBookmarkOnFolderShortcut(PlacesUtils.bookmarks.menuGuid);
});

/**
 * Creates a folder in Other Bookmarks holding the given bookmarks, adds a
 * shortcut to it in the toolbar, and opens the shortcut in the sidebar.
 *
 * @param {string[]} titles - Titles of the bookmarks to create in the folder.
 */
async function openFolderShortcutWithBookmarks(titles) {
  const folder = await addFolder(
    "Shortcut Contents Folder",
    PlacesUtils.bookmarks.unfiledGuid
  );
  const bookmarks = [];
  for (const [i, title] of titles.entries()) {
    bookmarks.push(
      await addBookmark({
        title,
        url: `https://example.com/shortcut-contents-${i}`,
        parentGuid: folder.guid,
      })
    );
  }
  const shortcut = await PlacesUtils.bookmarks.insert({
    parentGuid: PlacesUtils.bookmarks.toolbarGuid,
    title: "Shortcut Contents",
    url: `place:parent=${folder.guid}`,
  });

  const { component, contentWindow } = await showBookmarksSidebar(window);
  const tabList = component.bookmarkList;
  const shortcutDetails = await getBookmarkFolder(tabList, shortcut);
  await SidebarTestUtils.bookmarks.openFolder(shortcutDetails);
  const shortcutList = shortcutDetails.querySelector("sidebar-bookmark-list");
  const rows = [];
  for (const bookmark of bookmarks) {
    rows.push(
      await SidebarTestUtils.bookmarks.findBookmarkItemByGuid(
        shortcutList,
        "rowEls",
        bookmark.guid
      )
    );
  }
  return { folder, bookmarks, rows, tabList, contentWindow };
}

add_task(async function test_bookmarks_drag_reorders_within_folder_shortcut() {
  const {
    folder,
    bookmarks: [bmA, bmB],
    rows: [rowA, rowB],
    contentWindow,
  } = await openFolderShortcutWithBookmarks([
    "Shortcut First",
    "Shortcut Second",
  ]);
  ok(rowA && rowB, "Both bookmark rows are visible inside the shortcut.");

  const rectB = rowB.getBoundingClientRect();
  EventUtils.synthesizeDrop(
    rowA,
    rowB,
    null,
    "move",
    contentWindow,
    contentWindow,
    {
      clientX: rectB.left + rectB.width / 2,
      clientY: rectB.top + rectB.height * 0.75,
      _domDispatchOnly: true,
    }
  );

  await TestUtils.waitForCondition(async () => {
    const fetchA = await PlacesUtils.bookmarks.fetch(bmA.guid);
    const fetchB = await PlacesUtils.bookmarks.fetch(bmB.guid);
    return fetchA.index > fetchB.index;
  }, "Bookmark A moves after B within the shortcut's target folder.");
  Assert.equal(
    (await PlacesUtils.bookmarks.fetch(bmA.guid)).parentGuid,
    folder.guid,
    "Bookmark A stays in the shortcut's target folder."
  );

  await PlacesUtils.bookmarks.eraseEverything();
  SidebarTestUtils.closePanel(window);
});

add_task(async function test_bookmarks_drag_to_position_in_folder_shortcut() {
  const bm = await addBookmark({
    title: "Drag Into Shortcut Position",
    url: "https://example.com/drag-into-shortcut-position",
  });
  const {
    folder,
    rows: [, lastRow],
    tabList,
    contentWindow,
  } = await openFolderShortcutWithBookmarks([
    "Shortcut First",
    "Shortcut Last",
  ]);
  const bookmarkRow = await getBookmarkRow(tabList, bm);
  ok(bookmarkRow && lastRow, "Source row and shortcut row are found.");

  const rect = lastRow.getBoundingClientRect();
  EventUtils.synthesizeDrop(
    bookmarkRow,
    lastRow,
    null,
    "move",
    contentWindow,
    contentWindow,
    {
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height * 0.25,
      _domDispatchOnly: true,
    }
  );

  await TestUtils.waitForCondition(async () => {
    const fetchBm = await PlacesUtils.bookmarks.fetch(bm.guid);
    return fetchBm.parentGuid === folder.guid && fetchBm.index === 1;
  }, "Bookmark is dropped between the shortcut's two bookmarks.");

  await PlacesUtils.bookmarks.eraseEverything();
  SidebarTestUtils.closePanel(window);
});

add_task(async function test_bookmarks_drag_hover_expands_folder() {
  const folder = await addFolder("Hover Expand Folder");
  await addBookmark({
    title: "Inside Hover Folder",
    parentGuid: folder.guid,
  });
  const bm = await addBookmark({
    title: "Hover Drag Source",
    url: "https://example.com/hover-drag",
  });

  const { component, contentWindow } = await showBookmarksSidebar(window);
  const tabList = component.bookmarkList;

  const bookmarkRow = await getBookmarkRow(tabList, bm);
  const folderDetails = await getBookmarkFolder(tabList, folder);
  const folderSummary = folderDetails.querySelector("summary");
  ok(bookmarkRow && folderSummary, "Source row and target folder are found.");
  ok(!folderDetails.open, "Target folder starts collapsed.");

  EventUtils.startDragSession(contentWindow, "move");
  try {
    const rect = folderSummary.getBoundingClientRect();
    EventUtils.synthesizeDragOver(
      bookmarkRow,
      folderSummary,
      null,
      "move",
      contentWindow,
      contentWindow,
      {
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height * 0.5,
        _domDispatchOnly: true,
      }
    );

    await TestUtils.waitForCondition(
      () => folderDetails.open,
      "Collapsed folder auto-expands while hovered during a drag."
    );

    const bmAfter = await PlacesUtils.bookmarks.fetch(bm.guid);
    Assert.equal(
      bmAfter.parentGuid,
      PlacesUtils.bookmarks.toolbarGuid,
      "Hovering must not move the dragged bookmark."
    );
  } finally {
    const sess = contentWindow.windowUtils.dragSession;
    if (sess) {
      sess.endDragSession(true);
    }
  }

  await PlacesUtils.bookmarks.remove({ guid: folder.guid });
  await PlacesUtils.bookmarks.remove({ guid: bm.guid });
  SidebarTestUtils.closePanel(window);
});

add_task(async function test_bookmarks_drag_url_to_panel() {
  const folder = await addFolder("URL Drop Target Folder");
  await addBookmark({
    title: "Existing Bookmark",
    parentGuid: folder.guid,
  });

  const { component, contentWindow } = await showBookmarksSidebar(window);
  const tabList = component.bookmarkList;

  const folderSummary = (
    await getBookmarkFolder(tabList, folder)
  ).querySelector("summary");
  ok(folderSummary, "Drop target folder summary found.");

  const rectSummary = folderSummary.getBoundingClientRect();
  const promiseAdded = PlacesTestUtils.waitForNotification("bookmark-added");
  // Use the browser tab as a neutral external drag source so the sidebar's
  // own dragstart handler does not add TYPE_X_MOZ_PLACE data that would take
  // priority over the explicit text/x-moz-url data.
  EventUtils.synthesizeDrop(
    gBrowser.selectedTab,
    folderSummary,
    [
      [
        {
          type: "text/x-moz-url",
          data: "https://example.com/dropped\nDropped URL",
        },
      ],
    ],
    "copy",
    window,
    contentWindow,
    {
      clientX: rectSummary.left + rectSummary.width / 2,
      clientY: rectSummary.top + rectSummary.height * 0.5,
      _domDispatchOnly: true,
    }
  );

  await promiseAdded;

  const fetchInfo = await PlacesUtils.bookmarks.fetch({
    url: "https://example.com/dropped",
  });
  ok(fetchInfo, "Dropped URL was bookmarked.");
  Assert.equal(
    fetchInfo.parentGuid,
    folder.guid,
    "Dropped URL bookmark is in the target folder."
  );

  await PlacesUtils.bookmarks.remove({ guid: folder.guid });
  SidebarTestUtils.closePanel(window);
});

add_task(async function test_bookmarks_drag_tab_to_panel() {
  const bm = await addBookmark({ title: "Tab Drop Target" });
  const tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "https://example.com/tab-page"
  );

  const { component, contentWindow } = await showBookmarksSidebar(window);
  const tabList = component.bookmarkList;

  const targetRow = await getBookmarkRow(tabList, bm);
  ok(targetRow, "Drop target bookmark row found.");

  const rectRow = targetRow.getBoundingClientRect();
  const promiseAdded = PlacesTestUtils.waitForNotification("bookmark-added");
  EventUtils.synthesizeDrop(
    tab,
    targetRow,
    null,
    "copy",
    window,
    contentWindow,
    {
      clientX: rectRow.left + rectRow.width / 2,
      clientY: rectRow.top + rectRow.height * 0.75,
      _domDispatchOnly: true,
    }
  );

  await promiseAdded;

  const fetchInfo = await PlacesUtils.bookmarks.fetch({
    url: "https://example.com/tab-page",
  });
  ok(fetchInfo, "Tab page was bookmarked after drag.");
  Assert.equal(
    fetchInfo.parentGuid,
    PlacesUtils.bookmarks.toolbarGuid,
    "Tab bookmark is in the toolbar folder."
  );

  await PlacesUtils.bookmarks.remove(fetchInfo.guid);
  BrowserTestUtils.removeTab(tab);
  await PlacesUtils.bookmarks.remove(bm.guid);
  SidebarTestUtils.closePanel(window);
});

/**
 * Drags a row to a point and drops it there.
 *
 * @param {SidebarBookmarkRow} sourceRow
 * @param {Element} hit - The element at the point.
 * @param {number} clientX
 * @param {number} clientY
 * @param {Function} checkDragOver - Called before the drop.
 */
function dropAtPoint(sourceRow, hit, clientX, clientY, checkDragOver) {
  const contentWindow = hit.documentGlobal;
  const dragEvent = { clientX, clientY, _domDispatchOnly: true };
  EventUtils.startDragSession(contentWindow, "move");
  try {
    const [result, dataTransfer] = EventUtils.synthesizeDragOver(
      sourceRow,
      hit,
      null,
      "move",
      contentWindow,
      contentWindow,
      dragEvent
    );
    checkDragOver();
    EventUtils.synthesizeDropAfterDragOver(
      result,
      dataTransfer,
      hit,
      contentWindow,
      dragEvent
    );
  } finally {
    contentWindow.windowUtils.dragSession?.endDragSession(true);
  }
}

/**
 * Drops a row at a point in a list that isn't covered by any item.
 *
 * @param {SidebarBookmarkRow} sourceRow
 * @param {SidebarBookmarkList} list - The innermost list under the point.
 * @param {number} clientX
 * @param {number} clientY
 * @param {SidebarBookmarkList} indicatorList
 *   The list expected to show the drop indicator.
 */
function dropBetweenItems(
  sourceRow,
  list,
  clientX,
  clientY,
  indicatorList = list
) {
  const hit = list.shadowRoot.elementFromPoint(clientX, clientY);
  ok(
    hit && !hit.closest("sidebar-bookmark-row, summary, sidebar-bookmark-list"),
    `The point is not over an item, but over ${hit?.localName}.`
  );

  const indicator = indicatorList.shadowRoot.querySelector(".drag-indicator");
  dropAtPoint(sourceRow, hit, clientX, clientY, () => {
    ok(
      indicator.classList.contains("visible"),
      "The drop indicator is shown between the items."
    );
    Assert.lessOrEqual(
      Math.abs(indicator.getBoundingClientRect().top - clientY),
      indicatorList.rowEls[0].getBoundingClientRect().height / 2 + 1,
      "The drop indicator is next to the pointer."
    );
    ok(
      !list.closest("details")?.hasAttribute("drag-over"),
      "The parent folder is not the drop target."
    );
  });
  ok(
    !indicator.classList.contains("visible"),
    "The drop indicator is hidden after the drop."
  );
}

async function openFolderWithBookmarks() {
  const folder = await addFolder("Gap Folder");
  const bookmarks = [];
  for (const name of ["a", "b", "c", "d"]) {
    bookmarks.push(
      await addBookmark({
        title: `Gap ${name}`,
        url: `https://example.com/gap-${name}`,
        parentGuid: folder.guid,
      })
    );
  }
  const { component } = await showBookmarksSidebar(window);
  const rows = [];
  for (const bookmark of bookmarks) {
    rows.push(await getBookmarkRow(component.bookmarkList, bookmark));
  }
  const details = await getBookmarkFolder(component.bookmarkList, folder);
  return { folder, bookmarks, rows, details };
}

async function waitForIndex(bookmark, folder, index) {
  await TestUtils.waitForCondition(async () => {
    const info = await PlacesUtils.bookmarks.fetch(bookmark.guid);
    return info.parentGuid === folder.guid && info.index === index;
  }, `Bookmark is moved to index ${index} in its folder.`);
}

add_task(async function test_bookmarks_drop_in_gap_between_rows() {
  const { folder, bookmarks, rows } = await openFolderWithBookmarks();
  const rectA = rows[0].getBoundingClientRect();
  const rectB = rows[1].getBoundingClientRect();
  Assert.greater(rectB.top, rectA.bottom, "There is a gap between the rows.");

  dropBetweenItems(
    rows[3],
    rows[0].getRootNode().host,
    rectA.left + rectA.width / 2,
    (rectA.bottom + rectB.top) / 2
  );
  await waitForIndex(bookmarks[3], folder, 1);

  await PlacesUtils.bookmarks.eraseEverything();
  SidebarTestUtils.closePanel(window);
});

add_task(async function test_bookmarks_drop_in_gap_below_folder_label() {
  const { folder, bookmarks, rows, details } = await openFolderWithBookmarks();
  const rectSummary = details.querySelector("summary").getBoundingClientRect();
  const rectA = rows[0].getBoundingClientRect();
  Assert.greater(
    rectA.top,
    rectSummary.bottom,
    "There is a gap between the folder label and its first child."
  );

  dropBetweenItems(
    rows[3],
    details.getRootNode().host,
    rectA.left + rectA.width / 2,
    (rectSummary.bottom + rectA.top) / 2,
    rows[0].getRootNode().host
  );
  await waitForIndex(bookmarks[3], folder, 0);

  await PlacesUtils.bookmarks.eraseEverything();
  SidebarTestUtils.closePanel(window);
});

add_task(async function test_bookmarks_drop_in_indent_beside_row() {
  const { folder, bookmarks, rows, details } = await openFolderWithBookmarks();
  const rectB = rows[1].getBoundingClientRect();
  const rectDetails = details.getBoundingClientRect();
  Assert.greater(rectB.left, rectDetails.left, "Nested rows are indented.");

  dropBetweenItems(
    rows[3],
    details.getRootNode().host,
    (rectDetails.left + rectB.left) / 2,
    rectB.top + rectB.height * 0.25,
    rows[0].getRootNode().host
  );
  await waitForIndex(bookmarks[3], folder, 1);

  await PlacesUtils.bookmarks.eraseEverything();
  SidebarTestUtils.closePanel(window);
});

add_task(async function test_bookmarks_drop_beside_root_folder() {
  const { menuGuid } = PlacesUtils.bookmarks;
  const positions = {
    "in the gap above the label": rect => rect.top - 1,
    "in the gap below the label": rect => rect.bottom + 1,
    "on the top edge of the label": rect => rect.top + rect.height * 0.1,
    "on the bottom edge of the label": rect => rect.bottom - rect.height * 0.1,
  };
  for (const [position, getClientY] of Object.entries(positions)) {
    info(`Drop a bookmark ${position}.`);
    await addBookmark({ title: "Already In Menu", parentGuid: menuGuid });
    const bookmark = await addBookmark({
      title: "Drag To Menu",
      url: "https://example.com/drag-to-menu",
    });
    const { component } = await showBookmarksSidebar(window);
    const list = component.bookmarkList;
    const row = await getBookmarkRow(list, bookmark);
    const menu = await SidebarTestUtils.bookmarks.findBookmarkItemByGuid(
      list,
      "folderEls",
      menuGuid
    );
    const rect = menu.querySelector("summary").getBoundingClientRect();
    const clientX = rect.left + rect.width / 2;
    const clientY = getClientY(rect);
    const hit = list.shadowRoot.elementFromPoint(clientX, clientY);
    Assert.equal(
      !!hit.closest("summary, .bookmark-folder-label"),
      clientY >= rect.top && clientY < rect.bottom,
      "The point is only over a label when it is meant to be."
    );

    dropAtPoint(row, hit, clientX, clientY, () => {
      ok(menu.hasAttribute("drag-over"), "The root folder is the drop target.");
      ok(
        !list.shadowRoot.querySelector(".drag-indicator.visible"),
        "No drop indicator is shown beside the root folder."
      );
    });
    await waitForIndex(bookmark, { guid: menuGuid }, 1);

    await PlacesUtils.bookmarks.eraseEverything();
    SidebarTestUtils.closePanel(window);
  }
});
