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
  prompt: "browser.smartwindow.actionsToolbar.prompt",
  skipPlaceholders: "browser.smartwindow.actionsToolbar.skipPlaceholders",
};

const lazy = XPCOMUtils.declareLazy({
  ClipboardHelper: {
    service: "@mozilla.org/widget/clipboardhelper;1",
    iid: Ci.nsIClipboardHelper,
  },
  SmartActionsToolbar:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsToolbar.sys.mjs",
  autoSuggest: { pref: PREFS.autoSuggest },
  // TODO: Bug 2104010 - off by default before the toolbar is offered to users
  experimental: { pref: PREFS.experimental },
  localActions: { pref: PREFS.localActions },
  prompt: { pref: PREFS.prompt },
  skipPlaceholders: { pref: PREFS.skipPlaceholders },
});

/**
 * Items with data-for show only for a button whose action has that source, or
 * any source for "action". The prompt submenu gets a checkbox before its
 * separator for each {#key} section of the prompt, which can be left out.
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
  <menu data-l10n-id="suggestions-bar-menu-prompt">
    <menupopup data-prompts="">
      <menuseparator/>
      <menuitem type="checkbox" data-command="useStarters"
                data-l10n-id="suggestions-bar-menu-starters"/>
      <menuitem data-command="editPrompt"
                data-l10n-id="suggestions-bar-menu-edit-prompt"/>
    </menupopup>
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

/**
 * @returns {Set<string>} Placeholders the prompt leaves empty.
 */
function skippedPlaceholders() {
  return new Set(
    lazy.skipPlaceholders
      .split(",")
      .map(key => key.trim())
      .filter(Boolean)
  );
}

/**
 * Asks for a new prompt. Its one-line field drops line breaks, which the model
 * does without. An empty one goes back to the default prompt.
 *
 * @param {ChromeWindow} win
 */
async function editPrompt(win) {
  const [title, text] = await win.document.l10n.formatValues([
    "suggestions-bar-edit-prompt-title",
    "suggestions-bar-edit-prompt-text",
  ]);
  const current = lazy.prompt.replace(/\s*\n\s*/g, " ");
  const result = await Services.prompt.asyncPrompt(
    win.browsingContext,
    Services.prompt.MODAL_TYPE_WINDOW,
    title,
    text,
    current,
    null,
    false
  );
  if (!result.getProperty("ok")) {
    return;
  }
  const value = result.getProperty("value");
  if (!value) {
    Services.prefs.clearUserPref(PREFS.prompt);
  } else if (value != current) {
    Services.prefs.setStringPref(PREFS.prompt, value);
  }
}

/**
 * What each data-command item does, given the item and what the button the
 * menu opened on showed then.
 *
 * @type {Record<
 *   string,
 *   (
 *     win: ChromeWindow,
 *     item: XULElement,
 *     shown: ?{ action: ToolbarAction, label: string }
 *   ) => void
 * >}
 */
const COMMANDS = {
  copyAction: (win, item, { action, label }) =>
    copyJSON({
      source: action.source,
      ...(action.suggestion ?? { type: action.type, label }),
    }),
  copyDetails: win => copyJSON(lazy.SmartActionsToolbar.debugDetails(win)),
  editPrompt,
  suggestAgain: win => lazy.SmartActionsToolbar.suggestAgain(win),
  useStarters: (win, item) => {
    if (item.hasAttribute("checked")) {
      Services.prefs.setStringPref(PREFS.prompt, "");
    } else {
      Services.prefs.clearUserPref(PREFS.prompt);
    }
  },
};

/**
 * Replaces the prompt submenu's checkboxes with one for each section the
 * prompt has.
 *
 * @param {XULPopupElement} popup - The prompt submenu.
 */
function fillPromptMenu(popup) {
  for (const item of popup.querySelectorAll("[data-placeholder]")) {
    item.remove();
  }
  const separator = popup.querySelector("menuseparator");
  const skipped = skippedPlaceholders();
  const keys = [
    ...new Set(
      Array.from(lazy.prompt.matchAll(/\{#(\w+)\}/g), ([, key]) => key)
    ),
  ].sort();
  for (const key of keys) {
    const item = popup.ownerDocument.createXULElement("menuitem");
    item.setAttribute("type", "checkbox");
    // The placeholder's name, as the prompt has it, so not translated.
    item.setAttribute("label", `{${key}}`);
    item.dataset.placeholder = key;
    item.toggleAttribute("checked", !skipped.has(key));
    separator.before(item);
  }
  separator.hidden = !keys.length;
  popup
    .querySelector("[data-command=useStarters]")
    .toggleAttribute("checked", !lazy.prompt);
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
    const skipped = skippedPlaceholders();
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
    COMMANDS[command](win, item, shown);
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
    const shown = button && { action: button.smartAction, label: button.label };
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
    prompts.addEventListener("popupshowing", () => fillPromptMenu(prompts));
    for (const item of items.children) {
      item.setAttribute("toolbarId", "smart-actions-toolbar");
      item.addEventListener("command", event =>
        onCommand(win, event.target, shown)
      );
    }
    popup.prepend(items);
  },
};
