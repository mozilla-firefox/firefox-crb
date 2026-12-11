/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

/**
 * Toolbar of actions for the http(s) page shown in a Smart Window. The model
 * suggests them for each page, on its own or when its button is clicked.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";
import { ACTION_TYPES } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsCatalog.sys.mjs";

/**
 * @import { Suggestion, SuggestionRequests } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs"
 * @import { ToolbarAction } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsCatalog.sys.mjs"
 */

const TOOLBAR_ID = "smart-actions-toolbar";

const lazy = XPCOMUtils.declareLazy({
  AIWindow:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindow.sys.mjs",
  generateConversationStartersSidebar:
    "moz-src:///browser/components/aiwindow/models/ConversationSuggestions.sys.mjs",
  generateFromPrompt:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs",
  SuggestionRequests:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs",
  console: () =>
    console.createInstance({
      logModule: "SmartActionsToolbar",
      maxLogLevelPref: "browser.smartwindow.actionsToolbar.logLevel",
    }),
  // How many buttons show in all, so their labels fit.
  actionCount: { pref: "browser.smartwindow.actionsToolbar.actionCount" },
  // Asks for each new page's suggestions without a click, which sends every
  // page visited to the model.
  autoSuggest: { pref: "browser.smartwindow.actionsToolbar.autoSuggest" },
  enabled: {
    pref: "browser.smartwindow.actionsToolbar.enabled",
    onUpdate: () => SmartActionsToolbar.updateAll(),
  },
  // Template for the selected chat model, which answers with JSON actions that
  // each have a type, a label and an optional detail. Empty uses the sidebar
  // conversation starters instead.
  // TODO: Bug 2093449 - review the page content the default prompt includes
  prompt: {
    pref: "browser.smartwindow.actionsToolbar.prompt",
    onUpdate: forgetSuggestions,
  },
  // How long a new page stays before asking on its own, so pages left right
  // away don't ask.
  refreshDelayMs: { pref: "browser.smartwindow.actionsToolbar.refreshDelayMs" },
  // How many pages a window keeps suggestions for.
  suggestionCache: {
    pref: "browser.smartwindow.actionsToolbar.suggestionCache",
    onUpdate: forgetSuggestions,
  },
});

/**
 * The toolbar's state in one window.
 */
class ToolbarWindow {
  listening = false;
  /**
   * The page the actions are for, or null when it can't have any.
   *
   * @type {?string}
   */
  page = null;

  /**
   * @param {ChromeWindow} win
   */
  constructor(win) {
    this.win = win;
    // Tabbrowser also sends onLocationChange on tab switches.
    this.progressListener = {
      onLocationChange: () => SmartActionsToolbar.update(win),
    };
  }

  /** @type {?SuggestionRequests} */
  #requests = null;

  /**
   * The window's requests for suggestions by page.
   *
   * @type {SuggestionRequests}
   */
  get requests() {
    return (this.#requests ??= new lazy.SuggestionRequests(
      () => lazy.suggestionCache,
      () => SmartActionsToolbar.update(this.win)
    ));
  }

  /**
   * @param {boolean} follow - Whether to follow navigation.
   */
  followNavigation(follow) {
    if (follow === this.listening) {
      return;
    }
    this.listening = follow;
    if (follow) {
      this.win.gBrowser.addProgressListener(this.progressListener);
    } else {
      this.win.gBrowser.removeProgressListener(this.progressListener);
      this.#requests?.clear();
    }
  }

  /**
   * Drops the suggestions, so update treats the page as new and asks again
   * when autoSuggest is on.
   */
  forget() {
    this.#requests?.clear();
    this.page = null;
  }

  uninit() {
    this.#requests?.clear();
    this.followNavigation(false);
  }
}

/** @type {WeakMap<ChromeWindow, ToolbarWindow>} */
const windowStates = new WeakMap();

/**
 * Drops every window's suggestions, for a change to what asking would send
 * or to how many pages they are kept for.
 */
function forgetSuggestions() {
  for (const win of ChromeUtils.nondeterministicGetWeakMapKeys(windowStates)) {
    windowStates.get(win).forget();
  }
  SmartActionsToolbar.updateAll();
}

/**
 * What each window's buttons are running, by what they do rather than by
 * action, since a redraw rebuilds the actions. A click doesn't start one of
 * these again.
 *
 * @type {WeakMap<Document, Set<string>>}
 */
const runningActions = new WeakMap();

/**
 * @param {ChromeWindow} win
 * @returns {boolean} Whether the toolbar could show in this window. Consent
 *   is checked per page instead, since granting it doesn't call update.
 */
function canShow(win) {
  return (
    lazy.enabled &&
    lazy.AIWindow.isAIWindowEnabled() &&
    lazy.AIWindow.isAIWindowActive(win)
  );
}

/**
 * @param {ChromeWindow} win
 * @returns {boolean} Whether the toolbar follows navigation in this window.
 */
function isActive(win) {
  return canShow(win);
}

/**
 * @param {MozBrowser} browser
 * @returns {?string} What the actions depend on, or null when the page can't
 *   have any. Fragment changes keep the same actions.
 */
function contextKey(browser) {
  const uri = browser.currentURI;
  if (
    !lazy.AIWindow.isEnabled ||
    (!uri.schemeIs("http") && !uri.schemeIs("https"))
  ) {
    return null;
  }
  return uri.specIgnoringRef;
}

/**
 * @param {MozTabbrowserTab} tab - The tab whose page to ask about.
 * @param {AbortSignal} signal
 * @returns {Promise<Suggestion[]>}
 */
async function requestSuggestions(tab, signal) {
  return lazy.prompt
    ? await lazy.generateFromPrompt(
        tab,
        lazy.prompt,
        Object.keys(ACTION_TYPES),
        lazy.actionCount,
        signal
      )
    : (
        await lazy.generateConversationStartersSidebar(
          [
            {
              title: tab.label,
              url: tab.linkedBrowser.currentURI.spec,
            },
          ],
          lazy.actionCount,
          false,
          null,
          signal
        )
      ).map(({ text, type }) => ({ type, label: text }));
}

/**
 * Asks the model for the suggestions for a tab's page.
 *
 * @param {ToolbarWindow} state
 * @param {MozTabbrowserTab} tab
 * @param {number} [delayMs] - How long to wait before asking.
 */
function suggest(state, tab, delayMs = 0) {
  const { win } = state;
  state.requests.ask(
    contextKey(tab.linkedBrowser),
    tab,
    signal =>
      requestSuggestions(tab, signal).catch(error => {
        if (!signal.aborted) {
          lazy.console.error("Failed to suggest smart actions:", error);
        }
        throw error;
      }),
    delayMs
  );
  SmartActionsToolbar.update(win);
}

/**
 * @param {ToolbarWindow} state
 * @returns {ToolbarAction[]} The suggestions for the page, or the button
 *   asking for them, which stays in place while they load and asks again
 *   after a failure or an answer without any.
 */
function suggestionActions(state) {
  const { win } = state;
  const request = state.requests.get(state.page);
  const suggestions = request?.suggestions;
  const loading = !!request?.loading;
  if (suggestions?.length) {
    // Built for the page shown now, so the title has had time to load.
    return suggestions.map(({ type, label, detail }) =>
      ACTION_TYPES[type].build(win, label, detail?.trim() || label)
    );
  }
  let l10nId = "suggestions-bar-suggest";
  if (loading) {
    l10nId = "suggestions-bar-suggest-loading";
  } else if (request?.error) {
    l10nId = "suggestions-bar-suggest-error";
  } else if (suggestions) {
    l10nId = "suggestions-bar-suggest-empty";
  }
  return [
    {
      l10nId,
      iconSrc: "chrome://browser/skin/smart-window-simplified.svg",
      run: () => {
        if (!loading) {
          suggest(state, win.gBrowser.selectedTab);
        }
      },
    },
  ];
}

/**
 * @param {Document} doc
 * @returns {MozButton} A toolbar button running its current action.
 */
function createButton(doc) {
  const button = doc.createElement("moz-button");
  button.type = "toolbar";
  button.size = "small";
  // Disabling the button while its action runs would drop the focus.
  button.addEventListener("click", async () => {
    const action = button.smartAction;
    const key = action.l10nId ?? action.label;
    if (!runningActions.has(doc)) {
      runningActions.set(doc, new Set());
    }
    const running = runningActions.get(doc);
    if (running.has(key)) {
      return;
    }
    running.add(key);
    try {
      await action.run();
    } finally {
      running.delete(key);
    }
  });
  return button;
}

/**
 * Updates the buttons in place, so a focused button keeps the focus through a
 * redraw, as when the first suggestion replaces the button asking for them.
 *
 * @param {ChromeWindow} win
 * @param {ToolbarAction[]} actions
 */
function render(win, actions) {
  const doc = win.document;
  let toolbar = doc.getElementById(TOOLBAR_ID);
  if (!toolbar) {
    // TODO: Bug 2092110 - proper toolbar instead of inserting it
    win.windowUtils.loadSheetUsingURIString(
      "chrome://browser/content/aiwindow/smart-actions-toolbar.css",
      Ci.nsIDOMWindowUtils.AUTHOR_SHEET
    );
    toolbar = doc.createXULElement("toolbar");
    toolbar.id = TOOLBAR_ID;
    toolbar.className = "browser-toolbar";
    toolbar.setAttribute("fullscreentoolbar", "true");
    doc.l10n.setAttributes(toolbar, "suggestions-bar");
    doc.getElementById("nav-bar").after(toolbar);
  }
  toolbar.hidden = !actions.length;

  const buttons = [...toolbar.querySelectorAll(":scope > moz-button")];
  actions.forEach((action, index) => {
    const button = buttons[index] ?? toolbar.appendChild(createButton(doc));
    button.smartAction = action;
    button.iconSrc = action.iconSrc;
    if (action.l10nId) {
      doc.l10n.setAttributes(button, action.l10nId);
    } else {
      button.removeAttribute("data-l10n-id");
      button.label = action.label;
      // The whole label, when it doesn't fit. An attribute, so that Fluent
      // replaces it when the button gets a Fluent label.
      button.setAttribute("tooltiptext", action.label);
    }
  });
  const removed = buttons.slice(actions.length);
  const hadFocus = removed.some(button => button.contains(doc.activeElement));
  removed.forEach(button => button.remove());
  if (hadFocus) {
    (buttons[actions.length - 1] ?? win.gBrowser.selectedBrowser).focus();
  }
}

export const SmartActionsToolbar = {
  /**
   * @param {ChromeWindow} win
   */
  init(win) {
    windowStates.set(win, new ToolbarWindow(win));
    this.update(win);
  },

  /**
   * @param {ChromeWindow} win
   */
  uninit(win) {
    windowStates.get(win)?.uninit();
    windowStates.delete(win);
  },

  /**
   * Adds the toolbar's items to the toolbar menu. It has none yet. Items with
   * a toolbarId attribute are removed when the menu opens again.
   *
   * @param {XULPopupElement} _popup - The toolbar menu, or another menu
   *   listing the toolbars.
   * @param {Element} _before - The item the toolbars' items go before.
   */
  fillToolbarMenu(_popup, _before) {},

  updateAll() {
    for (const win of ChromeUtils.nondeterministicGetWeakMapKeys(
      windowStates
    )) {
      if (!win.closed) {
        this.update(win);
      }
    }
  },

  /**
   * Follows navigation only while the toolbar can show, and shows the actions
   * for the page, or hides the toolbar when it has none.
   *
   * @param {ChromeWindow} win
   */
  update(win) {
    const state = windowStates.get(win);
    if (!state) {
      return;
    }
    const tab = win.gBrowser.selectedTab;
    const browser = tab.linkedBrowser;
    const listen = isActive(win);
    state.followNavigation(listen);
    const page = listen ? contextKey(browser) : null;
    const dropped = listen && state.requests.dropStale().has(page);
    if (page !== state.page || dropped) {
      state.page = page;
      if (listen) {
        state.requests.dropWaiting(page);
      }
      const request = page && state.requests.get(page);
      if (
        page &&
        lazy.autoSuggest &&
        !request?.suggestions &&
        !request?.loading
      ) {
        suggest(state, tab, lazy.refreshDelayMs);
        return;
      }
    }
    if (!page) {
      const toolbar = win.document.getElementById(TOOLBAR_ID);
      if (toolbar?.contains(win.document.activeElement)) {
        browser.focus();
      }
      if (toolbar) {
        toolbar.hidden = true;
      }
      return;
    }
    render(win, suggestionActions(state).slice(0, lazy.actionCount));
  },
};
