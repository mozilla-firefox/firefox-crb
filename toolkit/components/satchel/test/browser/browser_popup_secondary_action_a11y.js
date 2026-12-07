/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { FormHistory } = ChromeUtils.importESModule(
  "resource://gre/modules/FormHistory.sys.mjs"
);

const PREF = "browser.autocomplete.removeRecords.enabled";
const URL = `data:text/html,<input type="text" name="field1">`;

const accService = Cc["@mozilla.org/accessibilityService;1"].getService(
  Ci.nsIAccessibilityService
);

function waitForFocusOn(getNode, description) {
  return new Promise(resolve => {
    const observer = {
      observe(subject) {
        const event = subject.QueryInterface(Ci.nsIAccessibleEvent);
        if (event.eventType != Ci.nsIAccessibleEvent.EVENT_FOCUS) {
          return;
        }
        let node = null;
        try {
          node = event.accessible.DOMNode;
        } catch {}
        info(
          `a11y focus: ${accService.getStringRole(event.accessible.role)} "${event.accessible.name}"`
        );
        if (node && node == getNode()) {
          Services.obs.removeObserver(observer, "accessible-event");
          info(`Got a11y focus on ${description}`);
          resolve(event.accessible);
        }
      },
    };
    Services.obs.addObserver(observer, "accessible-event");
  });
}

function dumpTree(acc, indent = "") {
  let line = `${indent}${accService.getStringRole(acc.role)} "${acc.name}"`;
  for (let child = acc.firstChild; child; child = child.nextSibling) {
    line += "\n" + dumpTree(child, indent + "  ");
  }
  return line;
}

add_task(async function test_secondary_action_reports_a11y_focus() {
  await SpecialPowers.pushPrefEnv({ set: [[PREF, true]] });
  await BrowserTestUtils.withNewTab({ gBrowser, url: URL }, async browser => {
    const {
      autoCompletePopup,
      autoCompletePopup: { richlistbox: itemsBox },
    } = browser;

    await FormHistory.update([
      { op: "remove" },
      { op: "add", fieldname: "field1", value: "value1" },
      { op: "add", fieldname: "field1", value: "value2" },
    ]);
    await SpecialPowers.spawn(browser, [], async () => {
      content.document.querySelector("input").focus();
    });
    await BrowserTestUtils.synthesizeKey("VK_DOWN", {}, browser);
    await TestUtils.waitForCondition(() => autoCompletePopup.popupOpen);

    const item = itemsBox.querySelectorAll(".autocomplete-row-item")[0];
    const rowItem = item.querySelector("autocomplete-row-item");

    let focused = waitForFocusOn(() => rowItem.primaryCell, "the first row");
    await BrowserTestUtils.synthesizeKey("VK_DOWN", {}, browser);
    let acc = await focused;
    Assert.equal(
      acc.role,
      Ci.nsIAccessibleRole.ROLE_GRID_CELL,
      "Selecting a row focuses its labels gridcell"
    );
    Assert.equal(acc.name, "value1", "The gridcell is named after the entry");

    focused = waitForFocusOn(
      () => rowItem.secondaryActionButton,
      "the secondary action button"
    );
    await BrowserTestUtils.synthesizeKey("VK_TAB", {}, browser);
    acc = await focused;
    Assert.equal(
      acc.role,
      Ci.nsIAccessibleRole.ROLE_PUSHBUTTON,
      "The focused accessible is a button"
    );
    Assert.equal(
      acc.name,
      rowItem.actions.secondary.label,
      "The button is named after the secondary action"
    );
    Assert.equal(
      acc.parent.parent.role,
      Ci.nsIAccessibleRole.ROLE_GRID_CELL,
      "The button is inside a gridcell"
    );
    info("Tree:\n" + dumpTree(accService.getAccessibleFor(itemsBox)));

    focused = waitForFocusOn(() => rowItem.primaryCell, "the first row again");
    await BrowserTestUtils.synthesizeKey("VK_TAB", { shiftKey: true }, browser);
    await focused;
    Assert.ok(autoCompletePopup.popupOpen, "The popup is still open");

    await SpecialPowers.spawn(browser, [], async () => {
      content.document.querySelector("input").blur();
    });
  });
  await SpecialPowers.popPrefEnv();
});
