/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/* import-globals-from ../head-common.js */
Services.scriptloader.loadSubScript(
  new URL("head-common.js", getRootDirectory(gTestPath)).href,
  this
);

/**
 * Opens firstrun.html in a new foreground tab of the test window.
 *
 * @returns {Promise<MozTabbrowserTab>}
 */
function openFirstrunPage() {
  return BrowserTestUtils.openNewForegroundTab(gBrowser, FIRSTRUN_URL);
}
