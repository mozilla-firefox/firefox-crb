/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Records the smart actions toolbar's telemetry.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const PREFS = "browser.smartwindow.actionsToolbar.";
const VISIBLE_PREF = `${PREFS}visible`;
// The settings that change what people see, by their metric or label.
const LISTS = {
  actionsToolbarBlockedActions: "blockedActions",
  actionsToolbarBlockedKinds: "blockedKinds",
  actionsToolbarDisabledActions: "disabledActions",
  actionsToolbarModelTypes: "modelTypes",
};
const SWITCHES = {
  auto_suggest: "autoSuggest",
  continue_chat: "continueChat",
  enabled: "enabled",
  experimental: "experimental",
  experimental_menu: "experimentalMenu",
  local_actions: "localActions",
  move_chats_to_sidebar: "moveChatsToSidebar",
  open_search_in_tab: "openSearchInTab",
  sidebar_menu: "sidebarMenu",
  visible: "visible",
};

/**
 * @import { Suggestion, SuggestionRequest } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs"
 * @import { ToolbarAction } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsCatalog.sys.mjs"
 */

const lazy = XPCOMUtils.declareLazy({
  CryptoUtils: "moz-src:///services/crypto/modules/utils.sys.mjs",
  errorPlace: "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  knownPageKind:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs",
  openAIEngine:
    "moz-src:///browser/components/aiwindow/models/openAIEngine.sys.mjs",
  parsePrefList:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs",
  visible: {
    pref: VISIBLE_PREF,
    onUpdate: () =>
      Glean.smartWindow.actionsToolbarVisibility.record({
        source: settingSource ?? "other",
        visible: lazy.visible,
      }),
  },
});

/**
 * The buttons last recorded as shown on each of a window's surfaces, with the
 * page view they were for, when, and a promise for once they're recorded.
 *
 * @type {WeakMap<ChromeWindow, Record<string, {at: number, done: Promise<void>, names: string[], view: object}>>}
 */
const recordedShown = new WeakMap();
// The action types whose run resolves to extra keys for the click.
const RUN_RESULTS = new Set(["chat", "group", "jump", "search"]);
// Where the toolbar is changing the visible pref from, which notifies its
// observers before setBoolPref returns.
let settingSource = null;

/**
 * @param {Error} error
 * @returns {string} The kind of failure, as memories generation records it.
 */
function errorType(error) {
  // PromptLoader's reason, for a prompt or model config that Remote Settings
  // doesn't have.
  if (error?.clientReason) {
    return "prompt_unavailable";
  }
  if (lazy.openAIEngine.is429Error(error)) {
    return "rate_limited";
  }
  if (lazy.openAIEngine.isRetryableError(error)) {
    return "transient";
  }
  if (
    typeof error?.status == "number" ||
    /\d{3} status code/.test(error?.message ?? "")
  ) {
    return "server_rejected";
  }
  return "firefox_internal";
}

/**
 * @param {ToolbarAction} action
 * @returns {string} What tells it from the others shown with it.
 */
function actionName({ l10nId, label }) {
  return l10nId ?? label;
}

/**
 * @param {ToolbarAction} action
 * @returns {object} The extra keys naming the action.
 */
function describeAction(action) {
  if (action.source == "model") {
    const label = action.suggestion.label.trim().toLowerCase();
    return {
      id: lazy.CryptoUtils.sha256(label).slice(0, 4),
      source: "model",
      type: action.suggestion.type,
    };
  }
  if (!action.source) {
    return {
      id: action.l10nId,
      source: "suggest",
      type: "suggest",
    };
  }
  return {
    id: action.l10nId,
    source: "local",
    type: action.type,
  };
}

/**
 * @param {ChromeWindow} win
 * @param {Element[]} buttons - The toolbar's moz-buttons.
 * @param {string[]} names - What each was drawn for, as from actionName.
 * @returns {Promise<?number>} How many show only a part of their label, or null
 *   when they're redrawn for others, hidden or closed before they're laid out.
 */
async function countCutOff(win, buttons, names) {
  await Promise.all(buttons.map(button => button.updateComplete));
  return win.promiseDocumentFlushed(() => {
    const labels = buttons.map(
      button =>
        button.querySelector(".smart-actions-journey-title") ??
        button.shadowRoot.querySelector("[part=moz-button-label]")
    );
    // A label can shrink to nothing. It's inline until its styles load.
    return labels.every(
      (label, i) =>
        buttons[i].getClientRects().length &&
        actionName(buttons[i].smartAction) == names[i] &&
        win.getComputedStyle(label).display != "inline"
    )
      ? labels.filter(label => label.scrollWidth > label.clientWidth).length
      : null;
  });
}

let observingSettings = false;

function updateSettings() {
  const metrics = Glean.smartWindow;
  for (const [metric, pref] of Object.entries(LISTS)) {
    const list = Services.prefs.getStringPref(PREFS + pref, "");
    metrics[metric].set([...lazy.parsePrefList(list)]);
  }
  for (const [label, pref] of Object.entries(SWITCHES)) {
    metrics.actionsToolbarSettings[label].set(
      Services.prefs.getBoolPref(PREFS + pref, false)
    );
  }
}

export const SmartActionsGlean = {
  /**
   * Records the settings, now and whenever one changes.
   */
  observeSettings() {
    // Read for its onUpdate, which observes the pref once read.
    lazy.visible;
    if (!observingSettings) {
      observingSettings = true;
      Services.prefs.addObserver(PREFS, updateSettings);
      updateSettings();
    }
  },

  /**
   * @param {SuggestionRequest} request
   * @param {object} options
   * @param {boolean} options.aborted - Whether cancellation interrupted the request.
   * @param {boolean} options.automatic - Whether the request began without a click.
   * @param {Error} [options.error] - What the request failed with, if it did.
   * @param {Suggestion[]} [options.suggestions] - The accepted suggestions, if answered.
   */
  recordRequest(request, { aborted, automatic, error, suggestions }) {
    let result;
    if (request.skipped) {
      result = "skipped";
    } else if (suggestions) {
      result = suggestions.length ? "suggested" : "empty";
    } else {
      result = aborted ? "aborted" : "error";
    }
    const failed = result == "error";
    const { filename, lineno } = failed ? lazy.errorPlace(error) : {};
    Glean.smartWindow.actionsToolbarRequest.record({
      answered: request.answered,
      automatic,
      duration_ms: request.durationMs ?? 0,
      error: failed ? error?.name : null,
      error_type: failed ? errorType(error) : null,
      failed_step: failed ? request.step : null,
      filename,
      flow_id: request.flowId,
      lineno,
      page_kind: request.pageKind ?? "none",
      prompt_version: request.promptVersion ?? "",
      result,
      skip_reason: request.skipped,
      suggestions: suggestions?.length ?? 0,
    });
  },

  /**
   * Records the buttons shown in a view of a page when they differ from the
   * ones last recorded there in that view, leaving out the button waiting for
   * an answer.
   *
   * @param {ChromeWindow} win
   * @param {object} view - The view of the page the actions are for, the same
   *   object until the user leaves it or suggestions start over.
   * @param {ToolbarAction[]} actions
   * @param {object} options
   * @param {Element[]} [options.buttons] - The bar's buttons, just drawn.
   * @param {boolean} options.cached - Whether the page's request was made on
   *   an earlier view of it.
   * @param {"bar"|"sidebar"} [options.surface] - Where they show.
   */
  async recordShown(win, view, actions, { buttons, cached, surface = "bar" }) {
    if (
      !actions.length ||
      actions.some(({ l10nId }) => l10nId == "smart-actions-suggest-loading")
    ) {
      return;
    }
    const names = actions.map(actionName);
    if (!recordedShown.has(win)) {
      recordedShown.set(win, {});
    }
    const recorded = recordedShown.get(win);
    const last = recorded[surface];
    const samePage = last?.view === view;
    if (samePage && last.names.join() == names.join()) {
      return;
    }
    const done = Promise.withResolvers();
    recorded[surface] = {
      at: ChromeUtils.now(),
      done: done.promise,
      names,
      view,
    };
    const described = actions.map(describeAction);
    const flowId = actions.find(({ source }) => source == "model")?.telemetry
      .flow_id;
    const extra = {
      cached: cached && described.some(({ source }) => source == "model"),
      count: actions.length,
      flow_id: flowId,
      ids: described.map(({ id }) => id).join(","),
      lengths:
        flowId &&
        actions.map(({ suggestion }) => suggestion?.label.length).join(","),
      page_kind: lazy.knownPageKind(win.gBrowser.selectedBrowser),
      same_page: samePage,
      sources: described.map(({ source }) => source).join(","),
      surface,
      types: described.map(({ type }) => type).join(","),
    };
    if (buttons) {
      extra.cut_off = await countCutOff(win, buttons, names).catch(() => null);
    }
    Glean.smartWindow.actionsToolbarShown.record(extra);
    done.resolve();
  },

  /**
   * Records a click, once a chat, group, jump or search it runs says how it went.
   *
   * @param {ToolbarAction} action - What was clicked.
   * @param {object} click
   * @param {number} [click.count] - How many buttons show. Otherwise, it and
   *   the position are from the ones last recorded there.
   * @param {"keyboard"|"pointer"} [click.input] - How it was clicked, when
   *   known.
   * @param {number} [click.position] - The button's position, from 1.
   * @param {"bar"|"sidebar"} click.surface - Where it was clicked.
   * @param {ChromeWindow} click.win - The window it was clicked in.
   * @param {?Promise<?object|void>} [run] - The action running, when the
   *   click ran it.
   */
  async recordClick(action, { count, input, position, surface, win }, run) {
    const shown = recordedShown.get(win)?.[surface];
    const extra = {
      ...describeAction(action),
      ...action.telemetry,
      count: count ?? shown?.names.length,
      input,
      length: action.suggestion?.label.length,
      page_kind: lazy.knownPageKind(win.gBrowser.selectedBrowser),
      position:
        position ?? (shown && shown.names.indexOf(actionName(action)) + 1),
      shown_ms: shown && Math.round(ChromeUtils.now() - shown.at),
      surface,
    };
    // The others resolve only once they finish, like a Smart Page made.
    if (RUN_RESULTS.has(extra.type)) {
      Object.assign(extra, await run?.catch(() => null));
    }
    await shown?.done;
    Glean.smartWindow.actionsToolbarClick.record(extra);
  },

  /**
   * Records that what a click started failed, apart from the click since most
   * actions take a while.
   *
   * @param {ToolbarAction} action - What was clicked.
   * @param {unknown} error - What it failed with.
   * @param {"bar"|"sidebar"} surface - Where it was clicked.
   */
  recordClickFailed(action, error, surface) {
    const { source, type } = describeAction(action);
    Glean.smartWindow.actionsToolbarClickFailed.record({
      error: error?.name,
      ...lazy.errorPlace(error),
      source,
      surface,
      type,
    });
  },

  /**
   * @param {XULElement} item - The chosen menu item.
   * @param {string} menu - Which menu, as in actions_toolbar_menu_shown.
   */
  recordMenuCommand(item, menu) {
    const { l10nId, placeholder } = item.dataset;
    const type = item.getAttribute("type");
    Glean.smartWindow.actionsToolbarMenuCommand.record({
      ...((type == "checkbox" || type == "radio") && {
        checked: item.hasAttribute("checked"),
      }),
      id: l10nId ?? `placeholder:${placeholder}`,
      menu,
    });
  },

  /**
   * @param {string} menu - options_button, context or toolbar_menu.
   * @param {object} options
   * @param {boolean} options.experimental - Whether it has experimental items.
   * @param {?ToolbarAction} [options.on] - The action of the button it was
   *   opened on.
   */
  recordMenuShown(menu, { experimental, on }) {
    Glean.smartWindow.actionsToolbarMenuShown.record({
      button: on ? describeAction(on).source : "none",
      experimental,
      menu,
    });
  },

  /**
   * Sets whether the toolbar always shows, from one of its own controls.
   *
   * @param {boolean} visible
   * @param {string} source - Which control, like toolbar_menu, recorded in
   *   actions_toolbar_visibility.
   */
  setVisible(visible, source) {
    settingSource = source;
    try {
      Services.prefs.setBoolPref(VISIBLE_PREF, visible);
    } finally {
      settingSource = null;
    }
  },
};
