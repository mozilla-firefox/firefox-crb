/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

requestLongerTimeout(3);

function checkForPrompt(prefVal) {
  return async function () {
    await SpecialPowers.pushPrefEnv({
      set: [["browser.privatebrowsing.autostart", !prefVal]],
    });

    await openPreferencesViaOpenPreferencesAPI("panePrivacy", {
      leaveOpen: true,
    });
    let doc = gBrowser.contentDocument;

    // Stub out the prompt method as an easy way to check it was shown. We throw away
    // the tab straight after so don't need to bother restoring it.
    let promptFired = false;
    doc.defaultView.confirmRestartPrompt = () => {
      promptFired = true;
      return doc.defaultView.CONFIRM_RESTART_PROMPT_RESTART_NOW;
    };

    let checkbox = doc.querySelector(
      "setting-group[groupid='history'] #privateBrowsingAutoStart"
    );
    ok(checkbox, "the privateBrowsingAutoStart checkbox should exist");
    is_element_visible(
      checkbox,
      "the privateBrowsingAutoStart checkbox should be visible"
    );
    is(checkbox.checked, !prefVal, "checkbox reflects the initial pref");

    checkbox.scrollIntoView();
    EventUtils.synthesizeMouseAtCenter(
      checkbox.inputEl,
      {},
      checkbox.documentGlobal
    );

    await TestUtils.waitForCondition(() => promptFired);
    ok(
      promptFired,
      `Expect a prompt when turning permanent private browsing ${
        prefVal ? "on" : "off"
      }!`
    );
    BrowserTestUtils.removeTab(gBrowser.selectedTab);
    await SpecialPowers.popPrefEnv();
  };
}

/**
 * Check we show the prompt if the permanent private browsing pref is false
 * and we check "Never remember history".
 */
add_task(checkForPrompt(true));

/**
 * Check it works in the other direction:
 */
add_task(checkForPrompt(false));
