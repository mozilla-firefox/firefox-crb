/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * This module implements the SafeSearch policy, which forces safe search /
 * restricted mode on supported search engines for all requests.
 */

const PREF_LOGLEVEL = "browser.policies.loglevel";

const lazy = {};

ChromeUtils.defineLazyGetter(lazy, "log", () => {
  let { ConsoleAPI } = ChromeUtils.importESModule(
    "resource://gre/modules/Console.sys.mjs"
  );
  return new ConsoleAPI({
    prefix: "SafeSearch Policy",
    maxLogLevel: "error",
    maxLogLevelPref: PREF_LOGLEVEL,
  });
});

/**
 * @typedef {object} EnginesRecord
 * @property {(host: string) => boolean} matches
 *   Returns true when the engine should enforce for a request's host.
 * @property {"parameter"|"header"} method
 *   Each engine declares the mechanism it is enforced with via `method`:
 *   - "header":    set a request header. No redirect, applied to all requests.
 *   - "parameter": add the engine's safe-search query parameters to the search
 *                  request. This is a redirect, but it stays on the same domain.
 *
 *   Unlike "header", "parameter" only acts on top-level document loads carrying
 *   the search-term parameter, so we never rewrite results-API or subresource
 *   requests. "Off" (and an absent key) leaves the engine untouched.
 * @property {string} [searchParam]
 *   Query parameter that carries the search term; its presence marks a request
 *   as a real search. Declared per engine since not all use "q". Required for
 *   the "parameter" method.
 * @property {string} [pathname]
 *   If set, the "parameter" method only acts on this exact path.
 * @property {Record<string, Record<string, string>>} [parameter]
 *   For method "parameter": level ("Moderate"/"Strict") -> parameters to add.
 * @property {{ name: string, values: Record<string, string> }} [header]
 *   For method "header": the header name and level -> value map.
 */

/**
 * Per-engine enforcement configuration.
 *
 * @type {Record<string, EnginesRecord>}
 */
const ENGINES = {
  Google: {
    matches: host => host.startsWith("www.google."),
    pathname: "/search",
    searchParam: "q",
    method: "parameter",
    // Google has a single safe level, so Moderate and Strict are identical.
    // ssui=on makes Google show the "controlled by your computer" banner.
    parameter: {
      Moderate: { safe: "active", ssui: "on" },
      Strict: { safe: "active", ssui: "on" },
    },
  },
  Bing: {
    matches: host => host == "bing.com" || host.endsWith(".bing.com"),
    pathname: "/search",
    searchParam: "q",
    method: "parameter",
    parameter: {
      Moderate: { adlt: "moderate" },
      Strict: { adlt: "strict" },
    },
  },
  DuckDuckGo: {
    matches: host =>
      host == "duckduckgo.com" || host.endsWith(".duckduckgo.com"),
    searchParam: "q",
    method: "parameter",
    parameter: {
      Moderate: { kp: "-1" },
      Strict: { kp: "1" },
    },
  },
  YouTube: {
    // The googleapis.com hosts serve YouTube's API, and youtube-nocookie.com
    // serves embeds on other sites.
    matches: host =>
      host == "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host == "www.youtube-nocookie.com" ||
      host == "youtubei.googleapis.com" ||
      host == "youtube.googleapis.com",
    method: "header",
    header: {
      name: "YouTube-Restrict",
      values: { Moderate: "Moderate", Strict: "Strict" },
    },
  },
};

/**
 * @typedef {Record<string, "Off"|"Moderate"|"Strict">} SafeSearchConfig
 *   The SafeSearch policy value: a level per engine name, plus an optional
 *   "Default" used for engines that have no key of their own.
 */

/**
 * Resolve an engine + level to a concrete action based on the engine's method.
 *
 * @param {EnginesRecord} info The engine's configuration entry.
 * @param {string} level The SafeSearch level ("Moderate" or "Strict").
 */
function resolveAction(info, level) {
  if (info.method == "header") {
    let value = info.header.values[level];
    return value ? { kind: "header", name: info.header.name, value } : null;
  }
  let params = info.parameter[level];
  return params ? { kind: "parameter", params } : null;
}

/**
 * Pure decision function: given a request URI and the SafeSearch policy config,
 * return the action to take, or null if the request should be left alone.
 *
 * @param {nsIURI} uri The request URI.
 * @param {SafeSearchConfig} config The SafeSearch policy value.
 * @param {boolean} isDocument Whether the request is a document load.
 * @returns {?{type: "header", name: string, value: string}|{type: "redirect", uri: nsIURI}}
 */
export function getSafeSearchAction(uri, config, isDocument) {
  let host = uri.host;

  for (let [engine, info] of Object.entries(ENGINES)) {
    // An explicit per-engine key wins (including "Off" to exempt it); otherwise
    // fall back to the policy-wide "Default" so engines added in future
    // releases are covered automatically.
    let level = config[engine] ?? config.Default;
    if (!level || level == "Off" || !info.matches(host)) {
      continue;
    }
    let action = resolveAction(info, level);
    if (!action) {
      continue;
    }

    // Headers apply to every request to the engine; no redirect needed.
    if (action.kind == "header") {
      return { type: "header", name: action.name, value: action.value };
    }

    // "parameter" rewrites the URL, so only touch the top-level search document
    // (a real search carries the engine's search-term parameter).
    if (!isDocument) {
      continue;
    }
    let url = URL.fromURI(uri);
    if (info.pathname && url.pathname != info.pathname) {
      continue;
    }
    if (!url.searchParams.has(info.searchParam)) {
      continue;
    }

    // Only redirect when a parameter is missing or wrong, so the redirected
    // request is left alone and we never loop.
    let needsUpdate = Object.entries(action.params).some(
      ([key, val]) => url.searchParams.get(key) != val
    );
    if (needsUpdate) {
      for (let [key, val] of Object.entries(action.params)) {
        url.searchParams.set(key, val);
      }
      return { type: "redirect", uri: url.URI };
    }
  }

  return null;
}

/**
 * Applies the SafeSearch policy to outgoing HTTP requests.
 */
class SafeSearchObserver {
  /** @type {?SafeSearchConfig} */
  #config = null;
  #observerAdded = false;

  /**
   * Starts enforcing the SafeSearch policy.
   *
   * @param {SafeSearchConfig} config The SafeSearch policy value.
   */
  init(config) {
    this.#config = config;
    if (this.#observerAdded) {
      return;
    }
    this.#observerAdded = true;
    Services.obs.addObserver(this, "http-on-modify-request");
  }

  observe(subject) {
    let channel = subject.QueryInterface(Ci.nsIHttpChannel);
    let action = getSafeSearchAction(
      channel.URI,
      this.#config,
      channel.isDocument
    );
    if (!action) {
      return;
    }
    try {
      if (action.type == "header") {
        channel.setRequestHeader(action.name, action.value, false);
      } else if (action.type == "redirect") {
        channel.redirectTo(action.uri);
      }
    } catch (e) {
      lazy.log.error(e);
    }
  }

  QueryInterface = ChromeUtils.generateQI(["nsIObserver"]);
}

export const SafeSearch = new SafeSearchObserver();
