/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/* import-globals-from ../head.js */
Services.scriptloader.loadSubScript(
  new URL("../head.js", getRootDirectory(gTestPath)).href,
  this
);

/**
 * Opens a test page from this directory in a new tab and waits for the
 * component it hosts to be defined.
 *
 * @param {string} page - The page's file name.
 * @param {string} elementName - The component's custom element name.
 * @returns {Promise<MozTabbrowserTab>}
 */
async function openComponentTestPage(page, elementName) {
  const tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    new URL(page, getRootDirectory(gTestPath)).href
  );
  await SpecialPowers.spawn(tab.linkedBrowser, [elementName], async name => {
    await content.customElements.whenDefined(name);
  });
  return tab;
}
