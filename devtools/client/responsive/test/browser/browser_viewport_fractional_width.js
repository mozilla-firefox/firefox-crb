/* Any copyright is dedicated to the Public Domain.
http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Test for Bug 2098877: with a fractional OS scaling factor, an integer RDM
// width should not result in a fractional layout viewport width.

const TEST_URL =
  "data:text/html;charset=utf-8,<meta charset=utf8><meta name=viewport content=width=device-width>";
const WIDTH = 641;
const HEIGHT = 500;

addRDMTask(TEST_URL, async function ({ ui, manager }) {
  await pushPref("layout.css.devPixelsPerPx", "1.25");
  await setViewportSizeAndAwaitReflow(ui, manager, WIDTH, HEIGHT);

  const info_ = await SpecialPowers.spawn(
    ui.getViewportBrowser(),
    [WIDTH],
    async function (width) {
      return {
        innerWidth: content.innerWidth,
        clientWidth: content.document.documentElement.clientWidth,
        visualViewportWidth: content.visualViewport.width,
        matchesMinWidth: content.matchMedia(`(min-width: ${width}px)`).matches,
      };
    }
  );

  is(info_.innerWidth, WIDTH, "innerWidth matches the RDM width");
  is(info_.clientWidth, WIDTH, "clientWidth matches the RDM width");
  is(
    info_.visualViewportWidth,
    WIDTH,
    "visualViewport.width is the exact integer RDM width"
  );
  ok(
    info_.matchesMinWidth,
    `(min-width: ${WIDTH}px) matches when the RDM width is ${WIDTH}px`
  );
});
