/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  JOURNEY_DISMISSED_TOPIC:
    "moz-src:///browser/components/aiwindow/models/memories/journeys/JourneyManager.sys.mjs",
});

// Lets a tab drop the starter of a journey just resumed into it.
export const JOURNEY_RESUMED_TOPIC = "smartwindow-journey-resumed";

// Process-wide PUWYLO state shared across AI Window tabs and windows.
const _dismissedResumeMemoryIds = new Set();
let _resumeSectionHiddenForSession = false;
const _resumedJourneyIdsByTab = new WeakMap();

export const ResumeActivity = {
  /**
   * Picking a journey up again where it was just picked up is noise.
   *
   * @param {string} memoryId
   * @param {Array<MozTabbrowserTab>} tabs
   */
  markTabsResumedFrom(memoryId, tabs) {
    for (const tab of tabs) {
      let ids = _resumedJourneyIdsByTab.get(tab);
      if (!ids) {
        ids = new Set();
        _resumedJourneyIdsByTab.set(tab, ids);
      }
      ids.add(memoryId);
    }
    Services.obs.notifyObservers(
      { wrappedJSObject: { tabs } },
      JOURNEY_RESUMED_TOPIC,
      memoryId
    );
  },

  /**
   * @param {MozTabbrowserTab} tab
   * @returns {Set<string>} Memory ids of journeys resumed into the tab.
   */
  getJourneysResumedIn(tab) {
    return _resumedJourneyIdsByTab.get(tab) ?? new Set();
  },

  /**
   * Marks a resume pill as dismissed for this session.
   * Remove with the pill fallback in Bug 2077652.
   *
   * @param {string} memoryId
   */
  dismissMemory(memoryId) {
    _dismissedResumeMemoryIds.add(memoryId);
    Services.obs.notifyObservers(null, lazy.JOURNEY_DISMISSED_TOPIC, memoryId);
  },

  /**
   * @returns {Set<string>} Memory ids dismissed this session.
   */
  getDismissedMemoryIds() {
    return new Set(_dismissedResumeMemoryIds);
  },

  /**
   * @param {string} memoryId
   * @returns {boolean} Whether the memory was dismissed this session.
   */
  isMemoryDismissed(memoryId) {
    return _dismissedResumeMemoryIds.has(memoryId);
  },

  /**
   * Hides empty resume states across AI Window tabs until suggestions become
   * available or the browser restarts.
   *
   * TODO Bug 2064698: Persist this state and use journey availability
   * instead of a locally tracked flag.
   */
  hideSectionForSession() {
    _resumeSectionHiddenForSession = true;
  },

  /**
   * Clears a previous empty-state hide when suggestions become available.
   */
  clearSectionHiddenForSession() {
    _resumeSectionHiddenForSession = false;
  },

  /**
   * @returns {boolean} Whether the resume section was hidden this session.
   */
  isSectionHiddenForSession() {
    return _resumeSectionHiddenForSession;
  },
};
