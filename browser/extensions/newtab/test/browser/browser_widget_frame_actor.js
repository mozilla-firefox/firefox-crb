/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/**
 * Opens an extension page whose iframe holds a second extension page, with
 * focus on the outer page's button, and calls fn with the iframe's browsing
 * context.
 *
 * @param {function(BrowsingContext): Promise<void>} fn
 */
async function withFrame(fn) {
  const extension = ExtensionTestUtils.loadExtension({
    files: {
      "page.html": `<!DOCTYPE html><button id="outer">Outer</button><iframe src="frame.html"></iframe>`,
      "frame.html": `<!DOCTYPE html><script src="frame.js"></script><button id="inner">Inner</button>`,
      "frame.js": `window.fakeFocus = () => dispatchEvent(new FocusEvent("focus"));`,
    },
  });
  await extension.startup();
  try {
    await BrowserTestUtils.withNewTab(
      `moz-extension://${extension.uuid}/page.html`,
      async browser => {
        await SpecialPowers.spawn(browser, [], () =>
          content.document.getElementById("outer").focus()
        );
        await fn(browser.browsingContext.children[0]);
      }
    );
  } finally {
    await extension.unload();
  }
}

function arm(frameBC) {
  const query = { settled: false };
  query.promise = frameBC.currentWindowGlobal
    .getActor("NewTabWidgetFrame")
    .sendQuery("Arm")
    .then(() => (query.settled = true));
  return query;
}

function clickInner(frameBC) {
  return BrowserTestUtils.synthesizeMouseAtCenter("#inner", {}, frameBC);
}

add_task(async function test_arm_waits_for_trusted_focus() {
  await withFrame(async frameBC => {
    const query = arm(frameBC);

    await SpecialPowers.spawn(frameBC, [], () =>
      content.wrappedJSObject.fakeFocus()
    );
    await SpecialPowers.spawn(frameBC, [], () => {});
    Assert.ok(!query.settled, "A synthetic focus event does not resolve Arm");

    await clickInner(frameBC);
    await query.promise;
    Assert.ok(query.settled, "A click into the frame resolves Arm");
  });
});

add_task(async function test_arm_resolves_when_frame_has_focus() {
  await withFrame(async frameBC => {
    await clickInner(frameBC);

    const query = arm(frameBC);
    await SpecialPowers.spawn(frameBC, [], () => {});
    Assert.ok(query.settled, "Arm resolves at once when the frame has focus");
  });
});

add_task(async function test_unarmed_frame_has_no_actor() {
  await withFrame(async frameBC => {
    await clickInner(frameBC);

    const hasActor = await SpecialPowers.spawn(frameBC, [], async () => {
      await ContentTaskUtils.waitForCondition(
        () => content.document.hasFocus(),
        "Waiting for the frame to have focus"
      );
      return !!content.windowGlobalChild.getExistingActor("NewTabWidgetFrame");
    });
    Assert.ok(!hasActor, "Focus alone does not create the actor");
  });
});
