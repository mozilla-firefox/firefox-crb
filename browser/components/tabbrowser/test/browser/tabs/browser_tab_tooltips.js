// Offset within the tab for the mouse event
const MOUSE_OFFSET = 7;

// Normal tooltips are positioned vertically at least this amount
const MIN_VERTICAL_TOOLTIP_OFFSET = 18;

function openTooltip(node) {
  let tooltipShownPromise = BrowserTestUtils.waitForEvent(
    document,
    "popupshown",
    false,
    event => event.originalTarget.nodeName == "tooltip"
  );
  window.windowUtils.disableNonTestMouseEvents(true);
  EventUtils.synthesizeMouse(node, 2, 2, { type: "mouseover" });
  EventUtils.synthesizeMouse(node, 4, 4, { type: "mousemove" });
  EventUtils.synthesizeMouse(node, MOUSE_OFFSET, MOUSE_OFFSET, {
    type: "mousemove",
  });
  window.windowUtils.disableNonTestMouseEvents(false);
  return tooltipShownPromise;
}

function closeTooltip() {
  let tooltipHiddenPromise = BrowserTestUtils.waitForEvent(
    document,
    "popuphidden",
    false,
    event => event.originalTarget.nodeName == "tooltip"
  );
  EventUtils.synthesizeMouse(document.documentElement, 2, 2, {
    type: "mousemove",
  });
  return tooltipHiddenPromise;
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["test.wait300msAfterTabSwitch", true],
      ["browser.tabs.hoverPreview.enabled", false],
    ],
  });
});

// This test verifies that the tab tooltip appears at the correct location, aligned
// with the bottom of the tab, and that the tooltip appears near the close button.
add_task(async function () {
  const tabUrl =
    "data:text/html,<html><head><title>A Tab</title></head><body>Hello</body></html>";
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, tabUrl);

  let event = await openTooltip(tab);
  let tooltip = event.originalTarget;

  let tabRect = tab.getBoundingClientRect();
  let tooltipRect = tooltip.getBoundingClientRect();

  isfuzzy(
    tooltipRect.left,
    tabRect.left + MOUSE_OFFSET,
    1,
    "tooltip left position for tab"
  );
  Assert.greaterOrEqual(
    tooltipRect.top,
    tabRect.top + MIN_VERTICAL_TOOLTIP_OFFSET + MOUSE_OFFSET,
    "tooltip top position for tab"
  );
  is(
    tooltip.getAttribute("position"),
    null,
    "tooltip position attribute for tab"
  );

  await closeTooltip();

  event = await openTooltip(tab.closeButton);
  tooltip = event.originalTarget;

  let closeButtonRect = tab.closeButton.getBoundingClientRect();
  tooltipRect = tooltip.getBoundingClientRect();

  isfuzzy(
    tooltipRect.left,
    closeButtonRect.left + MOUSE_OFFSET,
    1,
    "tooltip left position for close button"
  );
  Assert.greater(
    tooltipRect.top,
    closeButtonRect.top + MIN_VERTICAL_TOOLTIP_OFFSET + MOUSE_OFFSET,
    "tooltip top position for close button"
  );
  ok(
    !tooltip.hasAttribute("position"),
    "tooltip position attribute for close button"
  );

  await closeTooltip();

  BrowserTestUtils.removeTab(tab);
});

// This test verifies that the close button's tooltip names the close action,
// with the number of tabs it closes when multiselected, while hover previews
// replace the tooltip elsewhere on the tab.
add_task(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.tabs.hoverPreview.enabled", true]],
  });
  const tabUrl =
    "data:text/html,<html><head><title>A Tab</title></head><body>Hello</body></html>";
  let tab1 = await BrowserTestUtils.openNewForegroundTab(gBrowser, tabUrl);
  let tab2 = await BrowserTestUtils.openNewForegroundTab(gBrowser, tabUrl);

  async function expectedLabel(tabCount) {
    let [message] = await document.l10n.formatMessages([
      { id: "tabbrowser-close-tabs-button", args: { tabCount } },
    ]);
    return message.attributes.find(attr => attr.name == "tooltiptext").value;
  }

  let event = await openTooltip(tab2.closeButton);
  is(
    event.originalTarget.label,
    await expectedLabel(1),
    "close button tooltip names closing one tab"
  );
  await closeTooltip();

  gBrowser.addToMultiSelectedTabs(tab1);
  let multiselectLabel = await expectedLabel(2);
  await TestUtils.waitForCondition(
    () => tab2.closeButton.getAttribute("tooltiptext") == multiselectLabel,
    "close button text updates for the multiselection"
  );

  event = await openTooltip(tab2.closeButton);
  is(
    event.originalTarget.label,
    multiselectLabel,
    "close button tooltip names closing both multiselected tabs"
  );
  await closeTooltip();

  gBrowser.clearMultiSelectedTabs();
  BrowserTestUtils.removeTab(tab2);
  BrowserTestUtils.removeTab(tab1);
  await SpecialPowers.popPrefEnv();
});

// This test verifies that a mouse wheel closes the tooltip.
add_task(async function () {
  const tabUrl =
    "data:text/html,<html><head><title>A Tab</title></head><body>Hello</body></html>";
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, tabUrl);

  let event = await openTooltip(tab);
  let tooltip = event.originalTarget;

  EventUtils.synthesizeWheel(tab, 4, 4, {
    deltaMode: WheelEvent.DOM_DELTA_LINE,
    deltaY: 1.0,
  });

  is(tooltip.state, "closed", "wheel event closed the tooltip");

  BrowserTestUtils.removeTab(tab);
});

// This test verifies that the tooltip in the tab manager panel matches the
// tooltip in the tab strip.
add_task(async function () {
  // Open a new tab
  const tabUrl = "https://example.com";
  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, tabUrl);

  // Make the popup of allTabs showing up
  gTabsPanel.init();
  let allTabsView = document.getElementById("allTabsMenu-allTabsView");
  let allTabsPopupShownPromise = BrowserTestUtils.waitForEvent(
    allTabsView,
    "ViewShown"
  );
  gTabsPanel.showAllTabsPanel();
  await allTabsPopupShownPromise;

  // Get tooltips and compare them
  let tabInPanel = Array.from(
    gTabsPanel.allTabsViewTabs.querySelectorAll(".all-tabs-button")
  ).at(-1).label;
  let tabInTabStrip = tab.getAttribute("label");

  is(
    tabInPanel,
    tabInTabStrip,
    "Tooltip in tab manager panel matches tooltip in tab strip"
  );

  // Close everything
  let allTabsPopupHiddenPromise = BrowserTestUtils.waitForEvent(
    allTabsView.panelMultiView,
    "PanelMultiViewHidden"
  );
  gTabsPanel.hideAllTabsPanel();
  await allTabsPopupHiddenPromise;

  BrowserTestUtils.removeTab(tab);
});
