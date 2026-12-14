/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

/**
 * Experimental items the smart actions toolbar adds to the toolbar menu, for
 * trying out what it suggests on real pages and sharing what the model
 * answered.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

/**
 * @import { ToolbarAction } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsCatalog.sys.mjs"
 */

const PREFS = {
  autoSuggest: "browser.smartwindow.actionsToolbar.autoSuggest",
  experimental: "browser.smartwindow.actionsToolbar.experimental",
  localActions: "browser.smartwindow.actionsToolbar.localActions",
  skipPlaceholders: "browser.smartwindow.actionsToolbar.skipPlaceholders",
};

const lazy = XPCOMUtils.declareLazy({
  ClipboardHelper: {
    service: "@mozilla.org/widget/clipboardhelper;1",
    iid: Ci.nsIClipboardHelper,
  },
  loadSuggestionsPrompt:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs",
  parseSkippedPlaceholders:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs",
  SmartActionsToolbar:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsToolbar.sys.mjs",
  autoSuggest: { pref: PREFS.autoSuggest },
  // TODO: Bug 2104010 - off by default before the toolbar is offered to users
  experimental: { pref: PREFS.experimental },
  localActions: { pref: PREFS.localActions },
  skipPlaceholders: { pref: PREFS.skipPlaceholders },
  console: () =>
    console.createInstance({
      logModule: "SmartActionsMenu",
      maxLogLevelPref: "browser.smartwindow.actionsToolbar.logLevel",
    }),
});

/**
 * Items with data-for show only for a button whose action has that source, or
 * any source for "action". The prompt submenu offers a checkbox for each
 * optional section of the prompt.
 */
const MARKUP = `
  <menuitem data-for="local" disabled="true" role="note"
            data-l10n-id="suggestions-bar-menu-from-local"/>
  <menuitem data-for="model" disabled="true" role="note"
            data-l10n-id="suggestions-bar-menu-from-model"/>
  <menuitem data-for="action" data-command="copyAction"
            data-l10n-id="suggestions-bar-menu-copy-action"/>
  <menuseparator data-for="action"/>
  <menuitem type="checkbox" data-pref="autoSuggest"
            data-l10n-id="suggestions-bar-menu-auto-suggest"/>
  <menuitem type="checkbox" data-pref="localActions"
            data-l10n-id="suggestions-bar-menu-local-actions"/>
  <menu data-l10n-id="suggestions-bar-menu-prompt" hidden="true">
    <menupopup data-prompts=""/>
  </menu>
  <menuitem data-command="suggestAgain"
            data-l10n-id="suggestions-bar-menu-suggest-again"/>
  <menuseparator/>
  <menuitem data-command="copyDetails"
            data-l10n-id="suggestions-bar-menu-copy-details"/>`;

/**
 * @param {object} value
 */
function copyJSON(value) {
  lazy.ClipboardHelper.copyString(JSON.stringify(value, null, 2));
}

const COMMANDS = {
  copyAction: (_win, { action, label }) =>
    copyJSON({
      source: action.source,
      ...(action.suggestion ?? { type: action.type, label }),
    }),
  copyDetails: win => copyJSON(lazy.SmartActionsToolbar.debugDetails(win)),
  suggestAgain: win => lazy.SmartActionsToolbar.suggestAgain(win),
};

/**
 * Adds a checkbox for each optional section of the prompt.
 *
 * @param {XULPopupElement} popup - The prompt submenu.
 */
async function fillPromptMenu(popup) {
  const { prompt } = await lazy.loadSuggestionsPrompt();
  const skipped = lazy.parseSkippedPlaceholders(lazy.skipPlaceholders);
  const keys = [
    ...new Set(Array.from(prompt.matchAll(/\{#(\w+)\}/g), ([, key]) => key)),
  ].sort();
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
  const { command, pref, placeholder } = item.dataset;
  if (pref) {
    Services.prefs.setBoolPref(PREFS[pref], item.hasAttribute("checked"));
  } else if (placeholder) {
    const skipped = lazy.parseSkippedPlaceholders(lazy.skipPlaceholders);
    if (item.hasAttribute("checked")) {
      skipped.delete(placeholder);
    } else {
      skipped.add(placeholder);
    }
    Services.prefs.setStringPref(
      PREFS.skipPlaceholders,
      [...skipped].join(",")
    );
  } else if (command) {
    COMMANDS[command](win, shown);
  }
}

export const SmartActionsMenu = {
  /**
   * Adds the experimental items to the top of the toolbar menu, if they're
   * on, marked with toolbarId like the toolbar toggles, so the menu removes
   * them when it opens again.
   *
   * @param {XULPopupElement} popup - The toolbar menu, opened on the toolbar.
   */
  addExperimentalItems(popup) {
    if (!lazy.experimental) {
      return;
    }
    const win = popup.documentGlobal;
    const items = win.MozXULElement.parseXULToFragment(MARKUP);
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
    const prefs = {
      autoSuggest: lazy.autoSuggest,
      localActions: lazy.localActions,
    };
    for (const item of items.querySelectorAll("[data-pref]")) {
      item.toggleAttribute("checked", prefs[item.dataset.pref]);
    }
    const prompts = items.querySelector("[data-prompts]");
    fillPromptMenu(prompts).catch(error =>
      lazy.console.error("Failed to load the prompt menu:", error)
    );
    for (const item of items.children) {
      item.setAttribute("toolbarId", "smart-actions-toolbar");
      item.addEventListener("command", event =>
        onCommand(win, event.target, shown)
      );
    }
    popup.prepend(items);
  },
};
