/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Builds the Suggestions Bar's menu items, including experimental controls
 * for trying suggestions and sharing the model's answer.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

/**
 * @import { ToolbarAction } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsCatalog.sys.mjs"
 */

const PREFS = {
  autoSuggest: "browser.smartwindow.actionsToolbar.autoSuggest",
  continueChat: "browser.smartwindow.actionsToolbar.continueChat",
  disabledActions: "browser.smartwindow.actionsToolbar.disabledActions",
  // TODO: Bug 2104010 - off by default before the toolbar is offered to users
  experimental: "browser.smartwindow.actionsToolbar.experimental",
  localActions: "browser.smartwindow.actionsToolbar.localActions",
  moveChatsToSidebar: "browser.smartwindow.actionsToolbar.moveChatsToSidebar",
  openSearchInTab: "browser.smartwindow.actionsToolbar.openSearchInTab",
  skipPlaceholders: "browser.smartwindow.actionsToolbar.skipPlaceholders",
  visible: "browser.smartwindow.actionsToolbar.visible",
};

const prefValues = XPCOMUtils.declareLazy(
  Object.fromEntries(
    Object.entries(PREFS).map(([name, pref]) => [name, { pref }])
  )
);

const lazy = XPCOMUtils.declareLazy({
  ClipboardHelper: {
    service: "@mozilla.org/widget/clipboardhelper;1",
    iid: Ci.nsIClipboardHelper,
  },
  loadSuggestionsPrompt:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs",
  parsePrefList:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs",
  SmartActionsGlean:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsGlean.sys.mjs",
  SmartActionsToolbar:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsToolbar.sys.mjs",
  console: () =>
    console.createInstance({
      logModule: "SmartActionsMenu",
      maxLogLevelPref: "browser.smartwindow.actionsToolbar.logLevel",
    }),
});

const VISIBILITY_MARKUP = `
  <menu data-l10n-id="smart-actions-visibility">
    <menupopup>
      <menuitem type="radio" data-visible="true" data-l10n-id="smart-actions-always-show"/>
      <menuitem type="radio" data-visible="false" data-l10n-id="smart-actions-never-show"/>
    </menupopup>
  </menu>`;

const OPTIONS_MARKUP = `
  <menuitem data-command="suggestAgain" data-l10n-id="smart-actions-refresh"/>
  <menuseparator/>
  ${VISIBILITY_MARKUP}
  <menu data-l10n-id="smart-actions-customize">
    <menupopup>
      <menuitem type="checkbox" data-action="back_to_results"
                data-l10n-id="smart-actions-customize-back"/>
      <menuitem type="checkbox" data-action="chat"
                data-l10n-id="smart-actions-customize-chat"/>
      <menuitem type="checkbox" data-action="smart_page"
                data-l10n-id="smart-actions-customize-smart-page"/>
      <menuitem type="checkbox" data-action="group"
                data-l10n-id="smart-actions-customize-group"/>
      <menuitem type="checkbox" data-action="jump"
                data-l10n-id="smart-actions-customize-jump"/>
      <menuitem type="checkbox" data-action="resume"
                data-l10n-id="smart-actions-customize-resume"/>
      <menuitem type="checkbox" data-action="search"
                data-l10n-id="smart-actions-customize-search"/>
      <menuitem type="checkbox" data-action="watch"
                data-l10n-id="smart-actions-customize-watch"/>
    </menupopup>
  </menu>
  <menuitem type="checkbox" data-pref="experimental"
            data-l10n-id="smart-actions-experimental"/>`;

/**
 * Items with data-for show only for a button whose action has that source, or
 * any source for "action". Customize Suggestions controls action types.
 * The prompt submenu controls which inputs the model gets.
 */
const EXPERIMENTAL_MARKUP = `
  <menuitem data-for="local" disabled="true" role="note"
            data-l10n-id="smart-actions-menu-from-local"/>
  <menuitem data-for="model" disabled="true" role="note"
            data-l10n-id="smart-actions-menu-from-model"/>
  <menuitem data-for="action" data-command="copyAction"
            data-l10n-id="smart-actions-menu-copy-action"/>
  <menuseparator data-for="action"/>
  <menuitem type="checkbox" data-pref="autoSuggest"
            data-l10n-id="smart-actions-menu-auto-suggest"/>
  <menuitem type="checkbox" data-pref="localActions"
            data-l10n-id="smart-actions-menu-local-actions"/>
  <menuitem type="checkbox" data-pref="openSearchInTab"
            data-l10n-id="smart-actions-menu-search-in-tab"/>
  <menuitem type="checkbox" data-pref="continueChat"
            data-l10n-id="smart-actions-menu-continue-chat"/>
  <menuitem type="checkbox" data-pref="moveChatsToSidebar"
            data-l10n-id="smart-actions-menu-chats-to-sidebar"/>
  <menu data-l10n-id="smart-actions-menu-prompt" hidden="true">
    <menupopup data-prompts=""/>
  </menu>
  <menuseparator/>
  <menuitem data-command="copyDetails"
            data-l10n-id="smart-actions-menu-copy-details"/>`;

/**
 * @param {object} value
 */
function copyJSON(value) {
  lazy.ClipboardHelper.copyString(JSON.stringify(value, null, 2));
}

const COMMANDS = {
  suggestAgain: win => lazy.SmartActionsToolbar.suggestAgain(win),
  copyAction: (_win, { action, label }) =>
    copyJSON({
      source: action.source,
      ...(action.suggestion ?? { type: action.type, label }),
    }),
  copyDetails: win => copyJSON(lazy.SmartActionsToolbar.debugDetails(win)),
};

/**
 * Adds a checkbox for each optional input in the prompt.
 *
 * @param {XULPopupElement} popup - The prompt submenu.
 */
async function fillPromptMenu(popup) {
  const { prompt } = await lazy.loadSuggestionsPrompt();
  const skipped = lazy.parsePrefList(prefValues.skipPlaceholders);
  const keys = [
    ...new Set(Array.from(prompt.matchAll(/\{#(\w+)\}/g), ([, key]) => key)),
  ]
    .filter(key => !key.startsWith("can_"))
    .sort();
  for (const key of keys) {
    const item = popup.ownerDocument.createXULElement("menuitem");
    item.setAttribute("type", "checkbox");
    // The placeholder's name, as the prompt has it, so not translated.
    item.setAttribute("label", `{${key}}`);
    item.dataset.placeholder = key;
    item.toggleAttribute("checked", !skipped.has(key));
    popup.append(item);
  }
  popup.parentNode.hidden = !keys.length;
}

/**
 * @param {ChromeWindow} win
 * @param {XULElement} item - The chosen item.
 * @param {?{ action: ToolbarAction, label: string }} shown - What the button
 *   the menu opened on showed then.
 */
function onCommand(win, item, shown) {
  const { action, command, pref, placeholder } = item.dataset;
  if (pref) {
    Services.prefs.setBoolPref(PREFS[pref], item.hasAttribute("checked"));
  } else if (action || placeholder) {
    const name = action ? "disabledActions" : "skipPlaceholders";
    const skipped = lazy.parsePrefList(prefValues[name]);
    const key = action ?? placeholder;
    if (item.hasAttribute("checked")) {
      skipped.delete(key);
    } else {
      skipped.add(key);
    }
    Services.prefs.setStringPref(PREFS[name], [...skipped].join(","));
  } else if (command) {
    COMMANDS[command](win, shown);
  }
}

/**
 * @param {DocumentFragment} items - Includes the Page Suggestions submenu.
 * @param {string} source - Where the visibility choice was made.
 */
function setupVisibility(items, source) {
  for (const item of items.querySelectorAll("[data-visible]")) {
    const visible = item.dataset.visible == "true";
    item.toggleAttribute("checked", prefValues.visible == visible);
    item.addEventListener("command", () =>
      lazy.SmartActionsGlean.setVisible(visible, source)
    );
  }
}

export const SmartActionsMenu = {
  /**
   * @param {ChromeWindow} win
   * @returns {XULElement} The visibility submenu for the toolbar context menu.
   */
  createVisibilityMenu(win) {
    const items = win.MozXULElement.parseXULToFragment(VISIBILITY_MARKUP);
    setupVisibility(items, "toolbar_menu");
    return items.firstElementChild;
  },

  /**
   * Builds the bar's options and any experimental items.
   *
   * @param {XULPopupElement} popup - The bar's menu, opened on the bar.
   * @returns {DocumentFragment} The menu items.
   */
  createOptionsItems(popup) {
    const win = popup.documentGlobal;
    const items = win.MozXULElement.parseXULToFragment(OPTIONS_MARKUP);
    setupVisibility(items, "options_menu");
    if (prefValues.experimental) {
      items.append(
        popup.ownerDocument.createXULElement("menuseparator"),
        win.MozXULElement.parseXULToFragment(EXPERIMENTAL_MARKUP)
      );
    }
    const button = popup.triggerNode?.closest("moz-button");
    // Read now, since the button's action can change while the menu is open.
    const shown = button && {
      action: button.smartAction,
      label: button.label ?? button.smartAction.label,
    };
    const source = shown?.action.source;
    for (const item of items.querySelectorAll("[data-for]")) {
      const { for: shownFor } = item.dataset;
      item.hidden = !source || (shownFor != "action" && shownFor != source);
    }
    for (const item of items.querySelectorAll("[data-pref]")) {
      item.toggleAttribute("checked", prefValues[item.dataset.pref]);
    }
    const disabled = lazy.parsePrefList(prefValues.disabledActions);
    for (const item of items.querySelectorAll("[data-action]")) {
      item.toggleAttribute("checked", !disabled.has(item.dataset.action));
    }
    const prompts = items.querySelector("[data-prompts]");
    if (prompts) {
      fillPromptMenu(prompts).catch(error =>
        lazy.console.error("Failed to load the prompt menu:", error)
      );
    }
    for (const item of items.children) {
      item.addEventListener("command", event =>
        onCommand(win, event.target, shown)
      );
    }
    return items;
  },
};
