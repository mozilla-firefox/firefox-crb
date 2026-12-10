/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Tests that the submit button of the non-handoff search box on about:newtab
 * has the same corner radius as the input it sits in.
 */

"use strict";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.urlbar.newtab.featureGate", false],
      [
        "browser.newtabpage.activity-stream.improvesearch.handoffToAwesomebar",
        false,
      ],
    ],
  });
});

async function checkRadii(dir) {
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser);
  BrowserTestUtils.startLoadingURIString(tab.linkedBrowser, "about:newtab");
  await BrowserTestUtils.browserStopped(tab.linkedBrowser, "about:newtab");
  await SpecialPowers.spawn(tab.linkedBrowser, [dir], async direction => {
    content.document.documentElement.dir = direction;
    let handoffUI = await ContentTaskUtils.waitForCondition(
      () => content.document.querySelector("content-search-handoff-ui"),
      "Wait for content-search-handoff-ui to be created"
    );
    await handoffUI.updateComplete;
    let input = await ContentTaskUtils.waitForCondition(
      () => handoffUI.shadowRoot.querySelector("#newtab-search-text"),
      "Wait for the non-handoff input"
    );
    let button = handoffUI.shadowRoot.querySelector("#searchSubmit");

    let inputRect = input.getBoundingClientRect();
    let buttonRect = button.getBoundingClientRect();
    // Resolve border-radius as rendered, accounting for corner clamping.
    let usedRadius = (el, rect, corner) => {
      let cs = content.getComputedStyle(el);
      let r = c => parseFloat(cs.getPropertyValue(`border-${c}-radius`));
      let tl = r("top-left"),
        tr = r("top-right"),
        bl = r("bottom-left"),
        br = r("bottom-right");
      let f = Math.min(
        1,
        rect.width / (tl + tr || 1),
        rect.width / (bl + br || 1),
        rect.height / (tl + bl || 1),
        rect.height / (tr + br || 1)
      );
      return r(corner) * f;
    };

    let outer = direction == "rtl" ? "left" : "right";
    let inner = direction == "rtl" ? "right" : "left";
    Assert.equal(
      Math.round(direction == "rtl" ? buttonRect.left : buttonRect.right),
      Math.round(direction == "rtl" ? inputRect.left : inputRect.right),
      "Button sits at the inline end of the input"
    );
    for (let block of ["top", "bottom"]) {
      Assert.equal(
        usedRadius(button, buttonRect, `${block}-${outer}`).toFixed(1),
        usedRadius(input, inputRect, `${block}-${outer}`).toFixed(1),
        `Outer ${block} corner of the button matches the input (${direction})`
      );
      Assert.equal(
        usedRadius(button, buttonRect, `${block}-${inner}`),
        0,
        `Inner ${block} corner of the button is square (${direction})`
      );
    }
  });
  BrowserTestUtils.removeTab(tab);
}

add_task(async function test_ltr() {
  await checkRadii("ltr");
});

add_task(async function test_rtl() {
  await checkRadii("rtl");
});
