/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Maps tracker domains to their parent company's favicon.
 * Only covers the top 5 most common tracker companies.
 */
const TIPPYTOP_PATH =
  "chrome://activity-stream/content/data/content/tippytop/images";

const TRACKER_FAVICON_MAP = {
  // Google trackers
  "doubleclick.net": `${TIPPYTOP_PATH}/google-com@2x.png`,
  "googlesyndication.com": `${TIPPYTOP_PATH}/google-com@2x.png`,
  "googletagmanager.com": `${TIPPYTOP_PATH}/google-com@2x.png`,
  "googleadservices.com": `${TIPPYTOP_PATH}/google-com@2x.png`,
  "google-analytics.com": `${TIPPYTOP_PATH}/google-com@2x.png`,
  "gstatic.com": `${TIPPYTOP_PATH}/google-com@2x.png`,
  "google.com": `${TIPPYTOP_PATH}/google-com@2x.png`,
  "youtube.com": `${TIPPYTOP_PATH}/google-com@2x.png`,
  "youtube-nocookie.com": `${TIPPYTOP_PATH}/google-com@2x.png`,

  // Facebook/Meta trackers
  "facebook.net": `${TIPPYTOP_PATH}/facebook-com@2x.png`,
  "fbcdn.net": `${TIPPYTOP_PATH}/facebook-com@2x.png`,
  "connect.facebook.net": `${TIPPYTOP_PATH}/facebook-com@2x.png`,
  "facebook.com": `${TIPPYTOP_PATH}/facebook-com@2x.png`,
  "instagram.com": `${TIPPYTOP_PATH}/facebook-com@2x.png`,

  // Microsoft trackers (using Bing icon)
  "bing.com": `${TIPPYTOP_PATH}/bing-com@2x.svg`,
  "msn.com": `${TIPPYTOP_PATH}/bing-com@2x.svg`,
  "live.com": `${TIPPYTOP_PATH}/bing-com@2x.svg`,
  "microsoft.com": `${TIPPYTOP_PATH}/bing-com@2x.svg`,
  "linkedin.com": `${TIPPYTOP_PATH}/bing-com@2x.svg`,

  // Amazon trackers
  "amazon-adsystem.com": `${TIPPYTOP_PATH}/amazon@2x.png`,
  "amazonpay.com": `${TIPPYTOP_PATH}/amazon@2x.png`,
  "amazon.com": `${TIPPYTOP_PATH}/amazon@2x.png`,

  // Twitter/X trackers
  "twimg.com": `${TIPPYTOP_PATH}/twitter-com@2x.png`,
  "twitter.com": `${TIPPYTOP_PATH}/twitter-com@2x.png`,
  "x.com": `${TIPPYTOP_PATH}/twitter-com@2x.png`,
};

/**
 * Provides favicon lookups for known tracker domains.
 */
export class MerinoManifestProvider {
  /**
   * Returns the icon URL for the given host, or null if not a known tracker.
   *
   * @param {string} host - The bare hostname with common prefixes stripped.
   * @returns {Promise<string|null>} The icon URL or null.
   */
  async getIconUrl(host) {
    return this.#lookupIcon(host);
  }

  /**
   * Returns the icon URL for the given host, or null if not a known tracker.
   * This method exists for API compatibility.
   *
   * @param {string} host - The bare hostname with common prefixes stripped.
   * @returns {Promise<string|null>} The icon URL or null.
   */
  async getIconUrlWithEntityLookup(host) {
    return this.#lookupIcon(host);
  }

  #lookupIcon(host) {
    // Try exact match first
    if (TRACKER_FAVICON_MAP[host]) {
      return TRACKER_FAVICON_MAP[host];
    }

    // Try matching against parent domains
    for (const [trackerDomain, iconUrl] of Object.entries(
      TRACKER_FAVICON_MAP
    )) {
      if (host.endsWith("." + trackerDomain)) {
        return iconUrl;
      }
    }

    return null;
  }

  /**
   * Strips common prefixes from a hostname.
   *
   * @param {string} url - The URL to extract the hostname from.
   * @returns {string|null} The hostname without common prefixes, or null if invalid.
   */
  static stripCommonPrefixes(url) {
    try {
      const urlObj = new URL(url);
      let host = urlObj.hostname;

      const prefixes = ["www.", "m.", "mobile."];
      for (const prefix of prefixes) {
        if (host.startsWith(prefix)) {
          host = host.substring(prefix.length);
          break;
        }
      }

      return host;
    } catch {
      return null;
    }
  }
}

export const MerinoManifest = new MerinoManifestProvider();
