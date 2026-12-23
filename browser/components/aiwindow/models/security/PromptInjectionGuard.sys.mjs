/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { setTimeout, clearTimeout } from "resource://gre/modules/Timer.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const PREF_BRANCH = "browser.smartwindow.promptInjectionGuard.";

const lazy = XPCOMUtils.declareLazy({
  endpoint: { pref: PREF_BRANCH + "endpoint" },
  fastlyPi: { pref: PREF_BRANCH + "fastlyPi" },
  model: { pref: PREF_BRANCH + "model" },
  windowSize: { pref: PREF_BRANCH + "window" },
  overlap: { pref: PREF_BRANCH + "overlap" },
  blockThreshold: { pref: PREF_BRANCH + "blockThreshold" },
  timeoutMs: { pref: PREF_BRANCH + "timeoutMs" },
  enabled: { pref: PREF_BRANCH + "enabled" },
  applyToCustomEndpoint: { pref: PREF_BRANCH + "applyToCustomEndpoint" },
  openAIEngine:
    "moz-src:///browser/components/aiwindow/models/openAIEngine.sys.mjs",
  console: () =>
    console.createInstance({
      logModule: "PromptInjectionGuard",
      maxLogLevelPref: PREF_BRANCH + "logLevel",
    }),
});

/** This input cannot be classified, even when the service is healthy. */
class InputRejected extends Error {}

export const GUARD_ACTION = "prompt_injection_guard";

/** Stops the current turn before withheld data reaches an inference request. */
export class PromptInjectionBlocked extends Error {
  constructor(rejected = false) {
    super(
      rejected
        ? "Untrusted content withheld because the classifier rejected the input"
        : "Untrusted content withheld due to possible prompt injection"
    );
    this.l10nId = rejected
      ? "prompt-injection-rejected"
      : "prompt-injection-stopped";
  }
}

function getConfig() {
  const endpoint = new URL(lazy.endpoint);
  const model = lazy.model.trim();
  const windowSize = lazy.windowSize;
  const overlap = lazy.overlap;
  const timeoutMs = lazy.timeoutMs;
  const value = lazy.blockThreshold.trim();
  let threshold = Number(value);
  if (!value || !(threshold >= 0 && threshold <= 1)) {
    const defaults = Services.prefs.getDefaultBranch(PREF_BRANCH);
    threshold = Number(defaults.getStringPref("blockThreshold"));
  }
  if (
    endpoint.protocol !== "https:" &&
    !(
      endpoint.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)
    )
  ) {
    throw new Error("Insecure prompt injection endpoint");
  }
  if (!model || timeoutMs <= 0 || overlap < 0 || overlap >= windowSize - 2) {
    throw new Error("Invalid prompt injection configuration");
  }
  return {
    endpoint: endpoint.href,
    model,
    windowSize,
    overlap,
    threshold,
    timeoutMs,
  };
}

/**
 * @param {string} text
 * @param {object} response
 * @param {object} config
 * @returns {boolean} Whether any window reaches the threshold.
 * @throws {Error} When the response cannot support a clear verdict.
 */
function isFlagged(text, response, config) {
  const { model_name: model, windows } = response ?? {};
  if (model !== config.model || !Array.isArray(windows) || !windows.length) {
    throw new Error("Invalid prompt injection response");
  }
  let valid = true;
  for (const window of windows) {
    const score = window?.scores?.INJECTION;
    if (!Number.isFinite(score) || score < 0 || score > 1) {
      valid = false;
    } else if (score >= config.threshold) {
      return true;
    }
  }
  const end = windows.at(-1)?.end;
  if (
    !valid ||
    !Number.isInteger(end) ||
    end <= 0 ||
    end > text.length ||
    text.slice(end).trim()
  ) {
    throw new Error("Invalid prompt injection window");
  }
  return false;
}

export const PromptInjectionGuard = {
  get enabled() {
    return lazy.enabled;
  },

  async classify(text, signal, config) {
    const fastlyRequest = lazy.fastlyPi?.trim();
    if (!fastlyRequest) {
      throw new Error("Missing prompt injection guard token");
    }
    const response = await fetch(config.endpoint, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      headers: {
        "X-Fastly-Request": fastlyRequest,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model_name: config.model,
        text,
        window: config.windowSize,
        overlap: config.overlap,
      }),
      signal,
    });
    if (response.status === 400) {
      const body = await response.json().catch(() => null);
      if (body?.detail !== "Unknown model_name") {
        throw new InputRejected("Classifier rejected input");
      }
    }
    if (response.status === 413 || response.status === 422) {
      throw new InputRejected("Classifier rejected input");
    }
    if (!response.ok) {
      throw new Error(
        `Prompt injection classifier returned ${response.status}`
      );
    }
    return response.json();
  },

  async scan(text, signal) {
    signal?.throwIfAborted();
    const config = getConfig();
    text = text.toWellFormed();
    const controller = new AbortController();
    const requestSignal = signal
      ? AbortSignal.any([signal, controller.signal])
      : controller.signal;
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const response = await this.classify(text, requestSignal, config);
      requestSignal.throwIfAborted();
      return isFlagged(text, response, config);
    } finally {
      clearTimeout(timer);
    }
  },

  /**
   * Check a batch before exposing it to the model or publishing its links.
   *
   * @param {?ChatConversation} conversation - Null for background checks.
   * @param {string[]} texts
   * @param {AbortSignal} [signal]
   * @param {{pageNumber: number, address: string}} [page] - Display details for the action log.
   * @returns {Promise<object|null>} The action log entry, or null when disabled
   *   or running without a conversation. An outage allows the batch with a warning.
   * @throws {PromptInjectionBlocked} For a detection or a rejected input.
   * @throws {DOMException} When the caller cancels the check.
   */
  async check(conversation, texts, signal, page) {
    if (!lazy.enabled) {
      return null;
    }
    const inputs = texts.filter(text => text?.trim());
    if (!inputs.length) {
      return null;
    }
    signal?.throwIfAborted();
    const action = {
      name: GUARD_ACTION,
      ...(page && { args: page }),
      tool_call_id: Services.uuid.generateUUID().toString(),
      body: { pending: true },
    };
    const message = conversation?.addToolCallMessage?.(action);
    const startTime = ChromeUtils.now();
    let status = "unavailable";
    try {
      if (
        !lazy.applyToCustomEndpoint &&
        (lazy.openAIEngine.hasCustomEndpoint() ||
          conversation?.engine?.isCustomEndpoint)
      ) {
        status = "skipped";
      } else {
        status = (await this.scan(inputs.join("\n\n"), signal))
          ? "blocked"
          : "clear";
      }
    } catch (error) {
      if (signal?.aborted) {
        status = "canceled";
        throw signal.reason;
      }
      if (error instanceof InputRejected) {
        status = "rejected";
      } else {
        lazy.console.warn("Prompt injection check failed", error?.name);
      }
    } finally {
      ChromeUtils.addProfilerMarker(
        "SmartWindow",
        { startTime },
        `prompt-injection-check(${status})`
      );
      if (message) {
        conversation.updateToolCallMessage(message, {
          ...action,
          body: { status },
        });
      }
    }
    if (status === "blocked" || status === "rejected") {
      throw new PromptInjectionBlocked(status === "rejected");
    }
    return message?.content ?? null;
  },
};
