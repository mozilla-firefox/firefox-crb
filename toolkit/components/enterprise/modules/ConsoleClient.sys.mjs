/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Client for the remote enterprise console.
 *
 * Only the parts the built-in DLP engine needs are here: the module endpoint
 * and the authenticated request built on top of it. The console session this
 * is layered on -- the base URI, the SSO flow and the access token -- has not
 * been upstreamed from enterprise-firefox yet, so the transport methods below
 * throw. Callers must handle the console being unavailable, which is what
 * WasmModuleBackend does when a request can't be analyzed.
 */

const NOT_AVAILABLE =
  "The enterprise console client has not been upstreamed yet";

export const ConsoleClient = {
  /**
   * Paths to API endpoints of the remote enterprise console
   */
  get _paths() {
    // Strip off any trailing "a1", etc.
    let majorMinorPatchVersion = Services.appinfo.version.replace(
      /[a-zA-Z].*$/,
      ""
    );
    return {
      DLP_WASM: `/api/browser/content-analysis-wasm/update/${majorMinorPatchVersion}/${Services.appinfo.appBuildID}`,
    };
  },

  /**
   * Constructs an absolute URL for a console API path.
   *
   * @param {string} _path
   * @returns {Promise<string>} Absolute URL string.
   */
  async constructURI(_path) {
    throw Components.Exception(NOT_AVAILABLE, Cr.NS_ERROR_NOT_AVAILABLE);
  },

  /**
   * The access token for the current console session.
   *
   * @returns {Promise<string>}
   */
  async getAccessToken() {
    throw Components.Exception(NOT_AVAILABLE, Cr.NS_ERROR_NOT_AVAILABLE);
  },

  /**
   * Fetch-like wrapper that exposes detailed network errors.
   *
   * @param {string} _url - The URL to fetch
   * @param {object} [_options] - Fetch-like options
   * @returns {Promise<{ok: boolean, status: number, json: Function, text: Function, arrayBuffer: Function}>}
   */
  async _xhrFetch(_url, _options) {
    throw Components.Exception(NOT_AVAILABLE, Cr.NS_ERROR_NOT_AVAILABLE);
  },

  /**
   * Re-establishes the console session after it is rejected.
   *
   * @returns {Promise<void>}
   */
  async _refreshSession() {
    throw Components.Exception(NOT_AVAILABLE, Cr.NS_ERROR_NOT_AVAILABLE);
  },

  /**
   * Fetches the DLP wasm module, unless the console says the one we have is
   * already its own.
   *
   * @param {string} [aCurrentVersion] - "MAJOR.MINOR.PATCH" of the module we
   *   already have, or "0.0.0" if none.
   * @param {string|null} [aDigest] - "sha256:<hex>" of the module we already
   *   have, for the console to check it against its own.
   * @returns {Promise<{module: ArrayBuffer|null, upToDate: boolean,
   *   digestVerified: boolean}>} module is the console's module when ours
   *   isn't it; upToDate is whether ours is; digestVerified is whether
   *   the console found that from aDigest. Older consoles ignore aDigest, so
   *   they only set upToDate, from aCurrentVersion. All are unset when the
   *   console has no module for us.
   */
  async getDlpWasmModule(aCurrentVersion = "0.0.0", aDigest = null) {
    const res = await this._authenticatedFetch(
      `${this._paths.DLP_WASM}/${encodeURIComponent(aCurrentVersion)}`,
      {
        responseType: "arraybuffer",
        query: aDigest ? { digest: aDigest } : null,
      }
    );
    switch (res.status) {
      case 200:
        return {
          module: await res.arrayBuffer(),
          upToDate: false,
          digestVerified: false,
        };
      case 204:
        return {
          module: null,
          upToDate: true,
          digestVerified:
            !!aDigest &&
            res.getResponseHeader("X-Content-Analysis-Digest-Verified") === "1",
        };
      case 404:
        return { module: null, upToDate: false, digestVerified: false };
    }
    throw new Error(`Fetch GET DLP wasm module failed (${res.status})`);
  },

  /**
   * Ensures that we have a valid session and performs an authenticated
   * _xhrFetch against a registered console endpoint. If we get a 401 or 403
   * refresh and retry once.
   *
   * @param {string} path - Console API to request
   * @param {object} [options] - _xhrFetch options, plus:
   * @param {Record<string, string>|null} [options.query] - Query parameters
   * @param {boolean} [options._didRefresh]
   * @returns {Promise<object>} The _xhrFetch response, whatever its status.
   */
  async _authenticatedFetch(
    path,
    { query = null, _didRefresh = false, ...options } = {}
  ) {
    const headers = new Headers(options.headers ?? {});
    const accessToken = await this.getAccessToken();
    headers.set("Authorization", `Bearer ${accessToken}`);

    const url = new URL(await this.constructURI(path));
    for (const [name, value] of Object.entries(query ?? {})) {
      url.searchParams.set(name, value);
    }
    const res = await this._xhrFetch(url.href, { ...options, headers });

    if ((res.status === 403 || res.status === 401) && !_didRefresh) {
      await this._refreshSession();
      return this._authenticatedFetch(path, {
        ...options,
        query,
        _didRefresh: true,
      });
    }

    return res;
  },
};
