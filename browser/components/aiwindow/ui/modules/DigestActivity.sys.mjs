/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AITab: "moz-src:///browser/components/aiwindow/models/aitab/AITab.sys.mjs",
  BrowserUtils: "resource://gre/modules/BrowserUtils.sys.mjs",
  BrowserWindowTracker: "resource:///modules/BrowserWindowTracker.sys.mjs",
  DIGEST_REPORT_GENERATION_STATUS:
    "moz-src:///browser/components/aiwindow/models/memories/digests/DigestConstants.sys.mjs",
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
export const DIGEST_CREATE_FAILED = "smartwindow-digest-create-failed";

const PREF_DIGESTS = "browser.smartwindow.memories.dailyDigest.enabled";
const PREF_MEMORIES_CONVERSATION =
  "browser.smartwindow.memories.generateFromConversation";
const PREF_MEMORIES_HISTORY =
  "browser.smartwindow.memories.generateFromHistory";

const _clearedHighlightDigestIds = new Set();
const _unseenCreateFailures = [];
const _enabledAtByDigestId = new Map();

/**
 * @returns {object} The observer topic for each listener addListeners takes.
 */
function listenerTopics() {
  return {
    onEnabled: DIGEST_ENABLED,
    onDismissed: DIGEST_DISMISSED,
    onCreateFailed: DIGEST_CREATE_FAILED,
    onHighlightCleared: DIGEST_HIGHLIGHT_CLEARED,
    onReportFinished: lazy.DIGEST_REPORT_GENERATION_STATUS.FINISHED,
  };
}

/**
 * @param {object} digest - A stored digest
 * @returns {boolean} Whether the digest has a finished report.
 */
function hasReport(digest) {
  return digest.ai_tab_slug.some(({ ran_at }) => ran_at !== null);
}

/**
 * Whether opening a digest should start a new report, when none is running:
 * always for an on-demand digest, and for a scheduled one only if it has no
 * finished report yet or an edit no finished report has used.
 *
 * @param {object} digest - A stored digest
 * @returns {boolean}
 */
function needsNewReport(digest) {
  if (lazy.DigestManager.isGeneratingReport(digest.id)) {
    return false;
  }
  const onDemand =
    digest.schedule?.type === lazy.DIGEST_SCHEDULE_TYPE.ON_DEMAND;
  return onDemand || digest.edited_at !== null || !hasReport(digest);
}

/**
 * Whether an enabled digest's first report started but never finished, such
 * as when the browser quit while it ran.
 *
 * @param {object} digest - An enabled digest
 * @returns {boolean}
 */
function isFirstReportCutOff(digest) {
  return (
    !hasReport(digest) && !lazy.DigestManager.isGeneratingReport(digest.id)
  );
}

/**
 * Shows a digest's new report in the tabs that were showing its report. A
 * first report reloads its page; a later one replaces the old report in the
 * tab and in its history.
 *
 * @param {object} before - The digest when its report started.
 * @param {object} after - The digest once its report finished.
 */
function showNewReport(before, after) {
  const shownURL = DigestActivity.getReportURL(before);
  const newURL = DigestActivity.getReportURL(after);
  const firstReport = !hasReport(before);
  if (newURL === shownURL && !firstReport) {
    return;
  }
  for (const win of lazy.BrowserWindowTracker.orderedWindows) {
    for (const browser of win.gBrowser.browsers) {
      if (browser.currentURI?.spec !== shownURL) {
        continue;
      }
      if (newURL === shownURL) {
        browser.reload();
      } else {
        browser.loadURI(Services.io.newURI(newURL), {
          triggeringPrincipal:
            Services.scriptSecurityManager.getSystemPrincipal(),
          loadFlags: Ci.nsIWebNavigation.LOAD_FLAGS_REPLACE_HISTORY,
        });
      }
    }
  }
}

export const DigestActivity = {
  DIGEST_HIGHLIGHT_CLEARED,
  DIGEST_DISMISSED,
  DIGEST_ENABLED,
  DIGEST_CREATE_FAILED,

  // Core handlers

  /**
   * Whether digests show: the digest pref is on and memories are on.
   *
   * @returns {boolean}
   */
  isEnabled() {
    return (
      Services.prefs.getBoolPref(PREF_DIGESTS, false) &&
      (Services.prefs.getBoolPref(PREF_MEMORIES_CONVERSATION, false) ||
        Services.prefs.getBoolPref(PREF_MEMORIES_HISTORY, false))
    );
  },

  /**
   * Builds the digest prompts and the "Create a digest" menu that start the
   * full-page starter row. A digest whose first report was cut off goes back
   * to the suggestions.
   *
   * @returns {Promise<object[]>} Starters for each enabled digest, newest
   *   first, then the menu when there are suggestions to list.
   */
  async getStarters() {
    const digests = [];
    for (const digest of await lazy.DigestManager.getEnabledDigests()) {
      if (isFirstReportCutOff(digest)) {
        await lazy.DigestManager.returnDigestToSuggestions(digest.id);
      } else {
        digests.push(digest);
      }
    }
    digests.sort((a, b) => b.enabled_at - a.enabled_at);
    const starters = digests.map(digest => ({
      type: "digest",
      id: digest.id,
      title: digest.title,
      text: digest.title,
      status: digest.status,
      url: this.getReportURL(digest),
      highlightExpiresAt: this.getHighlightExpiresAt(digest),
    }));
    const suggestions = await this.getCreateMenuSuggestions();
    if (suggestions.length) {
      starters.push({ type: "digest-create", suggestions });
    }
    return starters;
  },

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
   * Observes digest changes made in any window, for each listener given. Each
   * listener is called as an observer, with the digest's ID as its data.
   *
   * @param {object} listeners
   * @param {Function} [listeners.onEnabled] - A digest was enabled.
   * @param {Function} [listeners.onDismissed] - A digest was dismissed.
   * @param {Function} [listeners.onCreateFailed] - A new digest's first report
   *   failed.
   * @param {Function} [listeners.onHighlightCleared] - A digest's highlight
   *   ended.
   * @param {Function} [listeners.onReportFinished] - A digest's report
   *   finished, whether or not it made a new report.
   */
  addListeners(listeners) {
    for (const [name, topic] of Object.entries(listenerTopics())) {
      if (listeners[name]) {
        Services.obs.addObserver(listeners[name], topic);
      }
    }
  },

  /**
   * Stops observing with the listeners given to addListeners.
   *
   * @param {object} listeners - The same listeners given to addListeners.
   */
  removeListeners(listeners) {
    for (const [name, topic] of Object.entries(listenerTopics())) {
      if (listeners[name]) {
        Services.obs.removeObserver(listeners[name], topic);
      }
    }
  },

  /**
   * Starts a new digest's first report. If it fails or finds nothing, the
   * digest goes back to the suggestions.
   *
   * @param {object} digest - The digest, just enabled.
   */
  startFirstReport(digest) {
    const report = lazy.DigestManager.refreshDigestReport(digest.id);
    followReport(digest, report).catch(error => {
      console.error("Could not finish a digest's first report", error);
    });
  },

  /**
   * Starts a new report for a digest when it needs one, then opens the report
   * its prompt or toast links to, in the current tab, a new tab or a new
   * window, based on the click.
   *
   * @param {MouseEvent} event - The click or middle click on the link
   * @param {string} digestId
   */
  async runDigestGeneration(event, digestId) {
    event.preventDefault();
    const link = event.currentTarget;
    const where = lazy.BrowserUtils.whereToOpenLink(event);
    try {
      const digest = await lazy.DigestManager.getDigestById(digestId);
      if (digest && needsNewReport(digest)) {
        const report = lazy.DigestManager.refreshDigestReport(digestId);
        followReport(digest, report).catch(error => {
          console.error("Could not finish a digest report", error);
        });
      }
    } catch (error) {
      console.error("Could not start a digest report", error);
    }
    lazy.URILoadingHelper.openTrustedLinkIn(
      link.documentGlobal.browsingContext.topChromeWindow,
      link.href,
      where
    );
  },

  /**
   * Shows a digest toast in `document`.
   *
   * @param {Document} document
   * @param {object} properties - The toast's type, mode and digest.
   */
  showToast(document, properties) {
    const toast = document.createElement("smartwindow-digest-toast");
    Object.assign(toast, properties);
    document.body.append(toast);
  },

  /**
   * Removes a dismissed digest's pill from every window.
   *
   * @param {string} digestId
   */
  dismiss(digestId) {
    Services.obs.notifyObservers(null, DIGEST_DISMISSED, digestId);
  },

  // Highlight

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

  // Error handling

  /**
   * The new digests whose first report failed since this was last asked, so a
   * toast should say so.
   *
   * @returns {object[]} The digests as they were before their first report.
   */
  takeCreateFailures() {
    return _unseenCreateFailures.splice(0);
  },

  /**
   * Shows a toast in `document` for each new digest whose first report
   * failed.
   *
   * @param {Document} document
   */
  showCreateFailures(document) {
    for (const digest of this.takeCreateFailures()) {
      this.showToast(document, { type: "error", mode: "default", digest });
    }
  },
};

/**
 * Waits for a digest's report. A new report shows in the tabs that showed the
 * digest's report. If the digest still has no report, it goes back to the
 * suggestions, and every window hears of it through DIGEST_CREATE_FAILED. The
 * failure waits for takeCreateFailures.
 *
 * @param {object} digest - The digest before its report.
 * @param {Promise} report - The report's run.
 */
async function followReport(digest, report) {
  try {
    await report;
  } catch (error) {
    console.error("Could not make a digest report", error);
  }
  if (await lazy.DigestManager.returnDigestToSuggestions(digest.id)) {
    _unseenCreateFailures.push(digest);
    Services.obs.notifyObservers(null, DIGEST_CREATE_FAILED, digest.id);
    return;
  }
  const updated = await lazy.DigestManager.getDigestById(digest.id);
  if (updated && hasReport(updated)) {
    showNewReport(digest, updated);
  }
}
