/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

/**
 * Toolbar of actions for the http(s) page shown in a Smart Window. A button
 * asks the model for suggestions, which reads the page.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const TOOLBAR_ID = "smart-actions-toolbar";

/**
 * @typedef {object} Suggestion
 * @property {string} type - Key of ACTION_TYPES.
 * @property {string} label - Button text.
 * @property {string} [detail] - Extra input for types that need more than
 *   the label, like a monitor condition.
 */

/**
 * @typedef {object} ToolbarAction
 * @property {string} [label] - Button text from a model.
 * @property {string} [l10nId] - Fluent id giving the button its label and
 *   tooltip, used instead of label.
 * @property {string} iconSrc - Icon shown before the label.
 * @property {() => ?Promise<void>} run - Called on click, and not again until
 *   a returned promise settles.
 */

/**
 * @typedef {object} SuggestionRequest
 * @property {Suggestion[]} [suggestions] - Absent when the request failed.
 * @property {string} [error] - Why the request failed.
 */

const lazy = XPCOMUtils.declareLazy({
  AIWindow:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindow.sys.mjs",
  AIWindowUI:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindowUI.sys.mjs",
  AuthProvider:
    "moz-src:///browser/components/aiwindow/models/AuthProvider.sys.mjs",
  buildConversation:
    "moz-src:///browser/components/aiwindow/models/PromptLoader.sys.mjs",
  generateConversationStartersSidebar:
    "moz-src:///browser/components/aiwindow/models/ConversationSuggestions.sys.mjs",
  JsonSchema: "resource://gre/modules/JsonSchema.sys.mjs",
  makeJSONSchemaBlob:
    "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  MODEL_FEATURES: "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  parseAndExtractJSON:
    "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  renderPrompt: "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  sanitizeUntrustedContent:
    "moz-src:///browser/components/aiwindow/models/ChatUtils.sys.mjs",
  console: () =>
    console.createInstance({
      logModule: "SmartActionsToolbar",
      maxLogLevelPref: "browser.smartwindow.actionsToolbar.logLevel",
    }),
  suggestionValidator: () => new lazy.JsonSchema.Validator(SUGGESTION_SCHEMA),
  actionCount: { pref: "browser.smartwindow.actionsToolbar.actionCount" },
  // Instead of waiting for a click, which sends each new page to the model.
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
  },
});

/** @type {WeakMap<ChromeWindow, object>} */
const windowStates = new WeakMap();

/**
 * Drops every window's suggestions, for a change to what asking would send.
 */
function forgetSuggestions() {
  for (const win of ChromeUtils.nondeterministicGetWeakMapKeys(windowStates)) {
    const state = windowStates.get(win);
    state.requests.clear();
    // So update treats the page as new and asks again if it would.
    state.page = null;
  }
  SmartActionsToolbar.updateAll();
}

/**
 * Actions whose run hasn't settled, which a click doesn't run again.
 *
 * @type {WeakSet<ToolbarAction>}
 */
const runningActions = new WeakSet();

/**
 * Builds the toolbar action for each type of suggestion. Types that can run
 * their label ignore the detail, so a generated detail can't make a button do
 * something other than what it says.
 *
 * @type {Record<
 *   string,
 *   (win: ChromeWindow, label: string, detail: string) => ToolbarAction
 * >}
 */
const ACTION_TYPES = {
  chat: chatAction,
  jump: jumpAction,
  search: searchAction,
};

/**
 * @param {ChromeWindow} win
 * @param {string} label - Button text, also the message sent.
 * @returns {ToolbarAction} Starts a sidebar chat about this page.
 */
function chatAction(win, label) {
  const url = win.gBrowser.currentURI.spec;
  return {
    label,
    iconSrc: "chrome://browser/content/aiwindow/assets/ask-icon.svg",
    run: () =>
      lazy.AIWindowUI.submitToNewSidebarChat(win, {
        text: label,
        submitType: "toolbar",
        contextMentions: [
          { type: "currentTab", url, label: win.gBrowser.selectedTab.label },
        ],
        contextPageUrl: URL.parse(url),
      }),
  };
}

/**
 * @param {ChromeWindow} win
 * @param {string} label - Button text.
 * @param {string} text - The #id of a section the page links to, or text on
 *   the page to scroll to and highlight.
 * @returns {ToolbarAction} Scrolls to that part of the page.
 */
function jumpAction(win, label, text) {
  const fragment = text.startsWith("#")
    ? text
    : `#:~:text=${encodeURIComponent(text.replace(/\s+/g, " ")).replace(/-/g, "%2D")}`;
  return {
    label,
    iconSrc: "chrome://global/skin/icons/arrow-down.svg",
    run: () => {
      const browser = win.gBrowser.selectedBrowser;
      browser.loadURI(
        Services.io.newURI(win.gBrowser.currentURI.specIgnoringRef + fragment),
        { triggeringPrincipal: browser.contentPrincipal }
      );
    },
  };
}

/**
 * @param {ChromeWindow} win
 * @param {string} label - Button text, also the search terms.
 * @returns {ToolbarAction} Searches with the default engine.
 */
function searchAction(win, label) {
  return {
    label,
    iconSrc: "chrome://global/skin/icons/search-glass.svg",
    // TODO: Bug 2092650 - proper search access point instead of the assistant
    run: () => lazy.AIWindow.performSearch(label, win),
  };
}

/**
 * Readers for the placeholders a prompt can use, run in this order. Only the
 * ones the prompt uses are read. {page_text|10000} keeps that many characters,
 * {page_anchors|10} that many #ids the page links to on itself and
 * {open_tabs|5} that many tabs. A {#key}...{/key} section is dropped when that
 * value is empty. Page text goes first since it waits for the page to load, so
 * the title read after it is the loaded one.
 *
 * @type {Record<
 *   string,
 *   (
 *     win: ChromeWindow,
 *     limit: number | undefined,
 *     readPage: (sufficientLength?: number) => Promise<?object>
 *   ) => string | number | Promise<string>
 * >}
 */
const PROMPT_VALUES = {
  page_text: async (win, limit, readPage) =>
    (await readPage(limit))?.text.slice(0, limit) ?? "",
  page_anchors: async (win, limit, readPage) => {
    const page = win.gBrowser.currentURI.specIgnoringRef;
    const anchors = new Set();
    for (const href of (await readPage())?.links ?? []) {
      const url = URL.parse(href);
      if (url?.hash.length > 1 && url.href.slice(0, -url.hash.length) == page) {
        anchors.add(url.hash);
      }
    }
    return [...anchors].slice(0, limit).join("\n");
  },
  title: win => lazy.sanitizeUntrustedContent(win.gBrowser.selectedTab.label),
  url: win => win.gBrowser.currentURI.specIgnoringRef,
  open_tabs: (win, limit) =>
    win.gBrowser.tabs
      .filter(tab => {
        const uri = tab.linkedBrowser.currentURI;
        return !tab.selected && (uri.schemeIs("http") || uri.schemeIs("https"));
      })
      .sort((a, b) => b.lastAccessed - a.lastAccessed)
      .slice(0, limit)
      .map(tab => `- ${lazy.sanitizeUntrustedContent(tab.label)}`)
      .join("\n"),
  n: () => lazy.actionCount,
  locale: () => Services.locale.appLocaleAsBCP47,
  date: () => new Date().toISOString().slice(0, 10),
};

/**
 * @param {ChromeWindow} win
 * @returns {boolean} Whether the toolbar can show in this window, so whether
 *   it needs to follow navigation. Consent is checked per page instead, since
 *   granting it doesn't call update.
 */
function isActive(win) {
  return (
    lazy.enabled &&
    lazy.AIWindow.isAIWindowEnabled() &&
    lazy.AIWindow.isAIWindowActive(win)
  );
}

/**
 * @param {ChromeWindow} win
 * @returns {?string} What the actions depend on, or null when the page can't
 *   have any. Fragment changes keep the same actions.
 */
function contextKey(win) {
  const uri = win.gBrowser.currentURI;
  if (
    !lazy.AIWindow.isEnabled ||
    (!uri.schemeIs("http") && !uri.schemeIs("https"))
  ) {
    return null;
  }
  return uri.specIgnoringRef;
}

/**
 * One suggestion the model answers with, which runs only as one of
 * ACTION_TYPES.
 */
const SUGGESTION_SCHEMA = {
  type: "object",
  properties: {
    type: { type: "string", enum: Object.keys(ACTION_TYPES) },
    label: { type: "string" },
    detail: { type: "string" },
  },
  required: ["type", "label"],
};

/**
 * @param {ChromeWindow} win
 * @param {AbortSignal} signal
 * @returns {Promise<Suggestion[]>}
 */
async function generateFromPrompt(win, signal) {
  // Limit of each placeholder the prompt uses, if it has one.
  const used = new Map();
  const template = lazy.prompt.replace(
    /\{(#?)(\w+)(?:\|(\d+))?\}/g,
    (_match, section, key, limit) => {
      used.set(key, limit ? Number(limit) : used.get(key));
      return `{${section}${key}}`;
    }
  );
  let extraction;
  const readPage = sufficientLength =>
    (extraction ??=
      win.gBrowser.selectedBrowser.browsingContext.currentWindowGlobal
        ?.getActor("PageExtractor")
        .getText({
          sufficientLength,
          cleanWhitespace: true,
          removeBoilerplate: true,
          useSimpleText: true,
        }));
  const values = {};
  for (const [key, read] of Object.entries(PROMPT_VALUES)) {
    if (used.has(key)) {
      values[key] = await read(win, used.get(key), readPage);
    }
  }
  signal.throwIfAborted();
  // TODO: Bug 2092649 - proper prompt feature instead of pref and chat model
  const conversation = await lazy.buildConversation(lazy.MODEL_FEATURES.CHAT);
  conversation.addUserMessage(lazy.renderPrompt(template, values));
  const result = await conversation.run({
    token: await lazy.AuthProvider.getToken(),
    signal,
    inferenceParams: {
      response_format: lazy.makeJSONSchemaBlob("SmartActions", {
        type: "object",
        properties: { actions: { type: "array", items: SUGGESTION_SCHEMA } },
        required: ["actions"],
      }),
    },
  });
  const actions = lazy.parseAndExtractJSON(result, {})?.actions;
  return Array.isArray(actions)
    ? actions.filter(
        action =>
          lazy.suggestionValidator.validate(action).valid && action.label.trim()
      )
    : [];
}

/**
 * @param {ChromeWindow} win
 * @param {AbortSignal} signal
 * @returns {Promise<Suggestion[]>}
 */
async function requestSuggestions(win, signal) {
  const suggestions = lazy.prompt
    ? await generateFromPrompt(win, signal)
    : (
        await lazy.generateConversationStartersSidebar(
          [
            {
              title: win.gBrowser.selectedTab.label,
              url: win.gBrowser.currentURI.spec,
            },
          ],
          lazy.actionCount,
          false,
          null,
          signal
        )
      ).map(({ text, type }) => ({ type, label: text }));
  return suggestions;
}

/**
 * Asks the model for suggestions, which reads the page.
 *
 * @param {ChromeWindow} win
 * @param {object} state
 * @param {number} [delayMs] - How long to wait before asking.
 */
async function suggest(win, state, delayMs = 0) {
  const { page } = state;
  state.controller = new AbortController();
  const { signal } = state.controller;
  state.loadingPage = page;
  SmartActionsToolbar.update(win);
  if (delayMs) {
    await new Promise(resolve => win.setTimeout(resolve, delayMs));
    if (signal.aborted) {
      return;
    }
  }
  /** @type {SuggestionRequest} */
  const request = {};
  try {
    request.suggestions = await requestSuggestions(win, signal);
  } catch (error) {
    if (!signal.aborted) {
      lazy.console.error("Failed to suggest smart actions:", error);
    }
    request.error = String(error);
  }
  if (signal.aborted) {
    return;
  }
  state.loadingPage = null;
  // Kept after a failure too, so the button offers to ask again.
  state.requests.delete(page);
  state.requests.set(page, request);
  if (state.requests.size > lazy.suggestionCache) {
    state.requests.delete(state.requests.keys().next().value);
  }
  SmartActionsToolbar.update(win);
}

/**
 * @param {ChromeWindow} win
 * @param {object} state
 * @returns {ToolbarAction[]} The suggestions for the page, or the button
 *   asking for them, which stays in place while they load and asks again
 *   after a failure or an answer without any.
 */
function suggestionActions(win, state) {
  const request = state.requests.get(state.page);
  const suggestions = request?.suggestions;
  if (suggestions?.length) {
    // Built for the page shown now, so the title has had time to load.
    return suggestions.map(({ type, label, detail }) =>
      ACTION_TYPES[type](win, label, detail?.trim() || label)
    );
  }
  const loading = state.loadingPage == state.page;
  let l10nId = "smart-actions-suggest";
  if (loading) {
    l10nId = "smart-actions-suggest-loading";
  } else if (request?.error) {
    l10nId = "smart-actions-suggest-error";
  } else if (suggestions) {
    l10nId = "smart-actions-suggest-empty";
  }
  return [
    {
      l10nId,
      iconSrc: "chrome://browser/skin/smart-window-simplified.svg",
      run: () => {
        if (!loading) {
          suggest(win, state);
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
    if (runningActions.has(action)) {
      return;
    }
    runningActions.add(action);
    try {
      await action.run();
    } finally {
      runningActions.delete(action);
    }
  });
  return button;
}

/**
 * Updates the buttons in place, so a redraw keeps the focus and the labels,
 * and the button in the same place, like the first suggestion after asking
 * for them, stays focused.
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
    doc.l10n.setAttributes(toolbar, "smart-actions-toolbar");
    doc.getElementById("nav-bar").after(toolbar);
  }
  toolbar.hidden = !actions.length;

  const buttons = [...toolbar.children];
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
    (toolbar.lastElementChild ?? win.gBrowser.selectedBrowser).focus();
  }
}

export const SmartActionsToolbar = {
  /**
   * @param {ChromeWindow} win
   */
  init(win) {
    windowStates.set(win, {
      controller: null,
      listening: false,
      // The page the actions are for, or null when it can't have any.
      page: null,
      // Tabbrowser also sends onLocationChange on tab switches.
      progressListener: { onLocationChange: () => this.update(win) },
      /**
       * The last request for suggestions for each page, oldest first.
       *
       * @type {Map<string, SuggestionRequest>}
       */
      requests: new Map(),
      loadingPage: null,
    });
    this.update(win);
  },

  /**
   * @param {ChromeWindow} win
   */
  uninit(win) {
    const state = windowStates.get(win);
    if (!state) {
      return;
    }
    state.controller?.abort();
    if (state.listening) {
      win.gBrowser.removeProgressListener(state.progressListener);
    }
    windowStates.delete(win);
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
    const listen = isActive(win);
    if (listen !== state.listening) {
      state.listening = listen;
      if (listen) {
        win.gBrowser.addProgressListener(state.progressListener);
      } else {
        win.gBrowser.removeProgressListener(state.progressListener);
      }
    }
    const page = listen ? contextKey(win) : null;
    if (page !== state.page) {
      state.page = page;
      state.controller?.abort();
      state.loadingPage = null;
      if (page && lazy.autoSuggest && !state.requests.get(page)?.suggestions) {
        suggest(win, state, lazy.refreshDelayMs);
        return;
      }
    }
    if (!page) {
      const toolbar = win.document.getElementById(TOOLBAR_ID);
      if (toolbar?.contains(win.document.activeElement)) {
        win.gBrowser.selectedBrowser.focus();
      }
      if (toolbar) {
        toolbar.hidden = true;
      }
      return;
    }
    render(win, suggestionActions(win, state).slice(0, lazy.actionCount));
  },
};
