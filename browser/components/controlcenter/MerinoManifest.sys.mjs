/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const MANIFEST_PATH =
  "chrome://browser/content/controlcenter/merino-icons-manifest.json";

const lazy = {};

ChromeUtils.defineLazyGetter(lazy, "logger", () =>
  console.createInstance({
    logModule: "MerinoManifest",
    maxLogLevelPref: "browser.trustpanel.loglevel",
  })
);

/**
 * Maps common tracker domains to their parent company domains that are in
 * the Merino manifest. This allows showing recognizable brand favicons
 * for third-party tracker domains.
 */
const TRACKER_TO_ENTITY_MAP = {
  // Google trackers
  "doubleclick.net": "google.com",
  "googlesyndication.com": "google.com",
  "googletagmanager.com": "google.com",
  "googleadservices.com": "google.com",
  "google-analytics.com": "google.com",
  "gstatic.com": "google.com",
  "youtube-nocookie.com": "youtube.com",

  // Facebook/Meta trackers
  "facebook.net": "facebook.com",
  "fbcdn.net": "facebook.com",
  "connect.facebook.net": "facebook.com",
  "instagram.com": "instagram.com",

  // Amazon trackers
  "amazon-adsystem.com": "amazon.com",
  "amazonpay.com": "amazon.com",

  // Microsoft trackers
  "bing.com": "microsoft.com",
  "msn.com": "microsoft.com",
  "live.com": "microsoft.com",
  "skype.com": "skype.com",
  "linkedin.com": "linkedin.com",

  // Adobe trackers
  "omtrdc.net": "adobe.com",
  "demdex.net": "adobe.com",
  "2o7.net": "adobe.com",

  // Twitter/X
  "twimg.com": "x.com",
  "twitter.com": "x.com",

  // Other common recognizable brands
  "pinterest.com": "pinterest.com",
  "snapchat.com": "snapchat.com",
  "tiktok.com": "tiktok.com",
  "reddit.com": "reddit.com",
};

/**
 * Provides lookups into an icons-only snapshot of the Merino manifest, which maps
 * website URLs to their favicon icons. This is a minimal version generated from
 * Android's full manifest to reduce memory usage.
 *
 * The manifest is loaded from the bundled JSON file on first use and cached for
 * subsequent calls.
 */
export class MerinoManifestProvider {
  #manifestMap = null;
  #manifestPromise = null;

  /**
   * Returns the icon URL for the given host, or null if no entry exists in the
   * manifest or the entry has no icon.
   *
   * @param {string} host - The bare hostname of a URL with common prefixes
   *   (e.g. `www.`) already stripped, such as `"google.com"` or `"wikipedia.org"`.
   * @returns {Promise<string|null>} The icon URL or null.
   */
  async getIconUrl(host) {
    const manifest = await this.#getManifest();
    const entry = manifest.get(host);
    return entry?.icon || null;
  }

  /**
   * Returns the manifest entry for the given host, or null if no entry exists.
   * If the host is a known tracker domain, attempts to look up the parent entity.
   *
   * @param {string} host - The bare hostname of a URL with common prefixes
   *   (e.g. `www.`) already stripped, such as `"google.com"` or `"wikipedia.org"`.
   * @returns {Promise<object|null>} The manifest entry or null.
   */
  async getManifestEntry(host) {
    const manifest = await this.#getManifest();

    // Try direct lookup first
    let entry = manifest.get(host);
    if (entry) {
      return entry;
    }

    // Check if this is a known tracker domain and try the parent entity
    const parentEntity = this.#getParentEntity(host);
    if (parentEntity) {
      entry = manifest.get(parentEntity);
      if (entry) {
        return entry;
      }
    }

    return null;
  }

  /**
   * Maps a tracker domain to its parent entity using the hardcoded mapping.
   * Also tries subdomain matching (e.g., "www.doubleclick.net" → "google.com").
   *
   * @param {string} host - The tracker domain
   * @returns {string|null} The parent entity domain or null
   */
  #getParentEntity(host) {
    // Try exact match first
    if (TRACKER_TO_ENTITY_MAP[host]) {
      return TRACKER_TO_ENTITY_MAP[host];
    }

    // Try matching against parent domains
    // e.g., "www.doubleclick.net" should match "doubleclick.net"
    for (const [trackerDomain, entityDomain] of Object.entries(
      TRACKER_TO_ENTITY_MAP
    )) {
      if (host.endsWith("." + trackerDomain) || host === trackerDomain) {
        return entityDomain;
      }
    }

    return null;
  }

  /**
   * Returns websites from the manifest in popularity order (most popular first)
   * and excludes entries that match one of the excludedDomains.
   *
   * @param {object} options - Options for filtering and limiting results.
   * @param {number} options.limit - Maximum number of entries to return.
   * @param {Set<string>} options.excludedDomains - Set of hostnames to filter out.
   * @returns {Promise<Array>} Array of manifest entries.
   */
  async getTopDomains({ limit = Infinity, excludedDomains = new Set() } = {}) {
    const manifest = await this.#getManifest();
    const result = [];

    for (const [host, entry] of manifest.entries()) {
      if (excludedDomains.has(host)) {
        continue;
      }
      result.push(entry);
      if (result.length >= limit) {
        break;
      }
    }

    return result;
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

      // Remove common prefixes
      const prefixes = ["www.", "m.", "mobile."];
      for (const prefix of prefixes) {
        if (host.startsWith(prefix)) {
          host = host.substring(prefix.length);
          break;
        }
      }

      return host;
    } catch (e) {
      lazy.logger.warn(`Invalid URL: ${url}`, e);
      return null;
    }
  }

  /**
   * Lazy-loads and caches the manifest data.
   *
   * @returns {Promise<Map>} Map from hostname to manifest entry.
   */
  async #getManifest() {
    if (this.#manifestMap) {
      return this.#manifestMap;
    }

    if (!this.#manifestPromise) {
      this.#manifestPromise = this.#loadManifest();
    }

    return this.#manifestPromise;
  }

  /**
   * Loads the manifest JSON and builds a hostname-to-entry map.
   *
   * @returns {Promise<Map>} Map from hostname to manifest entry.
   */
  async #loadManifest() {
    try {
      const response = await fetch(MANIFEST_PATH);
      if (!response.ok) {
        throw new Error(`Failed to load manifest: ${response.statusText}`);
      }

      const data = await response.json();
      const manifestMap = new Map();

      // The icons-only manifest is pre-sorted by rank from Android's full manifest
      for (const entry of data.domains) {
        const host = MerinoManifestProvider.stripCommonPrefixes(entry.url);
        if (host && !manifestMap.has(host)) {
          manifestMap.set(host, entry);
        }
      }

      this.#manifestMap = manifestMap;
      lazy.logger.info(
        `Loaded Merino manifest with ${manifestMap.size} entries`
      );
      return manifestMap;
    } catch (e) {
      lazy.logger.error("Error loading Merino manifest", e);
      this.#manifestMap = new Map();
      return this.#manifestMap;
    }
  }
}

// Export a singleton instance
export const MerinoManifest = new MerinoManifestProvider();
