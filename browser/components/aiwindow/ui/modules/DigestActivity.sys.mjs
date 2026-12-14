/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  DigestManager:
    "moz-src:///browser/components/aiwindow/models/memories/digests/DigestManager.sys.mjs",
});

export const DIGEST_HIGHLIGHT_DURATION_MS = 20 * 60 * 1000;
export const DIGEST_HIGHLIGHT_CLEARED = "smartwindow-digest-highlight-cleared";
export const DIGEST_DISMISSED = "smartwindow-digest-dismissed";
export const DIGEST_ENABLED = "smartwindow-digest-enabled";

const PREF_RECENTLY_ENABLED_IDS =
  "browser.smartwindow.memories.digests.recentlyEnabledIds";

const _clearedHighlightDigestIds = new Set();
const _enabledAtByDigestId = new Map();

/**
 * @returns {string[]} IDs of enabled digests, most recently enabled first.
 */
function getRecentlyEnabledIds() {
  try {
    const ids = JSON.parse(
      Services.prefs.getStringPref(PREF_RECENTLY_ENABLED_IDS, "[]")
    );
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}

export const DigestActivity = {
  DIGEST_HIGHLIGHT_CLEARED,
  DIGEST_DISMISSED,
  DIGEST_ENABLED,

  /**
   * Loads the suggestions the "Create a digest" menu lists: suggested digests
   * without an ai_tab_slug, since those get their own "Try this" prompt.
   *
   * @returns {Promise<object[]>} Suggested digests, strongest first.
   */
  async getCreateMenuSuggestions() {
    const suggestions = await lazy.DigestManager.getSuggestedDigests();
    return suggestions.filter(({ ai_tab_slug }) => !ai_tab_slug?.length);
  },

  /**
   * Starts a digest's highlight, moves it to the front of the recently enabled
   * IDs, and tells every window the digest is enabled. Call it when the digest
   * is enabled.
   *
   * @param {string} digestId
   */
  markEnabled(digestId) {
    _enabledAtByDigestId.set(digestId, Date.now());
    _clearedHighlightDigestIds.delete(digestId);
    Services.prefs.setStringPref(
      PREF_RECENTLY_ENABLED_IDS,
      JSON.stringify([
        digestId,
        ...getRecentlyEnabledIds().filter(id => id !== digestId),
      ])
    );
    Services.obs.notifyObservers(null, DIGEST_ENABLED, digestId);
  },

  /**
   * Sorts digests so the most recently enabled come first. Digests not in the
   * recently enabled IDs keep their order after them.
   *
   * @param {{id: string}[]} digests
   * @returns {{id: string}[]}
   */
  sortByRecentlyEnabled(digests) {
    const order = getRecentlyEnabledIds();
    const rank = ({ id }) => {
      const index = order.indexOf(id);
      return index === -1 ? order.length : index;
    };
    return digests.toSorted((a, b) => rank(a) - rank(b));
  },

  /**
   * A digest enabled this session is highlighted for
   * DIGEST_HIGHLIGHT_DURATION_MS, until its prompt is first clicked in any
   * window, or until the browser restarts.
   *
   * @param {{id: string}} digest
   * @returns {number} Epoch milliseconds when the highlight ends, or 0 for no
   *   highlight.
   */
  getHighlightExpiresAt({ id }) {
    const enabledAt = _enabledAtByDigestId.get(id);
    if (!enabledAt || _clearedHighlightDigestIds.has(id)) {
      return 0;
    }
    return enabledAt + DIGEST_HIGHLIGHT_DURATION_MS;
  },

  /**
   * Clears a digest's highlight in every window for the rest of the session.
   *
   * @param {string} digestId
   */
  clearHighlight(digestId) {
    if (_clearedHighlightDigestIds.has(digestId)) {
      return;
    }
    _clearedHighlightDigestIds.add(digestId);
    Services.obs.notifyObservers(null, DIGEST_HIGHLIGHT_CLEARED, digestId);
  },

  /**
   * Removes a dismissed digest from the recently enabled IDs and its pill from
   * every window.
   *
   * @param {string} digestId
   */
  dismiss(digestId) {
    const ids = getRecentlyEnabledIds();
    if (ids.includes(digestId)) {
      Services.prefs.setStringPref(
        PREF_RECENTLY_ENABLED_IDS,
        JSON.stringify(ids.filter(id => id !== digestId))
      );
    }
    Services.obs.notifyObservers(null, DIGEST_DISMISSED, digestId);
  },
};
