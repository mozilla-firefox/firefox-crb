/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

/**
 * Records the smart actions toolbar's telemetry, naming actions without what
 * a model's suggestion says.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const VISIBLE_PREF = "browser.smartwindow.actionsToolbar.visible";

/**
 * @import { Suggestion, SuggestionRequest } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsSuggestions.sys.mjs"
 * @import { ToolbarAction } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsCatalog.sys.mjs"
 */

const lazy = XPCOMUtils.declareLazy({
  CryptoUtils: "moz-src:///services/crypto/modules/utils.sys.mjs",
  autoSuggest: {
    pref: "browser.smartwindow.actionsToolbar.autoSuggest",
    onUpdate: () => SmartActionsGlean.updateSettings(),
  },
  enabled: {
    pref: "browser.smartwindow.actionsToolbar.enabled",
    onUpdate: () => SmartActionsGlean.updateSettings(),
  },
  visible: {
    pref: VISIBLE_PREF,
    onUpdate: () => {
      SmartActionsGlean.updateSettings();
      Glean.smartWindow.actionsToolbarVisibility.record({
        source: settingSource ?? "other",
        visible: lazy.visible,
      });
    },
  },
});

/**
 * The ids of the buttons last recorded as shown in each window, with its
 * page.
 *
 * @type {WeakMap<ChromeWindow, string>}
 */
const recordedShown = new WeakMap();
let initialized = false;
// Where the toolbar is changing the visible pref from, which notifies its
// observers before setBoolPref returns.
let settingSource = null;

/**
 * @param {string} label
 * @returns {string} The first 4 hex digits of the SHA-256 of the trimmed,
 *   lowercased label, which counts common suggestions without recording what
 *   they say.
 */
function labelHash(label) {
  return lazy.CryptoUtils.sha256(label.trim().toLowerCase()).slice(0, 4);
}

/**
 * @param {ToolbarAction} action
 * @returns {{id: string, source: string, type: string}} How telemetry names
 *   the action: a local action and the button asking for suggestions by their
 *   Fluent id, a model's suggestion by a hash of its label.
 */
function describeAction(action) {
  if (action.source == "model") {
    return {
      id: labelHash(action.suggestion.label),
      source: "model",
      type: action.suggestion.type,
    };
  }
  if (!action.source) {
    return { id: action.l10nId, source: "suggest", type: "suggest" };
  }
  return {
    id: action.l10nId,
    source: "local",
    type: action.type ?? action.l10nId.replace("suggestions-bar-", ""),
  };
}

export const SmartActionsGlean = {
  /**
   * Sets the metrics describing the toolbar's settings, once per session.
   */
  init() {
    if (initialized) {
      return;
    }
    initialized = true;
    this.updateSettings();
  },

  updateSettings() {
    Glean.smartWindow.actionsToolbarAutoSuggest.set(lazy.autoSuggest);
    Glean.smartWindow.actionsToolbarEnabled.set(lazy.enabled);
    Glean.smartWindow.actionsToolbarVisible.set(lazy.visible);
  },

  /**
   * @param {SuggestionRequest} request
   * @param {object} options
   * @param {boolean} options.aborted - Whether cancellation interrupted the request.
   * @param {boolean} options.automatic - Whether the request began without a click.
   * @param {string} options.pageKind - The page kind when the request began.
   * @param {Suggestion[]} [options.suggestions] - The accepted suggestions, if answered.
   */
  recordRequest(request, { aborted, automatic, pageKind, suggestions }) {
    let result;
    if (request.skipped) {
      result = "skipped";
    } else if (suggestions) {
      result = suggestions.length ? "suggested" : "empty";
    } else {
      result = aborted ? "aborted" : "error";
    }
    Glean.smartWindow.actionsToolbarRequest.record({
      automatic,
      duration_ms: request.durationMs ?? 0,
      ...(request.flowId && { flow_id: request.flowId }),
      page_kind: pageKind,
      prompt_version: request.promptVersion ?? "",
      result,
      ...(request.skipped && { skip_reason: request.skipped }),
      suggestions: suggestions?.length ?? 0,
    });
  },

  /**
   * Records the buttons shown for a window's page when they differ from the
   * ones last recorded, leaving out the button waiting for an answer.
   *
   * @param {ChromeWindow} win
   * @param {string} page - What the actions are for.
   * @param {ToolbarAction[]} actions
   * @param {object} options
   * @param {boolean} options.cached - Whether the page's request was made on
   *   an earlier view of it.
   * @param {string} options.pageKind - What the page declares it is.
   */
  recordShown(win, page, actions, { cached, pageKind }) {
    if (
      !actions.length ||
      actions.some(({ l10nId }) => l10nId == "suggestions-bar-suggest-loading")
    ) {
      return;
    }
    const described = actions.map(describeAction);
    const ids = described.map(({ id }) => id).join(",");
    const key = `${page} ${ids}`;
    if (recordedShown.get(win) == key) {
      return;
    }
    recordedShown.set(win, key);
    Glean.smartWindow.actionsToolbarShown.record({
      cached: cached && described.some(({ source }) => source == "model"),
      count: actions.length,
      ids,
      page_kind: pageKind,
      sources: described.map(({ source }) => source).join(","),
      types: described.map(({ type }) => type).join(","),
    });
  },

  /**
   * Records a click, once a chat it starts has an id.
   *
   * @param {ToolbarAction} action - What was clicked.
   * @param {object} click
   * @param {number} click.count - How many buttons show.
   * @param {string} click.pageKind - What the page declares it is.
   * @param {number} click.position - The button's position, from 1.
   * @param {?Promise<?string|void>} run - The action running, when the click
   *   ran it.
   */
  async recordClick(action, { count, pageKind, position }, run) {
    const extra = {
      ...describeAction(action),
      count,
      page_kind: pageKind,
      position,
    };
    const chatId = extra.type == "chat" && (await run?.catch(() => null));
    if (chatId) {
      extra.chat_id = chatId;
    }
    Glean.smartWindow.actionsToolbarClick.record(extra);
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
