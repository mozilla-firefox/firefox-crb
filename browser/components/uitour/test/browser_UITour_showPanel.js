/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

var gTestTab;
var gContentAPI;

const PANEL_ID = "PanelUI-bookmarks";

add_task(setup_UITourTest);

async function showPanelAndClose(options) {
  let panelView = PanelMultiView.getViewNode(document, PANEL_ID);
  let shown = BrowserTestUtils.waitForEvent(panelView, "ViewShown");
  await gContentAPI.showPanel(PANEL_ID, options);
  await shown;
  let state = panelView.closest("panel").state;
  let hidden = BrowserTestUtils.waitForEvent(document, "popuphidden");
  EventUtils.synthesizeKey("KEY_Escape");
  await hidden;
  return state;
}

add_UITour_task(async function test_showPanel_anchorId() {
  let state = await showPanelAndClose({
    anchorId: "unified-extensions-button",
  });
  is(state, "open", "Panel opened anchored to the given node");
});

add_UITour_task(async function test_showPanel_widgetId() {
  let state = await showPanelAndClose({
    widgetId: "unified-extensions-button",
  });
  is(state, "open", "Panel opened anchored to the given widget");
});

add_UITour_task(async function test_showPanel_fallbackToAppMenu() {
  let state = await showPanelAndClose({
    widgetId: "nonexistent-widget",
    fallbackToAppMenu: true,
  });
  is(state, "open", "Panel opened anchored to the app menu button");
});

add_UITour_task(async function test_showPanel_noAnchor() {
  await gContentAPI.showPanel(PANEL_ID, { widgetId: "nonexistent-widget" });
  await getConfigurationPromise("appinfo");
  ok(
    !document.getElementById("customizationui-widget-panel"),
    "Panel was not opened without an anchor"
  );
  is(PanelUI.panel.state, "closed", "App menu was not opened");
});

add_UITour_task(async function test_getConfiguration_panels() {
  registerCleanupFunction(() => CustomizableUI.reset());

  CustomizableUI.addWidgetToArea(
    "history-panelmenu",
    CustomizableUI.AREA_NAVBAR
  );
  let panels = await getConfigurationPromise("panels");
  ok(Array.isArray(panels), "panels configuration is an array");
  Assert.deepEqual(
    panels.find(panel => panel.widgetId == "history-panelmenu"),
    {
      name: "History",
      panelId: "PanelUI-history",
      widgetId: "history-panelmenu",
    },
    "History panel is listed when its widget is in the toolbar"
  );

  CustomizableUI.removeWidgetFromArea("history-panelmenu");
  panels = await getConfigurationPromise("panels");
  ok(
    !panels.some(panel => panel.widgetId == "history-panelmenu"),
    "History panel is not listed when its widget is in the palette"
  );
});
