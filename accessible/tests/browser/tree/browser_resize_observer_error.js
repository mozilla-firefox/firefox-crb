/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Test that accessibility updates occur when a ResizeObserver resizes its own
 * target on every tick and an error event listener dirties layout. The
 * ResizeObserver loop error event is fired after the refresh driver flushes
 * layout on every tick, so layout is always dirty when accessibility processes
 * updates. If accessibility deferred updates until layout was clean, it would
 * never update.
 */
addAccessibleTask(
  `
<div id="target" style="width: 100px; height: 10px;"></div>
<div id="dirtied" style="width: 10px; height: 10px;"></div>
<script>
  var errorCount = 0;
  var observer;
  function startResizeObserverLoop() {
    const target = document.getElementById("target");
    const dirtied = document.getElementById("dirtied");
    let n = 0;
    window.addEventListener("error", e => {
      if (e.message.startsWith("ResizeObserver loop")) {
        ++errorCount;
        dirtied.style.width = 10 + (n % 50) + "px";
      }
    });
    observer = new ResizeObserver(() => {
      ++n;
      target.style.width = (n % 2 ? 200 : 100) + "px";
    });
    observer.observe(target);
  }
</script>
  `,
  async function testResizeObserverError(browser) {
    const getErrorCount = () =>
      SpecialPowers.spawn(
        browser,
        [],
        () => content.wrappedJSObject.errorCount
      );
    info("Starting ResizeObserver loop");
    await invokeContentTask(browser, [], () => {
      content.wrappedJSObject.startResizeObserverLoop();
    });
    info("Waiting for first ResizeObserver loop error event");
    await TestUtils.waitForCondition(
      async () => (await getErrorCount()) > 0,
      "ResizeObserver loop error fired"
    );

    const errorCount = await getErrorCount();
    info("Inserting button to trigger accessibility mutation");
    await contentSpawnMutation(
      browser,
      { expected: [[EVENT_SHOW, "inserted"]] },
      function () {
        const button = content.document.createElement("button");
        button.id = "inserted";
        content.document.body.append(button);
      }
    );
    Assert.greater(
      await getErrorCount(),
      errorCount,
      "ResizeObserver loop error fired during the mutation"
    );

    await invokeContentTask(browser, [], () => {
      content.wrappedJSObject.observer.disconnect();
    });
  },
  { topLevel: true, chrome: false }
);
