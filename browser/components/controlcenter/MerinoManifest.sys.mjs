/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Maps tracker domains to their parent company's favicon.
 * Only covers the top 5 most common tracker companies.
 */
const TRACKER_FAVICON_MAP = {
  // Google trackers
  "doubleclick.net":
    "chrome://browser/content/controlcenter/tracker-favicons/google_com.png",
  "googlesyndication.com":
    "chrome://browser/content/controlcenter/tracker-favicons/google_com.png",
  "googletagmanager.com":
    "chrome://browser/content/controlcenter/tracker-favicons/google_com.png",
  "googleadservices.com":
    "chrome://browser/content/controlcenter/tracker-favicons/google_com.png",
  "google-analytics.com":
    "chrome://browser/content/controlcenter/tracker-favicons/google_com.png",
  "gstatic.com":
    "chrome://browser/content/controlcenter/tracker-favicons/google_com.png",
  "google.com":
    "chrome://browser/content/controlcenter/tracker-favicons/google_com.png",
  "youtube.com":
    "chrome://browser/content/controlcenter/tracker-favicons/google_com.png",
  "youtube-nocookie.com":
    "chrome://browser/content/controlcenter/tracker-favicons/google_com.png",

  // Facebook/Meta trackers
  "facebook.net":
    "chrome://browser/content/controlcenter/tracker-favicons/facebook_com.png",
  "fbcdn.net":
    "chrome://browser/content/controlcenter/tracker-favicons/facebook_com.png",
  "connect.facebook.net":
    "chrome://browser/content/controlcenter/tracker-favicons/facebook_com.png",
  "facebook.com":
    "chrome://browser/content/controlcenter/tracker-favicons/facebook_com.png",
  "instagram.com":
    "chrome://browser/content/controlcenter/tracker-favicons/facebook_com.png",

  // Microsoft trackers
  "bing.com":
    "chrome://browser/content/controlcenter/tracker-favicons/microsoft_com.oct",
  "msn.com":
    "chrome://browser/content/controlcenter/tracker-favicons/microsoft_com.oct",
  "live.com":
    "chrome://browser/content/controlcenter/tracker-favicons/microsoft_com.oct",
  "microsoft.com":
    "chrome://browser/content/controlcenter/tracker-favicons/microsoft_com.oct",
  "linkedin.com":
    "chrome://browser/content/controlcenter/tracker-favicons/microsoft_com.oct",

  // Amazon trackers
  "amazon-adsystem.com":
    "chrome://browser/content/controlcenter/tracker-favicons/amazon_com.ico",
  "amazonpay.com":
    "chrome://browser/content/controlcenter/tracker-favicons/amazon_com.ico",
  "amazon.com":
    "chrome://browser/content/controlcenter/tracker-favicons/amazon_com.ico",

  // Twitter/X trackers
  "twimg.com":
    "chrome://browser/content/controlcenter/tracker-favicons/x_com.png",
  "twitter.com":
    "chrome://browser/content/controlcenter/tracker-favicons/x_com.png",
  "x.com": "chrome://browser/content/controlcenter/tracker-favicons/x_com.png",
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
