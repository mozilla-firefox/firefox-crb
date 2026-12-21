/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/* import-globals-from ../../mochitest/role.js */
loadScripts({ name: "role.js", dir: MOCHITESTS_DIR });

/**
 * Test that each top level window has its own index in the application.
 */
add_task(async function testTopLevelWindowIndexInParent() {
  const win = await BrowserTestUtils.openNewBrowserWindow();
  registerCleanupFunction(() => BrowserTestUtils.closeWindow(win));
  const root = getAccessible(win.document);
  is(root.role, ROLE_CHROME_WINDOW, "Got the second window's root accessible");
  const index = root.indexInParent;
  isnot(index, 0, "Second window isn't at index 0 in Gecko");

  const result = await runPython(`
    win = getApp()[${index}]
    return {"index": win.getIndexInParent(), "name": win.name}
  `);
  is(result.name, root.name, "Got the second window via AT-SPI");
  is(result.index, index, "Second window has correct IndexInParent");
});
