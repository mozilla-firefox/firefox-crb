/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AITab: "moz-src:///browser/components/aiwindow/models/aitab/AITab.sys.mjs",
  BrowserUtils: "resource://gre/modules/BrowserUtils.sys.mjs",
  DIGEST_SCHEDULE_TYPE:
    "moz-src:///browser/components/aiwindow/models/memories/digests/DigestConstants.sys.mjs",
  DigestManager:
    "moz-src:///browser/components/aiwindow/models/memories/digests/DigestManager.sys.mjs",
  URILoadingHelper: "resource:///modules/URILoadingHelper.sys.mjs",
});

export const DIGEST_HIGHLIGHT_DURATION_MS = 20 * 60 * 1000;
export const DIGEST_HIGHLIGHT_CLEARED = "smartwindow-digest-highlight-cleared";
export const DIGEST_DISMISSED = "smartwindow-digest-dismissed";
export const DIGEST_ENABLED = "smartwindow-digest-enabled";

const _clearedHighlightDigestIds = new Set();
const _enabledAtByDigestId = new Map();

export const DigestActivity = {
  DIGEST_HIGHLIGHT_CLEARED,
  DIGEST_DISMISSED,
  DIGEST_ENABLED,

  /**
   * @param {object} digest - A stored digest
   * @returns {string} The URL of the digest's latest report, or of the error
   *   page if it has none.
   */
  getReportURL(digest) {
    const slug = digest.ai_tab_slug.at(-1)?.slug ?? "error";
    return lazy.AITab.buildViewerURL(slug);
  },

  /**
   * Opens the report a digest link points to, in the current tab, a new tab
   * or a new window, based on the click's modifier keys.
   *
   * @param {MouseEvent} event - The click on the link
   */
  openReport(event) {
    event.preventDefault();
    const link = event.currentTarget;
    lazy.URILoadingHelper.openTrustedLinkIn(
      link.documentGlobal.browsingContext.topChromeWindow,
      link.href,
      lazy.BrowserUtils.whereToOpenLink(event)
    );
  },

  /**
   * Opens a digest from its prompt, like openReport, after starting a new
   * report when the digest needs one. The report page then shows the update.
   *
   * @param {MouseEvent} event - The click on the prompt's link
   * @param {string} digestId
   */
  async openDigest(event, digestId) {
    event.preventDefault();
    const link = event.currentTarget;
    const where = lazy.BrowserUtils.whereToOpenLink(event);
    await this.refreshBeforeOpening(digestId);
    lazy.URILoadingHelper.openTrustedLinkIn(
      link.documentGlobal.browsingContext.topChromeWindow,
      link.href,
      where
    );
  },

  /**
   * Starts a new report for a digest about to be opened from its prompt, if
   * it needs one: always for an on-demand digest, and for a scheduled one only
   * if it has an edit no report has run with yet. A report already running for
   * it is joined instead.
   *
   * @param {string} digestId
   * @returns {Promise<boolean>} Whether a report started.
   */
  async refreshBeforeOpening(digestId) {
    try {
      const digest = await lazy.DigestManager.getDigestById(digestId);
      if (!digest) {
        return false;
      }
      const onDemand =
        digest.schedule?.type === lazy.DIGEST_SCHEDULE_TYPE.ON_DEMAND;
      if (!onDemand && digest.edited_at === null) {
        return false;
      }
      lazy.DigestManager.generateDigestReport(digestId).catch(error => {
        console.error("Could not refresh a digest report", error);
      });
      return true;
    } catch (error) {
      console.error("Could not refresh a digest before opening it", error);
      return false;
    }
  },

  /**
   * Loads the suggestions the "Create a digest" menu lists: every suggested
   * digest except the best one with a pregenerated report, which gets its own
   * "Try this" prompt.
   *
   * @returns {Promise<object[]>} Suggested digests, in stored order.
   */
  async getCreateMenuSuggestions() {
    const { other } = await lazy.DigestManager.getSuggestedDigests();
    return other;
  },

  /**
   * Starts a digest's highlight and tells every window the digest is enabled.
   * Call it when the digest is enabled.
   *
   * @param {string} digestId
   */
  markEnabled(digestId) {
    _enabledAtByDigestId.set(digestId, Date.now());
    _clearedHighlightDigestIds.delete(digestId);
    Services.obs.notifyObservers(null, DIGEST_ENABLED, digestId);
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
   * Removes a dismissed digest's pill from every window.
   *
   * @param {string} digestId
   */
  dismiss(digestId) {
    Services.obs.notifyObservers(null, DIGEST_DISMISSED, digestId);
  },
};
