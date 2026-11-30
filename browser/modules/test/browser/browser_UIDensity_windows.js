/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_each_window_applies_its_own_density() {
  let win1 = await BrowserTestUtils.openNewBrowserWindow();
  let win2 = await BrowserTestUtils.openNewBrowserWindow();

  let root1 = win1.document.documentElement;
  let root2 = win2.document.documentElement;
  let initial2 = root2.getAttribute("uidensity");

  win1.gUIDensity.update(win1.gUIDensity.MODE_TOUCH);
  Assert.equal(root1.getAttribute("uidensity"), "touch", "win1 is touch");
  Assert.equal(
    root2.getAttribute("uidensity"),
    initial2,
    "win2's density is unchanged"
  );
  win1.gUIDensity.update();

  await SpecialPowers.pushPrefEnv({ set: [["browser.uidensity", 1]] });
  Assert.equal(
    root1.getAttribute("uidensity"),
    "compact",
    "The pref change reached win1"
  );
  Assert.equal(
    root2.getAttribute("uidensity"),
    "compact",
    "The pref change reached win2"
  );
  await SpecialPowers.popPrefEnv();

  await BrowserTestUtils.closeWindow(win1);

  await SpecialPowers.pushPrefEnv({ set: [["browser.uidensity", 2]] });
  Assert.equal(
    root2.getAttribute("uidensity"),
    "touch",
    "The remaining window still follows the pref"
  );
  await SpecialPowers.popPrefEnv();
  Assert.equal(
    root2.getAttribute("uidensity"),
    initial2,
    "win2 is back to its initial density"
  );

  await BrowserTestUtils.closeWindow(win2);
});
