/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

/**
 * Asks a chat model what the smart actions toolbar could suggest for a page
 * shown in a Smart Window, and keeps each window's requests by page.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

/**
 * @typedef {object} Suggestion
 * @property {string} type - What kind of action it is, like chat.
 * @property {string} label - Button text.
 * @property {string} [detail] - Extra input for types that need more than
 *   the label, like a monitor condition.
 */

/**
 * @typedef {object} SuggestionRequest
 * @property {boolean} loading - Whether it's still waiting to be sent or for
 *   the answer.
 * @property {Suggestion[]} [suggestions] - The answer.
 * @property {string} [error] - Why the request failed.
 * @property {object} [settings] - What the prompt left out when it was asked.
 * @property {?string} [model] - The chat model asked.
 * @property {?string} [answer] - The model's answer as it came, with any
 *   suggestions that were dropped.
 * @property {number} [durationMs] - How long reading the page and asking
 *   took.
 */

const lazy = XPCOMUtils.declareLazy({
  AuthProvider:
    "moz-src:///browser/components/aiwindow/models/AuthProvider.sys.mjs",
  buildConversation:
    "moz-src:///browser/components/aiwindow/models/PromptLoader.sys.mjs",
  getLocalIsoTime:
    "moz-src:///browser/components/aiwindow/models/ChatUtils.sys.mjs",
  JsonSchema: "resource://gre/modules/JsonSchema.sys.mjs",
  makeJSONSchemaBlob:
    "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  MODEL_FEATURES: "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  parseAndExtractJSON:
    "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  renderPrompt: "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  sanitizeUntrustedContent:
    "moz-src:///browser/components/aiwindow/models/ChatUtils.sys.mjs",
  setTimeout: "resource://gre/modules/Timer.sys.mjs",
  suggestionValidator: () => new lazy.JsonSchema.Validator(SUGGESTION_SCHEMA),
});

/**
 * One suggestion the model answers with, which runs only as one of the types
 * the toolbar can show.
 */
const SUGGESTION_SCHEMA = {
  type: "object",
  properties: {
    type: { type: "string" },
    label: { type: "string" },
    detail: { type: "string" },
  },
  required: ["type", "label"],
};

/**
 * Readers for the placeholders a prompt can use, run in this order. Only the
 * ones the prompt uses are read. {page_text|10000} keeps that many characters,
 * {page_anchors|10} that many #ids the page links to on itself,
 * {page_metadata|4000} that many characters of the JSON-LD and meta tags the
 * page declares and {open_tabs|5} that many tabs. A {#key}...{/key} section is
 * dropped when that value is empty, like {#can_jump}, which is set only when
 * the model can suggest jumps. Page text goes first since it waits for the
 * page to load, so the title read after it is the loaded one.
 *
 * @type {Record<
 *   string,
 *   (
 *     tab: MozTabbrowserTab,
 *     limit: number | undefined,
 *     readPage: (sufficientLength?: number) => Promise<?object>
 *   ) => string | number | Promise<string>
 * >}
 */
const PROMPT_VALUES = {
  page_text: async (tab, limit, readPage) =>
    (await readPage(limit))?.text.slice(0, limit) ?? "",
  page_anchors: async (tab, limit, readPage) => {
    const page = tab.linkedBrowser.currentURI.specIgnoringRef;
    const anchors = new Set();
    for (const href of (await readPage())?.links ?? []) {
      const url = URL.parse(href);
      if (url?.hash.length > 1 && url.href.slice(0, -url.hash.length) == page) {
        anchors.add(url.hash);
      }
    }
    return [...anchors].slice(0, limit).join("\n");
  },
  page_metadata: async (tab, limit) => {
    const metadata = await tab.linkedBrowser.browsingContext.currentWindowGlobal
      ?.getActor("PageExtractor")
      .getStructuredMetadata()
      // Like a page that navigated away, which has nothing to add.
      .catch(() => null);
    if (!metadata) {
      return "";
    }
    const lines = [];
    let length = 0;
    for (const entry of [
      ...metadata.jsonLd.map(block => JSON.stringify(block)),
      // One line each, so a value can't pass for another entry.
      ...metadata.metaTags.map(
        ({ name, value }) => `${name}: ${value.replace(/\s+/g, " ")}`
      ),
    ]) {
      // Whole entries only, so the model never gets half of one.
      if (length + entry.length <= (limit ?? Infinity)) {
        lines.push(entry);
        length += entry.length + 1;
      }
    }
    return lines.join("\n");
  },
  title: tab => lazy.sanitizeUntrustedContent(tab.label),
  url: tab => tab.linkedBrowser.currentURI.specIgnoringRef,
  open_tabs: (tab, limit) =>
    tab.documentGlobal.gBrowser.tabs
      .filter(other => {
        const uri = other.linkedBrowser.currentURI;
        return other != tab && (uri.schemeIs("http") || uri.schemeIs("https"));
      })
      .sort((a, b) => b.lastAccessed - a.lastAccessed)
      .slice(0, limit)
      .map(other => `- ${lazy.sanitizeUntrustedContent(other.label)}`)
      .join("\n"),
  locale: () => Services.locale.appLocale,
  // The local time, like the chat's, and its timezone, which it doesn't say.
  time: () =>
    `${lazy.getLocalIsoTime() ?? ""} ${Intl.DateTimeFormat().resolvedOptions().timeZone}`.trim(),
};

/**
 * Fills in a prompt template for the page shown in a tab and asks the
 * selected chat model for suggestions.
 *
 * @param {MozTabbrowserTab} tab - The tab the page is in, read throughout
 *   even if another is selected meanwhile.
 * @param {string} prompt - The template, with placeholders PROMPT_VALUES
 *   reads.
 * @param {string[]} types - Types the model can suggest.
 * @param {number} count - How many to ask for, as {n}.
 * @param {AbortSignal} signal
 * @param {Set<string>} skipped - Placeholders to leave empty, including can_
 *   ones such as can_watch.
 * @param {SuggestionRequest} request - Gets the model asked and its whole
 *   answer.
 * @returns {Promise<Suggestion[]>}
 */
export async function generateFromPrompt(
  tab,
  prompt,
  types,
  count,
  signal,
  skipped,
  request
) {
  // Limit of each placeholder the prompt uses, if it has one.
  const used = new Map();
  const template = prompt.replace(
    /\{(#?)(\w+)(?:\|(\d+))?\}/g,
    (_match, section, key, limit) => {
      used.set(key, limit ? Number(limit) : used.get(key));
      return `{${section}${key}}`;
    }
  );
  let extraction;
  const readPage = sufficientLength =>
    (extraction ??= tab.linkedBrowser.browsingContext.currentWindowGlobal
      ?.getActor("PageExtractor")
      .getText({
        sufficientLength,
        cleanWhitespace: true,
        removeBoilerplate: true,
        useSimpleText: true,
      }));
  const values = { n: count };
  for (const [key, read] of Object.entries(PROMPT_VALUES)) {
    if (used.has(key)) {
      values[key] = skipped.has(key)
        ? ""
        : await read(tab, used.get(key), readPage);
    }
  }
  // A jump needs a section link or the page text to say where it goes.
  const allowed = types.filter(
    type =>
      !skipped.has(`can_${type}`) &&
      (type != "jump" || values.page_anchors || values.page_text)
  );
  for (const type of allowed) {
    values[`can_${type}`] = true;
  }
  signal.throwIfAborted();
  // TODO: Bug 2092649 - proper prompt feature instead of pref and chat model
  const conversation = await lazy.buildConversation(lazy.MODEL_FEATURES.CHAT);
  request.model = conversation.engine.model;
  conversation.addUserMessage(lazy.renderPrompt(template, values));
  const result = await conversation.run({
    token: await lazy.AuthProvider.getToken(),
    signal,
    inferenceParams: {
      response_format: lazy.makeJSONSchemaBlob("SmartActions", {
        type: "object",
        properties: {
          actions: {
            type: "array",
            items: {
              ...SUGGESTION_SCHEMA,
              properties: {
                ...SUGGESTION_SCHEMA.properties,
                type: { type: "string", enum: allowed },
              },
            },
          },
        },
        required: ["actions"],
      }),
    },
  });
  request.answer = result?.finalOutput ?? null;
  const actions = lazy.parseAndExtractJSON(result, {})?.actions;
  return Array.isArray(actions)
    ? actions.filter(
        action =>
          lazy.suggestionValidator.validate(action).valid &&
          allowed.includes(action.type) &&
          action.label.trim()
      )
    : [];
}

/**
 * A window's requests for suggestions by page, kept for the pages shown last.
 * A request already sent finishes even when another tab is selected, so its
 * answer shows on return.
 */
export class SuggestionRequests {
  /**
   * Requests by page, the least recently shown first, with what a request
   * still waiting for its answer needs: how to cancel it, and once sent, the
   * tab it reads and the document it read there.
   *
   * @type {Map<string, {
   *   request: SuggestionRequest,
   *   controller: ?AbortController,
   *   tab: MozTabbrowserTab,
   *   windowId?: number,
   * }>}
   */
  #entries = new Map();
  #size;
  #onSettled;

  /**
   * @param {() => number} size - How many pages to keep requests for.
   * @param {() => void} onSettled - Called when a request settles.
   */
  constructor(size, onSettled) {
    this.#size = size;
    this.#onSettled = onSettled;
  }

  /**
   * @param {?string} page
   * @returns {?SuggestionRequest} The page's request, now the most recently
   *   shown.
   */
  get(page) {
    const entry = this.#entries.get(page);
    if (!entry) {
      return null;
    }
    this.#entries.delete(page);
    this.#entries.set(page, entry);
    return entry.request;
  }

  /**
   * Asks for the page's suggestions, replacing what it had.
   *
   * @param {string} page
   * @param {MozTabbrowserTab} tab - The tab showing the page.
   * @param {(signal: AbortSignal, request: SuggestionRequest) =>
   *   Promise<Suggestion[]>} ask
   * @param {number} [delayMs] - How long to wait before sending.
   */
  async ask(page, tab, ask, delayMs = 0) {
    this.delete(page);
    /** @type {SuggestionRequest} */
    const request = { loading: true };
    const entry = { request, controller: new AbortController(), tab };
    const { signal } = entry.controller;
    this.#entries.set(page, entry);
    while (this.#entries.size > Math.max(this.#size(), 1)) {
      this.delete(this.#entries.keys().next().value);
    }
    if (delayMs) {
      await new Promise(resolve => lazy.setTimeout(resolve, delayMs));
      if (signal.aborted) {
        return;
      }
    }
    entry.windowId = tab.linkedBrowser.innerWindowID;
    try {
      request.suggestions = await ask(signal, request);
    } catch (error) {
      request.error = String(error);
    }
    if (signal.aborted) {
      return;
    }
    request.loading = false;
    entry.controller = null;
    // A failure in a tab that closed says nothing about the page.
    if (request.error && !tab.isConnected) {
      this.#entries.delete(page);
    }
    this.#onSettled();
  }

  /**
   * Cancels and drops the page's request.
   *
   * @param {?string} page
   */
  delete(page) {
    this.#entries.get(page)?.controller?.abort();
    this.#entries.delete(page);
  }

  /**
   * Drops the requests still waiting to be sent, for pages other than this
   * one, which were left right away.
   *
   * @param {?string} page
   */
  dropWaiting(page) {
    for (const [other, entry] of this.#entries) {
      if (other != page && entry.controller && entry.windowId === undefined) {
        this.delete(other);
      }
    }
  }

  /**
   * Drops the requests reading a page that their tab navigated away from or
   * reloaded since they were sent.
   *
   * @returns {Set<string>} The pages it dropped requests for.
   */
  dropStale() {
    const dropped = new Set();
    for (const [page, { controller, tab, windowId }] of this.#entries) {
      if (
        controller &&
        tab.isConnected &&
        windowId !== undefined &&
        windowId != tab.linkedBrowser.innerWindowID
      ) {
        this.delete(page);
        dropped.add(page);
      }
    }
    return dropped;
  }

  clear() {
    for (const page of [...this.#entries.keys()]) {
      this.delete(page);
    }
  }
}
