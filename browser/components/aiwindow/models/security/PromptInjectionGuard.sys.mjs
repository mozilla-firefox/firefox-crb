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
});

/** This input cannot be classified, even when the service is healthy. */
class InputRejected extends Error {}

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
  let covered = 0;
  let previousStart = 0;
  for (const window of windows) {
    const score = window?.scores?.INJECTION;
    if (!Number.isFinite(score) || score < 0 || score > 1) {
      valid = false;
    } else if (score >= config.threshold) {
      return true;
    }
    const { start, end } = window ?? {};
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < previousStart ||
      end <= start ||
      end > text.length ||
      text.slice(covered, start).trim()
    ) {
      valid = false;
    } else {
      previousStart = start;
      covered = Math.max(covered, end);
    }
  }
  if (!valid || text.slice(covered).trim()) {
    throw new Error("Invalid prompt injection window");
  }
  return false;
}

export const PromptInjectionGuard = {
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
    // AbortSignal.timeout() requires a window in Firefox.
    const controller = new AbortController();
    const requestSignal = signal
      ? AbortSignal.any([signal, controller.signal])
      : controller.signal;
    const timer = setTimeout(() => {
      controller.abort(
        new DOMException("Classifier timed out", "TimeoutError")
      );
    }, config.timeoutMs);
    try {
      const response = await this.classify(text, requestSignal, config);
      requestSignal.throwIfAborted();
      return isFlagged(text, response, config);
    } finally {
      clearTimeout(timer);
    }
  },
};
