/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

/**
 * Manages page actions and suggestion requests for the Suggestions Bar.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";
import {
  ACTION_TYPES,
  suggestionTypes,
} from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsCatalog.sys.mjs";
import {
  dependsOnOtherTabs,
  localActions,
  offersJourneys,
} from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsLocal.sys.mjs";
import { pageInfo } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs";
import { createPreviewFavicons } from "chrome://browser/content/aiwindow/preview-favicons.mjs";

/**
 * @import { Suggestion, SuggestionRequest, SuggestionRequests } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs"
 * @import { ToolbarAction } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsCatalog.sys.mjs"
 */

const TOOLBAR_ID = "smart-actions-toolbar";
const VISIBLE_PREF = "browser.smartwindow.actionsToolbar.visible";
const SIDEBAR_STARTERS_PREF =
  "browser.smartwindow.actionsToolbar.sidebarStarters";
const OPTIONS_BUTTON_ID = "smart-actions-toolbar-options";
const OPTIONS_MENU_ID = "smart-actions-toolbar-menu";
const CUSTOM_PROMPTS_PREF = "browser.smartwindow.customPrompts";

const lazy = XPCOMUtils.declareLazy({
  AIWindow:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindow.sys.mjs",
  AIWindowUI:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindowUI.sys.mjs",
  clearTimeout: "resource://gre/modules/Timer.sys.mjs",
  generateFromPrompt:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs",
  MAX_SIDEBAR_STARTERS:
    "moz-src:///browser/components/aiwindow/ui/modules/StarterSlots.sys.mjs",
  parseSkippedPlaceholders:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs",
  getGenerationBlockedUntil: () => {
    const { getGenerationBlockedUntil, STARTER_GENERATION_BLOCKED_UNTIL_PREF } =
      ChromeUtils.importESModule(
        "moz-src:///browser/components/aiwindow/models/ConversationSuggestions.sys.mjs"
      );
    Services.prefs.addObserver(
      STARTER_GENERATION_BLOCKED_UNTIL_PREF,
      refreshAfterPause
    );
    return getGenerationBlockedUntil;
  },
  setTimeout: "resource://gre/modules/Timer.sys.mjs",
  skipReason:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs",
  SmartActionsGlean:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsGlean.sys.mjs",
  SmartActionsMenu:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsMenu.sys.mjs",
  SuggestionRequests:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs",
  console: () =>
    console.createInstance({
      logModule: "SmartActionsToolbar",
      maxLogLevelPref: "browser.smartwindow.actionsToolbar.logLevel",
    }),
  getCustomPrompt:
    "moz-src:///browser/components/aiwindow/models/PromptLoader.sys.mjs",
  MODEL_FEATURES: "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  // How many buttons show in all, so their labels fit.
  actionCount: { pref: "browser.smartwindow.actionsToolbar.actionCount" },
  // Asks for suggestions on eligible new pages without a click.
  autoSuggest: { pref: "browser.smartwindow.actionsToolbar.autoSuggest" },
  enabled: {
    pref: "browser.smartwindow.actionsToolbar.enabled",
    onUpdate: () => SmartActionsToolbar.updateAll(),
  },
  toolbarKeyNav: {
    pref: "browser.toolbars.keyboard_navigation",
    onUpdate: () => SmartActionsToolbar.updateAll(),
  },
  // Whether a sidebar showing its starters takes the bar's chats, or the bar
  // keeps its suggestions and the sidebar shows the ones after them.
  moveChatsToSidebar: {
    pref: "browser.smartwindow.actionsToolbar.moveChatsToSidebar",
    onUpdate: () => SmartActionsToolbar.updateAll(),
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
  // Off with the bar hidden, the sidebar shows no conversation starters at
  // all, and asks for none.
  sidebarStarters: {
    pref: SIDEBAR_STARTERS_PREF,
    onUpdate: () => refreshBarsAndSidebars(),
  },
  // Off hides the toolbar and stops toolbar-initiated requests.
  visible: {
    pref: VISIBLE_PREF,
    onUpdate: () => refreshBarsAndSidebars(),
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
   * The page's request when it was shown, which makes its suggestions ones
   * kept from an earlier view.
   *
   * @type {?SuggestionRequest}
   */
  viewRequest = null;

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
    this.onSidebarToggle = () => SmartActionsToolbar.update(win);
    win.addEventListener("ai-window:sidebar-toggle", this.onSidebarToggle);
  }

  /** @type {?SuggestionRequests} */
  #requests = null;

  /** @type {?{page: string, suggestions: Suggestion[]}} */
  #sidebarAllocation = null;

  /**
   * The window's requests for suggestions by page.
   *
   * @type {SuggestionRequests}
   */
  get requests() {
    return (this.#requests ??= new lazy.SuggestionRequests(
      () => lazy.suggestionCache,
      (page, request) => {
        SmartActionsToolbar.update(this.win);
        // Only an answer is new for the sidebar: after a skip or a failure
        // it would ask again, and be skipped or fail again.
        if (
          !lazy.visible &&
          page === contextKey(this.win.gBrowser.selectedBrowser) &&
          request?.suggestions &&
          !request.skipped &&
          !request.error
        ) {
          notifySidebar(this.win);
        }
      }
    ));
  }

  /**
   * @param {string} page
   * @param {Suggestion[]} suggestions - The model's suggestions available to
   *   the sidebar.
   */
  publishSidebarAllocation(page, suggestions) {
    const previous = this.#sidebarAllocation;
    if (
      previous?.page === page &&
      previous.suggestions.length === suggestions.length &&
      suggestions.every(
        (suggestion, i) => suggestion === previous.suggestions[i]
      )
    ) {
      return;
    }
    this.#sidebarAllocation = { page, suggestions };
    notifySidebar(this.win);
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
    }
  }

  /**
   * Drops the suggestions, so update treats the page as new and asks again
   * when autoSuggest is on.
   */
  forget() {
    this.#requests?.clear();
    this.#sidebarAllocation = null;
    this.page = null;
  }

  uninit() {
    this.#requests?.clear();
    this.followNavigation(false);
    this.win.removeEventListener(
      "ai-window:sidebar-toggle",
      this.onSidebarToggle
    );
  }
}

/** @type {WeakMap<ChromeWindow, ToolbarWindow>} */
const windowStates = new WeakMap();

let observingSidebarStarters = false;

/**
 * Takes the chats back from the sidebar when it stops showing starters, as
 * when its chat starts, and gives them to it when it shows them again.
 *
 * @param {ChromeWindow} win
 */
function onSidebarStartersChanged(win) {
  if (windowStates.has(win)) {
    SmartActionsToolbar.update(win);
  }
}

/**
 * Lets the window's sidebar show the bar's share of the suggestions again.
 *
 * @param {ChromeWindow} win
 */
function notifySidebar(win) {
  Services.obs.notifyObservers(win, "smartwindow-actions-changed");
}

function refreshBarsAndSidebars() {
  SmartActionsToolbar.updateAll();
  for (const win of ChromeUtils.nondeterministicGetWeakMapKeys(windowStates)) {
    notifySidebar(win);
  }
}
let pauseTimer = null;

function refreshAfterPause() {
  lazy.clearTimeout(pauseTimer);
  pauseTimer = null;
  SmartActionsToolbar.updateAll();
}

// Dismissing, snoozing or resuming a journey anywhere hides it here.
const JOURNEY_TOPICS = [
  "smartwindow-journey-dismissed",
  "smartwindow-journey-resumed",
];
let observingChanges = false;
const onJourneysChanged = () => SmartActionsToolbar.updateAll();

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
 * @returns {boolean} Whether this window is eligible for the bar. Consent is
 *   checked per page, since granting it doesn't call update.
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
 * @param {ToolbarAction} action
 * @param {MouseEvent} [event] - The click that activated the action.
 * @returns {?Promise<unknown>} The action's result, if started.
 */
function runAction(doc, action, event) {
  const key = action.type ?? action.l10nId ?? action.label;
  if (!runningActions.has(doc)) {
    runningActions.set(doc, new Set());
  }
  const running = runningActions.get(doc);
  if (running.has(key)) {
    return null;
  }
  running.add(key);
  return (async () => action.run(event))().finally(() => running.delete(key));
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
      lazy.SmartActionsGlean.setVisible(visible, "toolbar_menu")
    );
    popup.append(item);
  }
  menu.append(popup);
  return menu;
}

/**
 * Adds the button at the end of the bar that opens its options menu, which a
 * right-click on the bar opens too, as the bookmarks toolbar has its own.
 *
 * @param {Document} doc
 */
function addOptions(doc) {
  const popup = doc.createXULElement("menupopup");
  popup.id = OPTIONS_MENU_ID;
  popup.addEventListener("popupshowing", event => {
    if (event.target == popup) {
      popup.replaceChildren(
        lazy.SmartActionsMenu.createOptionsItems(popup, () =>
          lazy.SmartActionsGlean.setVisible(false, "options_menu")
        )
      );
    }
  });
  doc.getElementById("mainPopupSet").append(popup);
  const button = doc.createXULElement("toolbarbutton");
  button.id = OPTIONS_BUTTON_ID;
  button.className = "toolbarbutton-1";
  button.setAttribute("aria-haspopup", "menu");
  doc.l10n.setAttributes(button, "suggestions-bar-options");
  button.addEventListener("command", () =>
    popup.openPopup(button, "after_end")
  );
  const toolbar = doc.getElementById(TOOLBAR_ID);
  toolbar.setAttribute("context", OPTIONS_MENU_ID);
  toolbar.append(button);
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
  return lazy.generateFromPrompt(
    tab,
    suggestionTypes(tab.documentGlobal, local),
    // While the bar shows, enough for an open sidebar's starters too.
    suggestionCount(local) + (lazy.visible ? lazy.MAX_SIDEBAR_STARTERS : 0),
    signal,
    lazy.parseSkippedPlaceholders(lazy.skipPlaceholders),
    request
  );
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
 * @param {ToolbarAction[]} actions
 * @returns {ToolbarAction[]} The sidebar's actions with chats first.
 */
function chatsFirst(actions) {
  return [
    ...actions.filter(isChat),
    ...actions.filter(action => !isChat(action)),
  ];
}

/**
 * Splits the model's suggestions between the bar and the sidebar's starters.
 * A sidebar showing its starters beside the bar, being a chat, takes the
 * chats first, up to its starters, then the suggestions that don't fit in the
 * bar. Without moveChatsToSidebar, the bar keeps its suggestions and the
 * sidebar shows the chats too, then the suggestions after the bar's.
 *
 * @param {Suggestion[]} suggestions
 * @param {number} slots - How many suggestions fit in the bar.
 * @returns {{bar: Suggestion[], sidebar: Suggestion[]}}
 */
function splitSuggestions(suggestions, slots) {
  const maxStarters = lazy.MAX_SIDEBAR_STARTERS;
  const moveChats = lazy.moveChatsToSidebar;
  const bar = [];
  const chats = [];
  const overflow = [];
  for (const suggestion of suggestions) {
    const chat = suggestion.type == "chat" && chats.length < maxStarters;
    if (chat) {
      chats.push(suggestion);
      if (moveChats) {
        continue;
      }
    }
    if (bar.length < slots) {
      bar.push(suggestion);
    } else if (!chat) {
      overflow.push(suggestion);
    }
  }
  return {
    bar,
    sidebar: [...chats, ...overflow.slice(0, maxStarters - chats.length)],
  };
}

/**
 * @param {ToolbarAction} action
 * @returns {boolean} Whether it's a model's chat, which the sidebar can start.
 */
function isChat(action) {
  return action.suggestion?.type == "chat";
}

/**
 * Asks the model for the suggestions for a tab's page.
 *
 * @param {ToolbarWindow} state
 * @param {MozTabbrowserTab} tab
 * @param {boolean} [automatic] - Whether the request began without a click.
 * @param {number} [delayMs] - How long to wait before asking, so that a page
 *   left right away isn't asked about.
 */
function suggest(
  state,
  tab,
  automatic = false,
  delayMs = automatic ? lazy.refreshDelayMs : 0
) {
  const { win } = state;
  const asked = state.requests.ask(
    contextKey(tab.linkedBrowser),
    tab,
    async (signal, request) => {
      const browser = tab.linkedBrowser;
      request.skipped = lazy.skipReason(browser, automatic);
      const kind = pageKind(browser);
      const start = ChromeUtils.now();
      let result;
      let count = 0;
      try {
        if (request.skipped) {
          result = "skipped";
          lazy.console.debug("Not asking the model:", request.skipped);
          return [];
        }
        request.flowId = Services.uuid.generateUUID().toString().slice(1, -1);
        const suggestions = await requestSuggestions(tab, signal, request);
        count = suggestions.length;
        result = count ? "suggested" : "empty";
        return suggestions;
      } catch (error) {
        result = signal.aborted ? "aborted" : "error";
        if (!signal.aborted) {
          lazy.console.error("Failed to suggest smart actions:", error);
        }
        throw error;
      } finally {
        if (!request.skipped) {
          request.durationMs = Math.round(ChromeUtils.now() - start);
        }
        lazy.SmartActionsGlean.recordRequest({
          automatic,
          duration_ms: request.durationMs ?? 0,
          ...(request.flowId && { flow_id: request.flowId }),
          page_kind: kind,
          prompt_version: request.promptVersion ?? "",
          result,
          ...(request.skipped && { skip_reason: request.skipped }),
          suggestions: count,
        });
      }
    },
    delayMs
  );
  SmartActionsToolbar.update(win);
  return asked;
}

/**
 * @param {ChromeWindow} win
 * @param {ToolbarAction[]} local
 * @param {Suggestion[]} [suggestions]
 * @returns {Suggestion[]} The suggestions that fit the page's current actions.
 */
function eligibleSuggestions(win, local, suggestions = []) {
  const types = suggestionTypes(win, local);
  const localJump = local.find(action => action.detail)?.detail;
  return suggestions.filter(
    ({ type, detail }) =>
      types.includes(type) &&
      !(type == "jump" && localJump && detail?.trim() == localJump)
  );
}

/**
 * @param {ChromeWindow} win
 * @param {Suggestion[]} suggestions
 * @returns {ToolbarAction[]}
 */
function modelActions(win, suggestions) {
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

/**
 * @param {ToolbarWindow} state
 * @param {?SuggestionRequest} request
 * @returns {ToolbarAction} The button for the current request state.
 */
function requestAction(state, request) {
  const { win } = state;
  const loading = !!request?.loading;
  const pauseDelay = loading
    ? 0
    : lazy.getGenerationBlockedUntil() - Date.now();
  if (pauseDelay > 0) {
    if (pauseTimer === null) {
      pauseTimer = lazy.setTimeout(
        refreshAfterPause,
        Math.min(pauseDelay, 0x7fffffff)
      );
    }
    return {
      l10nId: "suggestions-bar-suggest-paused",
      iconSrc: "chrome://browser/skin/smart-window-simplified.svg",
      disabled: true,
      run: () => {},
    };
  }
  let l10nId = "suggestions-bar-suggest";
  if (loading) {
    l10nId = "suggestions-bar-suggest-loading";
  } else if (request?.error) {
    l10nId = "suggestions-bar-suggest-error";
  } else if (request?.skipped == "sensitive") {
    l10nId = "suggestions-bar-suggest-sensitive";
  } else if (request?.suggestions && !request.skipped) {
    l10nId = "suggestions-bar-suggest-empty";
  }
  return {
    l10nId,
    iconSrc: "chrome://browser/skin/smart-window-simplified.svg",
    run: () => {
      if (!loading) {
        suggest(state, win.gBrowser.selectedTab);
      }
    },
  };
}

/**
 * @param {MozBrowser} browser
 * @returns {string} What the page declares it is, for telemetry.
 */
function pageKind(browser) {
  return pageInfo(browser, redrawWindow).kind ?? "none";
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
  const onClick = event => {
    const action = button.smartAction;
    if (
      event.type == "auxclick" &&
      (event.button != 1 || !action.supportsMiddleClick)
    ) {
      return;
    }
    const buttons = [
      ...button.parentNode.querySelectorAll(":scope > moz-button"),
    ];
    const click = {
      count: buttons.length,
      pageKind: pageKind(doc.defaultView.gBrowser.selectedBrowser),
      position: buttons.indexOf(button) + 1,
    };
    const run = runAction(doc, action, event);
    lazy.SmartActionsGlean.recordClick(action, click, run);
  };
  button.addEventListener("click", onClick);
  button.addEventListener("auxclick", onClick);
  return button;
}

/**
 * @param {ChromeWindow} win
 * @param {MozButton[]} buttons - In focus order.
 */
function focusAvailableAction(win, buttons) {
  const available = buttons.find(button => !button.disabled);
  (available ?? win.gBrowser.selectedBrowser).focus();
}

/**
 * @param {MozButton} button
 * @param {ToolbarAction} action
 */
function updateJourneyPreview(button, action) {
  if (button.smartAction?.previewIcons === action.previewIcons) {
    return;
  }
  if (!action.previewIcons) {
    button.replaceChildren();
    return;
  }

  const doc = button.ownerDocument;
  const preview = doc.createElement("span");
  preview.className = "smart-actions-journey-preview";
  const favicons = createPreviewFavicons(doc, action.previewIcons);
  if (favicons) {
    favicons.ariaHidden = "true";
    preview.append(favicons);
  }
  const title = doc.createElement("span");
  title.className = "smart-actions-journey-title";
  title.textContent = action.label;
  preview.append(title);
  button.label = undefined;
  button.replaceChildren(preview);
}

/** @type {WeakMap<Element, number>} How often each toolbar was drawn. */
const draws = new WeakMap();

/**
 * Updates the buttons in place, so a focused button keeps the focus through a
 * redraw, as when the first suggestion replaces the button asking for them.
 *
 * @param {ChromeWindow} win
 * @param {ToolbarAction[]} [actions] - Omitted to hide.
 * @returns {boolean} Whether this draw was applied.
 */
function render(win, actions) {
  const doc = win.document;
  const toolbar = doc.getElementById(TOOLBAR_ID);
  const draw = (draws.get(toolbar) ?? 0) + 1;
  draws.set(toolbar, draw);
  if (actions === undefined) {
    const hadFocus = toolbar.contains(doc.activeElement);
    toolbar.hidden = true;
    if (hadFocus) {
      win.gBrowser.selectedBrowser.focus();
    }
    return draws.get(toolbar) === draw;
  }
  const buttons = [...toolbar.querySelectorAll(":scope > moz-button")];
  // Creating a window's first moz-button imports its module, which runs
  // pending promise jobs, so a newer draw can run meanwhile and wins.
  const created = Array.from(
    { length: Math.max(0, actions.length - buttons.length) },
    () => createButton(doc)
  );
  if (draws.get(toolbar) !== draw) {
    return false;
  }
  doc.getElementById(OPTIONS_BUTTON_ID).before(...created);
  buttons.push(...created);
  toolbar.hidden = !actions.length;

  const keyOf = action => action.l10nId ?? action.label;
  const focused = buttons.find(button => button.contains(doc.activeElement));
  const focusedKey = focused && keyOf(focused.smartAction);
  actions.forEach((action, index) => {
    const button = buttons[index];
    button.tabIndex = lazy.toolbarKeyNav ? -1 : 0;
    updateJourneyPreview(button, action);
    button.smartAction = action;
    button.iconSrc = action.previewIcons?.length ? undefined : action.iconSrc;
    button.ariaHasPopup = action.popup ?? null;
    button.disabled = !!action.disabled;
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
  if (focused?.disabled) {
    focusAvailableAction(win, [
      ...toolbar.querySelectorAll(":scope > moz-button"),
    ]);
  } else if (hadFocus) {
    focusAvailableAction(win, buttons.slice(0, actions.length).reverse());
  } else if (focused && keyOf(focused.smartAction) != focusedKey) {
    // An action showing up before the focused one, like one from metadata
    // read late, moves it to the next button, and the focus follows it.
    const replacement = [
      ...toolbar.querySelectorAll(":scope > moz-button"),
    ].find(button => keyOf(button.smartAction) == focusedKey);
    replacement?.updateComplete.then(() => {
      if (
        doc.activeElement === focused &&
        keyOf(replacement.smartAction) === focusedKey
      ) {
        replacement.focus();
      }
    });
  }
  return draws.get(toolbar) === draw;
}

export const SmartActionsToolbar = {
  /**
   * @param {ChromeWindow} win
   */
  init(win) {
    lazy.SmartActionsGlean.init();
    if (!observingSidebarStarters) {
      observingSidebarStarters = true;
      Services.obs.addObserver(
        onSidebarStartersChanged,
        "smartwindow-sidebar-starters-changed"
      );
    }
    if (!observingChanges) {
      observingChanges = true;
      Services.prefs.addObserver(CUSTOM_PROMPTS_PREF, forgetSuggestions);
      for (const topic of JOURNEY_TOPICS) {
        Services.obs.addObserver(onJourneysChanged, topic);
      }
    }
    windowStates.set(win, new ToolbarWindow(win));
    addOptions(win.document);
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
   * Adds Suggestions Bar entries when available. The menu removes items tagged
   * with toolbarId before rebuilding.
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
    const enteredPage = page !== state.page || dropped;
    if (enteredPage) {
      state.page = page;
      if (listen) {
        state.requests.dropWaiting(page);
      }
    }
    const request = page ? state.requests.get(page) : null;
    if (enteredPage) {
      state.viewRequest = request;
    }
    // A page left waiting by a pause asks once the pause ends.
    if (
      page &&
      lazy.autoSuggest &&
      (enteredPage
        ? (!request?.suggestions || request.skipped) && !request?.loading
        : request?.skipped == "rate_limited" &&
          lazy.getGenerationBlockedUntil() <= Date.now())
    ) {
      suggest(state, tab, true);
      return;
    }
    if (!page) {
      render(win);
      return;
    }
    const local = shownLocalActions(browser);
    const suggestions = eligibleSuggestions(win, local, request?.suggestions);
    const slots = suggestionCount(local);
    const { bar, sidebar } = splitSuggestions(suggestions, slots);
    const model = lazy.AIWindowUI.sidebarShowsStarters(win)
      ? bar
      : suggestions.slice(0, slots);
    const actions = [
      ...local,
      ...(suggestions.length
        ? modelActions(win, model)
        : [requestAction(state, request)]),
    ];
    if (!render(win, actions)) {
      return;
    }
    lazy.SmartActionsGlean.recordShown(win, page, actions, {
      cached: !!state.viewRequest && request === state.viewRequest,
      pageKind: pageKind(browser),
    });
    if (request?.suggestions && !request.skipped && !request.error) {
      state.publishSidebarAllocation(page, sidebar);
    }
  },

  /**
   * @param {ChromeWindow} win
   * @returns {?{none?: boolean, offersJourneys?: boolean}} Null when the
   *   sidebar shows its own starters. Otherwise it shares the bar's
   *   suggestions, or takes the bar's actions while the bar is hidden, up to
   *   its usual number of starters, or with none shows no starters at all.
   */
  sidebarStarterPlan(win) {
    if (!windowStates.has(win) || !canShow(win)) {
      return null;
    }
    if (!lazy.visible && !lazy.sidebarStarters) {
      return { none: true };
    }
    return {
      offersJourneys: lazy.visible && lazy.showLocalActions && offersJourneys(),
    };
  },

  /**
   * @param {ChromeWindow} win
   * @returns {?("toolbar"|"sidebar"|"never")} Where suggestions show, for the
   *   sidebar menu's Suggestions submenu, or null when they can't show.
   */
  suggestionsMode(win) {
    if (!canShow(win)) {
      return null;
    }
    if (lazy.visible) {
      return "toolbar";
    }
    return lazy.sidebarStarters ? "sidebar" : "never";
  },

  /**
   * @param {"toolbar"|"sidebar"|"never"} mode - Where suggestions show, with
   *   never leaving the sidebar without any conversation starters.
   */
  setSuggestionsMode(mode) {
    Services.prefs.setBoolPref(SIDEBAR_STARTERS_PREF, mode != "never");
    lazy.SmartActionsGlean.setVisible(mode == "toolbar", "sidebar_menu");
  },

  /**
   * @param {ChromeWindow} win
   * @param {MozTabbrowserTab} tab
   * @returns {Promise<object[]>} The sidebar starters for the page, with the
   *   actions they run when picked.
   */
  async startersForSidebar(win, tab) {
    const state = windowStates.get(win);
    const browser = tab.linkedBrowser;
    const page = contextKey(browser);
    if (!state || !page) {
      return [];
    }
    const windowId = browser.innerWindowID;
    state.requests.dropStale();
    const request = state.requests.get(page);
    if (request?.loading) {
      await state.requests.settled(page);
    } else if (!request?.suggestions || request.skipped) {
      // Opening the sidebar asks about the page right away.
      await suggest(state, tab, true, 0);
    }
    if (contextKey(browser) !== page || browser.innerWindowID !== windowId) {
      return [];
    }
    const local = shownLocalActions(browser);
    const suggestions = eligibleSuggestions(
      win,
      local,
      state.requests.get(page)?.suggestions
    );
    // The sidebar renders its own journey starter.
    const actions = lazy.visible
      ? modelActions(
          win,
          splitSuggestions(suggestions, suggestionCount(local)).sidebar
        )
      : chatsFirst([
          ...local.filter(({ type }) => type != "resume"),
          ...modelActions(win, suggestions),
        ]).slice(0, lazy.MAX_SIDEBAR_STARTERS);
    // Only chats, which look like the sidebar's own starters without icons.
    const allChats = actions.every(isChat);
    const { document } = win;
    return Promise.all(
      actions.map(async action => ({
        text:
          action.label ??
          (
            await document.l10n.formatMessages([
              { id: action.l10nId, args: action.l10nArgs },
            ])
          )[0].attributes.find(attribute => attribute.name == "label").value,
        type: "action",
        iconSrc: allChats ? undefined : action.iconSrc,
        popup: action.popup,
        run: () => runAction(document, action),
      }))
    );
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
    const customPrompt = lazy.getCustomPrompt(
      lazy.MODEL_FEATURES.SMART_ACTIONS
    );
    return {
      page: state?.page,
      pageInfo: pageInfo(win.gBrowser.selectedBrowser, redrawWindow),
      actions: [...toolbar.querySelectorAll(":scope > moz-button")].map(
        button => ({
          source: button.smartAction.source,
          type: button.smartAction.suggestion?.type ?? button.smartAction.type,
          label: button.label ?? button.smartAction.label,
        })
      ),
      // A prompt's answer has the suggestions.
      request: request && {
        ...request,
        settings: {
          prompt: customPrompt ? "custom" : "default",
          skipPlaceholders: lazy.skipPlaceholders,
        },
        suggestions: "answer" in request ? undefined : request.suggestions,
      },
      prefs: {
        autoSuggest: lazy.autoSuggest,
        localActions: lazy.showLocalActions,
        actionCount: lazy.actionCount,
        prompt: customPrompt || "default",
      },
    };
  },
};
