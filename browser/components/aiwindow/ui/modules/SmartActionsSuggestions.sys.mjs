/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

/**
 * Asks a model for suggested actions and caches each window's requests by page.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";
import { readStructuredMetadata } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs";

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
 * @property {?string} [model] - The model asked.
 * @property {string} [promptVersion] - The Remote Settings prompt version, if any.
 * @property {?string} [answer] - The model's answer as it came, with any
 *   suggestions that were dropped.
 * @property {number} [durationMs] - How long reading the page and asking
 *   took.
 * @property {?("rate_limited"|"sensitive")} [skipped] - Why the model wasn't
 *   asked.
 * @property {string} [flowId] - Joins the request to its
 *   firefox_ai_runtime engine_run telemetry.
 */

const lazy = XPCOMUtils.declareLazy({
  AuthProvider:
    "moz-src:///browser/components/aiwindow/models/AuthProvider.sys.mjs",
  buildConversation:
    "moz-src:///browser/components/aiwindow/models/PromptLoader.sys.mjs",
  clearTimeout: "resource://gre/modules/Timer.sys.mjs",
  getLocalIsoTime:
    "moz-src:///browser/components/aiwindow/models/ChatUtils.sys.mjs",
  isGenerationRateLimited:
    "moz-src:///browser/components/aiwindow/models/ConversationSuggestions.sys.mjs",
  JsonSchema: "resource://gre/modules/JsonSchema.sys.mjs",
  loadPrompt:
    "moz-src:///browser/components/aiwindow/models/PromptLoader.sys.mjs",
  makeJSONSchemaBlob:
    "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  MODEL_FEATURES: "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  parseAndExtractJSON:
    "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  renderPrompt: "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  sanitizeUntrustedContent:
    "moz-src:///browser/components/aiwindow/models/ChatUtils.sys.mjs",
  SensitiveInfoDetector:
    "moz-src:///browser/components/aiwindow/models/memories/SensitiveInfoDetector.sys.mjs",
  setTimeout: "resource://gre/modules/Timer.sys.mjs",
  waitAfterRateLimit:
    "moz-src:///browser/components/aiwindow/models/ConversationSuggestions.sys.mjs",
  sensitiveInfoDetector: () => new lazy.SensitiveInfoDetector(),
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
 * @param {string} pref - Comma-separated prompt placeholders to skip.
 * @returns {Set<string>} The placeholders to leave out of the prompt.
 */
export function parseSkippedPlaceholders(pref) {
  return new Set(
    pref
      .split(",")
      .map(key => key.trim())
      .filter(Boolean)
  );
}

/**
 * Reads the selected prompt placeholders in order. The |N suffix passes a
 * limit to the reader. Empty values omit their optional sections.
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
  // Reading page text waits for load before the title is read.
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
    const metadata = await readStructuredMetadata(tab.linkedBrowser);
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
 * @param {MozBrowser} browser
 * @param {boolean} automatic - Whether it would ask without a click.
 * @returns {?("rate_limited"|"sensitive")} Why the model can't be asked about
 *   the browser's page: MLPA asked to wait, or it would ask on its own and the
 *   title or URL looks sensitive, as history does for memories.
 */
export function skipReason(browser, automatic) {
  if (lazy.isGenerationRateLimited()) {
    return "rate_limited";
  }
  if (!automatic) {
    return null;
  }
  const detector = lazy.sensitiveInfoDetector;
  return [browser.contentTitle, browser.currentURI.spec].some(
    text =>
      detector.containsSensitiveInfo(text) ||
      detector.containsSensitiveKeywords(text)
  )
    ? "sensitive"
    : null;
}

const PROMPT_MODULE = "prompt";

/**
 * @returns {Promise<{prompt: string, version: string}>} The template the
 *   toolbar asks with, with placeholders PROMPT_VALUES reads, and its Remote
 *   Settings version, which is empty for a custom prompt.
 */
export function loadSuggestionsPrompt() {
  return lazy.loadPrompt(lazy.MODEL_FEATURES.SMART_ACTIONS, {
    module: PROMPT_MODULE,
  });
}

/**
 * Fills in the toolbar's prompt for the page shown in a tab and asks the
 * model for suggestions.
 *
 * @param {MozTabbrowserTab} tab - The tab the page is in, read throughout
 *   even if another is selected meanwhile.
 * @param {string[]} types - Types the model can suggest.
 * @param {number} count - How many to ask for, as {n}.
 * @param {AbortSignal} signal
 * @param {Set<string>} skipped - Placeholders to leave empty, including can_
 *   ones such as can_watch.
 * @param {SuggestionRequest} request - Gets the prompt's version, the model
 *   asked and its whole answer.
 * @returns {Promise<Suggestion[]>}
 */
export async function generateFromPrompt(
  tab,
  types,
  count,
  signal,
  skipped,
  request
) {
  const { prompt, version } = await loadSuggestionsPrompt();
  request.promptVersion = version;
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
  const conversation = await lazy.buildConversation(
    lazy.MODEL_FEATURES.SMART_ACTIONS,
    { flowId: request.flowId, maxRetries: 0 }
  );
  request.model = conversation.engine.model;
  conversation.addUserMessage(lazy.renderPrompt(template, values));
  const result = await conversation
    .run({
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
    })
    .catch(error => {
      lazy.waitAfterRateLimit(error, conversation.engine);
      throw error;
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
 * @typedef {object} RequestEntry
 * @property {SuggestionRequest} request - The state for this page.
 * @property {?AbortController} controller - Cancels pending work.
 * @property {MozTabbrowserTab} tab - The source tab.
 * @property {number} [windowId] - The document the request is reading.
 * @property {Promise<void>} settled - Completes when the request finishes or is dropped.
 * @property {() => void} resolve - Releases waiters on cancellation.
 */

/**
 * A window's requests for suggestions by page, kept for the pages shown last.
 * A request already sent finishes even when another tab is selected, so its
 * answer shows on return.
 */
export class SuggestionRequests {
  /** @type {Map<string, RequestEntry>} Requests by page, least recently shown first. */
  #entries = new Map();
  #size;
  #onSettled;

  /**
   * @param {() => number} size - How many pages to keep requests for.
   * @param {(page: string, request: ?SuggestionRequest) => void} onSettled
   *   Called when a request finishes, with null if it was discarded.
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
   * @returns {Promise<void>} Completes when the request finishes or is dropped.
   */
  ask(page, tab, ask, delayMs = 0) {
    this.#delete(page);
    const completion = Promise.withResolvers();
    const entry = {
      request: { loading: true },
      controller: new AbortController(),
      tab,
      settled: completion.promise,
      resolve: completion.resolve,
    };
    this.#entries.set(page, entry);
    while (this.#entries.size > Math.max(this.#size(), 1)) {
      this.#delete(this.#entries.keys().next().value);
    }
    this.#runRequest(page, entry, entry.controller.signal, ask, delayMs).then(
      completion.resolve,
      completion.reject
    );
    return entry.settled;
  }

  /**
   * @param {string} page
   * @param {RequestEntry} entry
   * @param {AbortSignal} signal
   * @param {(signal: AbortSignal, request: SuggestionRequest) => Promise<Suggestion[]>} ask
   * @param {number} delayMs
   */
  async #runRequest(page, entry, signal, ask, delayMs) {
    const { request, tab } = entry;
    if (delayMs && !signal.aborted) {
      await new Promise(resolve => {
        const done = () => {
          lazy.clearTimeout(timer);
          signal.removeEventListener("abort", done);
          resolve();
        };
        const timer = lazy.setTimeout(done, delayMs);
        signal.addEventListener("abort", done, { once: true });
      });
    }
    if (signal.aborted) {
      return;
    }
    if (!tab.isConnected || this.#isStale(page, entry)) {
      this.#delete(page, entry);
      this.#onSettled(page, null);
      return;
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
    // A failure in a tab that closed says nothing about the page.
    const stale =
      this.#isStale(page, entry) || (request.error && !tab.isConnected);
    request.loading = false;
    entry.controller = null;
    if (stale) {
      this.#delete(page, entry);
    }
    this.#onSettled(page, stale ? null : request);
  }

  /**
   * @param {?string} page
   * @returns {Promise<void>} Resolves once the page's request settles or is
   *   dropped.
   */
  settled(page) {
    return this.#entries.get(page)?.settled ?? Promise.resolve();
  }

  /**
   * @param {?string} page
   * @param {?RequestEntry} [entry] - The request to cancel and drop.
   */
  #delete(page, entry = this.#entries.get(page)) {
    if (!entry || this.#entries.get(page) !== entry) {
      return;
    }
    this.#entries.delete(page);
    entry.controller?.abort();
    entry.resolve();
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
        this.#delete(other);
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
    for (const [page, entry] of this.#entries) {
      if (this.#isStale(page, entry)) {
        this.#delete(page, entry);
        dropped.add(page);
      }
    }
    return dropped;
  }

  /**
   * @param {string} page
   * @param {RequestEntry} entry
   * @returns {boolean} Whether a live tab has left the request's page or
   *   document.
   */
  #isStale(page, { controller, tab, windowId }) {
    if (!controller || !tab.isConnected) {
      return false;
    }
    const browser = tab.linkedBrowser;
    return (
      browser.currentURI.specIgnoringRef !== page ||
      (windowId !== undefined && browser.innerWindowID !== windowId)
    );
  }

  /**
   * @param {object} [options]
   * @param {boolean} [options.keepAnswers] - Cancel only unfinished requests.
   */
  clear({ keepAnswers = false } = {}) {
    for (const [page, entry] of this.#entries) {
      if (!keepAnswers || entry.controller) {
        this.#delete(page, entry);
      }
    }
  }
}
