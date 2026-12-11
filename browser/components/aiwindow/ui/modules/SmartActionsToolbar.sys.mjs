/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

/**
 * Toolbar of actions for the http(s) page shown in a Smart Window. Actions
 * that fit the page come first, found on the device, so showing them sends
 * nothing. The model suggests the rest, on its own or when its button is
 * clicked.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";
import {
  ACTION_TYPES,
  suggestionTypes,
} from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsCatalog.sys.mjs";
import {
  dependsOnOtherTabs,
  localActions,
} from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsLocal.sys.mjs";
import { pageInfo } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs";

/**
 * @import { Suggestion, SuggestionRequest, SuggestionRequests } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs"
 * @import { ToolbarAction } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsCatalog.sys.mjs"
 */

const TOOLBAR_ID = "smart-actions-toolbar";
const VISIBLE_PREF = "browser.smartwindow.actionsToolbar.visible";

const lazy = XPCOMUtils.declareLazy({
  AIWindow:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindow.sys.mjs",
  generateConversationStartersSidebar:
    "moz-src:///browser/components/aiwindow/models/ConversationSuggestions.sys.mjs",
  generateFromPrompt:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs",
  SmartActionsMenu:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsMenu.sys.mjs",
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
  // Off shows only the model's suggestions, which then can offer the features
  // local actions would.
  showLocalActions: {
    pref: "browser.smartwindow.actionsToolbar.localActions",
    onUpdate: forgetSuggestions,
  },
  // Comma-separated placeholders the prompt leaves empty.
  skipPlaceholders: {
    pref: "browser.smartwindow.actionsToolbar.skipPlaceholders",
    onUpdate: forgetSuggestions,
  },
  // How many pages a window keeps suggestions for.
  suggestionCache: {
    pref: "browser.smartwindow.actionsToolbar.suggestionCache",
    onUpdate: forgetSuggestions,
  },
  // Off hides the toolbar in every window, so nothing asks the model.
  visible: {
    pref: VISIBLE_PREF,
    onUpdate: () => SmartActionsToolbar.updateAll(),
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
    const updateIfComparing = () => {
      if (dependsOnOtherTabs(win.gBrowser.selectedBrowser, redrawWindow)) {
        SmartActionsToolbar.update(win);
      }
    };
    this.tabsProgressListener = {
      onLocationChange: (browser, webProgress) => {
        if (webProgress.isTopLevel && browser != win.gBrowser.selectedBrowser) {
          updateIfComparing();
        }
      },
    };
    this.onTabClose = updateIfComparing;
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
    const { gBrowser } = this.win;
    if (follow) {
      gBrowser.addProgressListener(this.progressListener);
      gBrowser.addTabsProgressListener(this.tabsProgressListener);
      gBrowser.tabContainer.addEventListener("TabClose", this.onTabClose);
    } else {
      gBrowser.removeProgressListener(this.progressListener);
      gBrowser.removeTabsProgressListener(this.tabsProgressListener);
      gBrowser.tabContainer.removeEventListener("TabClose", this.onTabClose);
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
 * action, since a redraw rebuilds the actions while a Smart Page is still
 * being made. A click doesn't start one of these again.
 *
 * @type {WeakMap<Document, Set<string>>}
 */
const runningActions = new WeakMap();

/**
 * @param {MozBrowser} browser - A browser whose page now declares more.
 */
function redrawWindow(browser) {
  SmartActionsToolbar.update(browser.documentGlobal);
}

/**
 * @param {MozBrowser} browser
 * @returns {ToolbarAction[]} The local actions for the browser's page, unless
 *   they're turned off.
 */
function shownLocalActions(browser) {
  return lazy.showLocalActions ? localActions(browser, redrawWindow) : [];
}

/**
 * @param {ChromeWindow} win
 * @returns {boolean} Whether the toolbar could show in this window if it
 *   isn't set to never show. Consent is checked per page instead, since
 *   granting it doesn't call update.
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
  return lazy.visible && canShow(win);
}

/**
 * @param {Document} doc
 * @returns {XULElement} A submenu that always or never shows the toolbar.
 */
function createVisibilityMenu(doc) {
  const menu = doc.createXULElement("menu");
  menu.id = `toggle_${TOOLBAR_ID}`;
  menu.setAttribute("toolbarId", TOOLBAR_ID);
  doc.l10n.setAttributes(menu, "suggestions-bar-visibility");
  const popup = doc.createXULElement("menupopup");
  for (const [visible, l10nId] of [
    [true, "suggestions-bar-always-show"],
    [false, "suggestions-bar-never-show"],
  ]) {
    const item = doc.createXULElement("menuitem");
    item.setAttribute("type", "radio");
    item.toggleAttribute("checked", lazy.visible == visible);
    doc.l10n.setAttributes(item, l10nId);
    item.addEventListener("command", () =>
      Services.prefs.setBoolPref(VISIBLE_PREF, visible)
    );
    popup.append(item);
  }
  menu.append(popup);
  return menu;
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
 * @param {SuggestionRequest} request - Records what was sent and answered.
 * @returns {Promise<Suggestion[]>}
 */
async function requestSuggestions(tab, signal, request) {
  const local = shownLocalActions(tab.linkedBrowser);
  return lazy.prompt
    ? await lazy.generateFromPrompt(
        tab,
        lazy.prompt,
        suggestionTypes(tab.documentGlobal, local),
        suggestionCount(local),
        signal,
        new Set(lazy.skipPlaceholders.split(",").map(key => key.trim())),
        request
      )
    : (
        await lazy.generateConversationStartersSidebar(
          [
            {
              title: tab.label,
              url: tab.linkedBrowser.currentURI.spec,
            },
          ],
          suggestionCount(local),
          false,
          null,
          signal
        )
      ).map(({ text, type }) => ({ type, label: text }));
}

/**
 * @param {ToolbarAction[]} local - The page's local actions.
 * @returns {number} How many of the model's suggestions fit beside them, or
 *   the button asking for them: always at least one.
 */
function suggestionCount(local) {
  return Math.max(1, lazy.actionCount - local.length);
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
    async (signal, request) => {
      request.settings = { skipPlaceholders: lazy.skipPlaceholders };
      const start = ChromeUtils.now();
      try {
        return await requestSuggestions(tab, signal, request);
      } catch (error) {
        if (!signal.aborted) {
          lazy.console.error("Failed to suggest smart actions:", error);
        }
        throw error;
      } finally {
        request.durationMs = Math.round(ChromeUtils.now() - start);
      }
    },
    delayMs
  );
  SmartActionsToolbar.update(win);
}

/**
 * @param {ToolbarWindow} state
 * @param {ToolbarAction[]} local - The toolbar's local actions, which the
 *   suggestions don't repeat.
 * @returns {ToolbarAction[]} The suggestions for the page, or the button
 *   asking for them, which stays in place while they load and asks again
 *   after a failure or an answer without any.
 */
function suggestionActions(state, local) {
  const { win } = state;
  const types = suggestionTypes(win, local);
  const localJump = local.find(action => action.detail)?.detail;
  const request = state.requests.get(state.page);
  const suggestions = request?.suggestions?.filter(
    ({ type, detail }) =>
      types.includes(type) &&
      !(type == "jump" && localJump && detail?.trim() == localJump)
  );
  const loading = !!request?.loading;
  if (suggestions?.length) {
    // Built for the page shown now, so the title has had time to load.
    return suggestions.map(suggestion => ({
      ...ACTION_TYPES[suggestion.type].build(
        win,
        suggestion.label,
        suggestion.detail?.trim() || suggestion.label
      ),
      source: "model",
      suggestion,
    }));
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
    const key = action.type ?? action.l10nId ?? action.label;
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
  const toolbar = doc.getElementById(TOOLBAR_ID);
  toolbar.hidden = !actions.length;

  const buttons = [...toolbar.querySelectorAll(":scope > moz-button")];
  const keyOf = action => action.l10nId ?? action.label;
  const focused = buttons.find(button => button.contains(doc.activeElement));
  const focusedKey = focused && keyOf(focused.smartAction);
  actions.forEach((action, index) => {
    const button = buttons[index] ?? toolbar.appendChild(createButton(doc));
    button.smartAction = action;
    button.iconSrc = action.iconSrc;
    button.ariaHasPopup = action.popup ?? null;
    if (action.l10nId) {
      doc.l10n.setAttributes(button, action.l10nId, action.l10nArgs);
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
  } else if (focused && keyOf(focused.smartAction) != focusedKey) {
    // An action showing up before the focused one, like one from metadata
    // read late, moves it to the next button, and the focus follows it.
    [...toolbar.querySelectorAll(":scope > moz-button")]
      .find(button => keyOf(button.smartAction) == focusedKey)
      ?.focus();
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
   * Adds the toolbar's items to the toolbar menu: a submenu that always or
   * never shows it, in windows it can show in, and its experimental items,
   * when the menu opens on the toolbar. Items with a toolbarId attribute are
   * removed when the menu opens again.
   *
   * @param {XULPopupElement} popup - The toolbar menu, or another menu
   *   listing the toolbars.
   * @param {Element} before - The item the toolbars' items go before.
   */
  fillToolbarMenu(popup, before) {
    const win = popup.documentGlobal;
    // Not before consent, which the toolbar needs to show.
    if (canShow(win) && lazy.AIWindow.isEnabled) {
      popup.insertBefore(createVisibilityMenu(win.document), before);
    }
    if (popup.triggerNode?.closest(`#${TOOLBAR_ID}`)) {
      lazy.SmartActionsMenu.addExperimentalItems(popup);
    }
  },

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
      if (toolbar.contains(win.document.activeElement)) {
        browser.focus();
      }
      toolbar.hidden = true;
      return;
    }
    const local = shownLocalActions(browser);
    const suggested = suggestionActions(state, local);
    render(win, [...local, ...suggested.slice(0, suggestionCount(local))]);
  },

  /**
   * Asks the model for the page's suggestions again, even while it answers.
   *
   * @param {ChromeWindow} win
   */
  suggestAgain(win) {
    const state = windowStates.get(win);
    if (state?.page) {
      suggest(state, win.gBrowser.selectedTab);
    }
  },

  /**
   * @param {ChromeWindow} win
   * @returns {object} What the toolbar shows for the page and why, to share
   *   when trying out suggestions, without the page text the prompt read.
   *   Changing the prompt or what it leaves out drops the requests, so the
   *   request's settings and the prompt are the ones it used.
   */
  debugDetails(win) {
    const state = windowStates.get(win);
    const toolbar = win.document.getElementById(TOOLBAR_ID);
    const request = state?.requests.get(state.page);
    return {
      page: state?.page,
      pageInfo: pageInfo(win.gBrowser.selectedBrowser, redrawWindow),
      actions: [...toolbar.querySelectorAll(":scope > moz-button")].map(
        button => ({
          source: button.smartAction.source,
          type: button.smartAction.suggestion?.type ?? button.smartAction.type,
          label: button.label,
        })
      ),
      // A prompt's answer has the suggestions.
      request: request && {
        ...request,
        suggestions: "answer" in request ? undefined : request.suggestions,
      },
      prefs: {
        autoSuggest: lazy.autoSuggest,
        localActions: lazy.showLocalActions,
        actionCount: lazy.actionCount,
        prompt: Services.prefs.prefHasUserValue(
          "browser.smartwindow.actionsToolbar.prompt"
        )
          ? lazy.prompt
          : "default",
      },
    };
  },
};
