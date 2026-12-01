/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Must match the storage read by MozAIProtocolHandler
// (netwerk/protocol/mozai/MozAIProtocolHandler.cpp).
const CACHE_NAME = "mozai";
// The AITab document a page origin serves at its root.
const PAGE_PATH = "/index.aitab";
const PAGE_CONTENT_TYPE = "application/vnd.mozilla.aitab+json";

// The moz-ai: origin of `host`, which must be the exact host of that origin.
function originFor(host) {
  const origin = Services.io.newURI(`moz-ai://${host}`);
  if (origin.host != host) {
    throw new Error(`Invalid moz-ai: host: ${host}`);
  }
  return origin;
}

// The URL of `path` in `origin`, which `path` cannot resolve outside of.
function resolveIn(origin, path) {
  const url = Services.io.newURI(path, null, origin);
  if (url.prePath != origin.prePath) {
    throw new Error(`Path outside of ${origin.prePath}: ${path}`);
  }
  return url.spec;
}

function principalFor(origin) {
  return Services.scriptSecurityManager.createContentPrincipal(origin, {});
}

/**
 * Privileged API to store the content served by moz-ai: URLs. Every host is a
 * distinct origin, and its content lives in the chrome namespace of the Cache
 * API of that origin's principal, which the origin's own documents cannot
 * access.
 */
export const MozAIStorage = {
  // Stores `body` at moz-ai://<host><path>, replacing any previous content.
  async put(host, path, body, contentType) {
    const origin = originFor(host);
    const url = resolveIn(origin, path);
    const cache = await new CacheStorage("chrome", principalFor(origin)).open(
      CACHE_NAME
    );
    await cache.put(
      url,
      new Response(body, { headers: { "Content-Type": contentType } })
    );
  },

  // Stores the AITab document of the page moz-ai://<slug>/.
  putPage(slug, document) {
    return this.put(
      slug,
      PAGE_PATH,
      JSON.stringify(document),
      PAGE_CONTENT_TYPE
    );
  },

  // Whether the page moz-ai://<slug>/ has a AITab document.
  pageExists(slug) {
    return this.has(slug, PAGE_PATH);
  },

  // Whether a resource has been put at moz-ai://<host><path>.
  async has(host, path) {
    const origin = originFor(host);
    const url = resolveIn(origin, path);
    const response = await new CacheStorage(
      "chrome",
      principalFor(origin)
    ).match(url, { cacheName: CACHE_NAME });
    return !!response;
  },

  // Removes the content put for the moz-ai://<host> origin. Only the default
  // origin attributes are cleared, because that is where put() stores the
  // content. Clearing any other storage of the origin would first need a
  // decision on which origin attributes to cover.
  async clear(host) {
    const principal = principalFor(originFor(host));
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
