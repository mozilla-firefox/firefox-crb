/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

Services.scriptloader.loadSubScript(
  "chrome://mochitests/content/browser/accessible/tests/browser/shared-head.js",
  this
);
loadScripts(
  { name: "common.js", dir: MOCHITESTS_DIR },
  { name: "events.js", dir: MOCHITESTS_DIR }
);

/**
 * Reported from an idle task right after DoInitialUpdate, so the next
 * document adds a sample.
 */
const INITIAL_UPDATE_METRICS = ["perfDoInitialUpdate"];

/**
 * Totalled per document and reported from an idle task after the document's
 * accessibility tree shuts down.
 */
const SHUTDOWN_METRICS = [
  "perfProcessQueuedCacheUpdate",
  "perfSendCache",
  "perfRecvCache",
];

const METRICS = [...INITIAL_UPDATE_METRICS, ...SHUTDOWN_METRICS];

/**
 * Navigating away shuts down this document's accessibility tree, which reports
 * its totals, and builds the next document's tree, which reports its initial
 * update.
 */
addAccessibleTask(`<p id="p">hello</p>`, async function (browser) {
  // Service init runs before this task starts, so it is not tested here.
  Services.fog.testResetFOG();

  // Other documents can report at any time, so compare sample counts.
  const counts = async () => {
    await Services.fog.testFlushAllChildren();
    return METRICS.map(m => Glean.a11y[m].testGetValue()?.count ?? 0);
  };
  const before = await counts();

  const loaded = waitForEvent(EVENT_DOCUMENT_LOAD_COMPLETE);
  BrowserTestUtils.startLoadingURIString(browser, "data:text/html,<p>next</p>");
  await loaded;

  // The submissions run from idle tasks, which may wait up to 5 seconds.
  await TestUtils.waitForCondition(
    async () => (await counts()).every((count, i) => count > before[i]),
    "Every metric gets a sample",
    500,
    40
  );
});
