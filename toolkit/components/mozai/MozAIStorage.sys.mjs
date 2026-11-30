/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Must match the storage read by MozAIProtocolHandler
// (netwerk/protocol/mozai/MozAIProtocolHandler.cpp).
const CACHE_NAME = "mozai";
// The GenTab document a page origin serves at its root.
const PAGE_PATH = "/index.gentab";
const PAGE_CONTENT_TYPE = "application/vnd.mozilla.gentab+json";

/**
 * Privileged API to store the content served by moz-ai: URLs. Every host is a
 * distinct origin, and its content lives in the chrome namespace of the Cache
 * API of that origin's principal, which the origin's own documents cannot
 * access.
 */
export const MozAIStorage = {
  // Stores `body` at moz-ai://<host><path>, replacing any previous content.
  async put(host, path, body, contentType) {
    const origin = Services.io.newURI(`moz-ai://${host}`);
    const principal = Services.scriptSecurityManager.createContentPrincipal(
      origin,
      {}
    );
    const cache = await new CacheStorage("chrome", principal).open(CACHE_NAME);
    await cache.put(
      origin.resolve(path),
      new Response(body, { headers: { "Content-Type": contentType } })
    );
  },

  // Stores the GenTab document of the page moz-ai://<slug>/.
  putPage(slug, document) {
    return this.put(
      slug,
      PAGE_PATH,
      JSON.stringify(document),
      PAGE_CONTENT_TYPE
    );
  },

  // Whether the page moz-ai://<slug>/ has a GenTab document.
  pageExists(slug) {
    return this.has(slug, PAGE_PATH);
  },

  // Whether a resource has been put at moz-ai://<host><path>.
  async has(host, path) {
    const origin = Services.io.newURI(`moz-ai://${host}`);
    const principal = Services.scriptSecurityManager.createContentPrincipal(
      origin,
      {}
    );
    const response = await new CacheStorage("chrome", principal).match(
      origin.resolve(path),
      { cacheName: CACHE_NAME }
    );
    return !!response;
  },

  // Removes the content put for the moz-ai://<host> origin. Only the default
  // origin attributes are cleared, because that is where put() stores the
  // content. Clearing any other storage of the origin would first need a
  // decision on which origin attributes to cover.
  clear(host) {
    const principal = Services.scriptSecurityManager.createContentPrincipal(
      Services.io.newURI(`moz-ai://${host}`),
      {}
    );
    return new Promise((resolve, reject) => {
      Services.clearData.deleteDataFromPrincipal(
        principal,
        false,
        Ci.nsIClearDataService.CLEAR_DOM_QUOTA,
        failedFlags => {
          if (failedFlags) {
            reject(new Error(`Could not clear moz-ai://${host}`));
          } else {
            resolve();
          }
        }
      );
    });
  },
};
