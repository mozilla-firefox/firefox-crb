/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/* exported LIST_VIEW_ID, pushCustomWidgetsPrefs, createWidgets, removeWidgets,
            getCustomWidgetsCategory, getList, getRow, detailViewId,
            openDetails, registerWidget, unregisterWidget */
/* global AboutAddonsTestUtils, loadInitialView */

ChromeUtils.defineESModuleGetters(this, {
  WidgetManager: "moz-src:///toolkit/components/widgets/WidgetManager.sys.mjs",
});

const LIST_VIEW_ID = "addons://list/generatedwidget";
const PROVIDER_PREF = "extensions.widgets.generated.enabled";
const LABS_PREF = "browser.widgets.generated.enabled";
const CONTROL_PREF = "browser.ai.control.generatedWidgets";
const DEFAULT_CONTROL_PREF = "browser.ai.control.default";
const NEWTAB_WIDGETS_PREF =
  "browser.newtabpage.activity-stream.widgets.generated.enabled";
const SIDEBAR_TOOL_PREF = "sidebar.newTool.migration.widgets";

registerCleanupFunction(() => {
  Services.prefs.clearUserPref("extensions.ui.generatedwidget.hidden");
  Services.prefs.clearUserPref("extensions.ui.lastCategory");
});

/**
 * Sets the prefs that gate the Custom widgets category.
 *
 * @param {object} [options]
 * @param {boolean} [options.provider] The generated widgets provider pref.
 * @param {boolean} [options.labs] The Firefox Labs pref.
 * @param {string} [options.control] The custom widgets AI control.
 * @param {string} [options.defaultControl] The default AI control.
 * @returns {Promise<void>}
 * @throws {Error} If labs is true and provider is false.
 */
async function pushCustomWidgetsPrefs({
  provider = true,
  labs = true,
  control = "default",
  defaultControl = "available",
} = {}) {
  if (labs && !provider) {
    // Enabling Labs also enables the provider through flipPrefs().
    throw new Error("The provider pref can't be off while Labs is on");
  }
  const prefs = [
    [PROVIDER_PREF, provider],
    [LABS_PREF, labs],
    ["sidebar.revamp", true],
    [CONTROL_PREF, control],
    [DEFAULT_CONTROL_PREF, defaultControl],
    // Restore the New Tab pref that flipPrefs() enables.
    [NEWTAB_WIDGETS_PREF, labs],
    // Use the extension list as the default view for fallback tests.
    ["extensions.getAddons.showPane", false],
  ];
  // Turning Labs on marks the sidebar tool as shown (SidebarManager's
  // updateDefaultTools). Pushed first so that it is restored last, after Labs.
  await SpecialPowers.pushPrefEnv({
    set: [
      [SIDEBAR_TOOL_PREF, Services.prefs.getStringPref(SIDEBAR_TOOL_PREF, "")],
    ],
  });
  await SpecialPowers.pushPrefEnv({ set: prefs });
  for (const [name, value] of prefs) {
    const actual =
      typeof value === "boolean"
        ? Services.prefs.getBoolPref(name)
        : Services.prefs.getStringPref(name);
    is(actual, value, `${name} is ${value}`);
  }
}

/**
 * Adds custom widgets to a MockProvider.
 *
 * @param {MockProvider} provider
 * @param {Array<{name: string, id?: string, description?: string,
 *   installDate?: Date, updateDate?: Date}>} specs
 * @returns {MockAddon[]} The widgets, in the order of specs.
 */
function createWidgets(provider, specs) {
  const now = new Date();
  const addons = provider.createAddons(
    specs.map(spec => ({
      id:
        spec.id ??
        `${Services.uuid.generateUUID().toString().slice(1, -1)}@generated-widget.mozilla.org`,
      name: spec.name,
      description: spec.description ?? `${spec.name} description`,
      type: "generatedwidget",
      permissions: AddonManager.PERM_CAN_UNINSTALL,
      installDate: spec.installDate ?? now,
      updateDate: spec.updateDate ?? now,
    }))
  );
  registerCleanupFunction(() => removeWidgets(provider, addons));
  return addons;
}

/**
 * Removes the supplied widgets that are still registered with the provider.
 *
 * @param {MockProvider} provider
 * @param {MockAddon[]} addons
 * @returns {void}
 */
function removeWidgets(provider, addons) {
  for (const addon of addons) {
    if (provider.addons.includes(addon)) {
      provider.removeAddon(addon);
    }
  }
}

/**
 * @param {Window} win The about:addons window.
 * @returns {Element|null} The Custom widgets category button, null when it
 *   isn't rendered.
 */
function getCustomWidgetsCategory(win) {
  return AboutAddonsTestUtils.getCategoryButton(win, "generatedwidget");
}

/**
 * @param {Window} win The about:addons window.
 * @returns {Element|null} The Custom widgets list view.
 */
function getList(win) {
  return win.document.querySelector("custom-widgets-list");
}

/**
 * @param {Element} list The Custom widgets list view.
 * @param {MockAddon} addon
 * @returns {Element|null} The row of the widget.
 */
function getRow(list, addon) {
  return list.querySelector(`[data-addon-id="${addon.id}"]`);
}

/**
 * @param {MockAddon} addon
 * @returns {string} The view ID of the detail page of the widget.
 */
function detailViewId(addon) {
  return `addons://detail/${addon.id}`;
}

/**
 * Opens about:addons on the detail page of a widget.
 *
 * @param {MockAddon} addon
 * @returns {Promise<{win: Window, details: Element}>} The about:addons window
 *   and the detail page, once it has rendered.
 */
async function openDetails(addon) {
  const win = await loadInitialView(detailViewId(addon));
  const details = win.document.querySelector("custom-widget-details");
  ok(details, `The detail page of ${addon.name} is shown`);
  await details.updateComplete;
  return { win, details };
}

/**
 * Registers a widget in WidgetManager under the add-on's id and unregisters it
 * after the test.
 *
 * @param {{id: string, name: string}} addon
 * @param {boolean} enabled Whether the widget is on the homepage.
 * @returns {object} The registered widget.
 */
function registerWidget(addon, enabled) {
  const widget = WidgetManager.register({
    id: addon.id,
    src: "https://example.com/",
    name: addon.name,
    sizes: ["small"],
  });
  widget.enabled = enabled;
  registerCleanupFunction(() => unregisterWidget(addon));
  return widget;
}

/**
 * @param {{id: string}} addon
 * @returns {void}
 */
function unregisterWidget(addon) {
  WidgetManager.unregister(addon.id);
  WidgetManager.cleanupPrefs(addon.id);
}
