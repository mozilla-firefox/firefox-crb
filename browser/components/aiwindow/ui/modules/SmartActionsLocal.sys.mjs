/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Local actions: what fits the page, found on the device, so showing them
 * sends nothing.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";
import {
  ACTION_TYPES,
  jumpAction,
  smartPageSuggestion,
  watchSuggestion,
} from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsCatalog.sys.mjs";
import { KINDS } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsKinds.sys.mjs";
import {
  pageDocumentKey,
  pageInfo,
} from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs";

/**
 * @import { PageInfo } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs"
 * @import { ToolbarAction } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsCatalog.sys.mjs"
 */

const lazy = XPCOMUtils.declareLazy({
  AITab: "moz-src:///browser/components/aiwindow/models/aitab/AITab.sys.mjs",
  AIWindow:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindow.sys.mjs",
  AIWindowUI:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindowUI.sys.mjs",
  BrowserUtils: "resource://gre/modules/BrowserUtils.sys.mjs",
  JourneyManager:
    "moz-src:///browser/components/aiwindow/models/memories/journeys/JourneyManager.sys.mjs",
  MonitorPanel:
    "moz-src:///browser/components/aiwindow/ui/modules/MonitorPanel.sys.mjs",
  NimbusFeatures: "resource://nimbus/ExperimentAPI.sys.mjs",
  ResumeActivity:
    "moz-src:///browser/components/aiwindow/ui/modules/ResumeActivity.sys.mjs",
  SearchService: "moz-src:///toolkit/components/search/SearchService.sys.mjs",
  console: () =>
    console.createInstance({
      logModule: "SmartActionsLocal",
      maxLogLevelPref: "browser.smartwindow.actionsToolbar.logLevel",
    }),
  memoriesFromConversation: {
    pref: "browser.smartwindow.memories.generateFromConversation",
  },
  memoriesFromHistory: {
    pref: "browser.smartwindow.memories.generateFromHistory",
  },
});

/**
 * The journey matching each browser's page, by the document it matched for.
 *
 * @type {WeakMap<MozBrowser, {
 *   key: string, journey: ?object,
 *   previewIcons?: Array<{iconSrc: string}>
 * }>}
 */
const pageJourneys = new WeakMap();

/**
 * @returns {boolean} Whether the toolbar offers to pick up a journey matching
 *   the page, which needs memories and the resume activity feature.
 */
export function offersJourneys() {
  return (
    (lazy.memoriesFromConversation || lazy.memoriesFromHistory) &&
    (lazy.NimbusFeatures.smartWindow.getVariable("resumeActivity") ?? true)
  );
}

/**
 * @param {string} memoryId
 * @param {MozTabbrowserTab} tab
 * @returns {boolean} Whether the journey was dismissed, snoozed or resumed
 *   into the tab, so isn't offered there.
 */
function isJourneyHidden(memoryId, tab) {
  return (
    lazy.ResumeActivity.getJourneysResumedIn(tab).has(memoryId) ||
    lazy.ResumeActivity.isMemoryDismissed(memoryId) ||
    lazy.JourneyManager.isStoredJourneySuppressed(memoryId)
  );
}

/**
 * @param {MozBrowser} browser
 * @param {(browser: MozBrowser) => void} onChange - Called once a journey
 *   matches the page, which takes a history lookup.
 * @returns {?ToolbarAction} Picks up the journey the page belongs to, in the
 *   sidebar.
 */
function journeyAction(browser, onChange) {
  if (!offersJourneys()) {
    return null;
  }
  const win = browser.documentGlobal;
  const tab = win.gBrowser.getTabForBrowser(browser);
  const key = pageDocumentKey(browser);
  let entry = pageJourneys.get(browser);
  if (entry?.key !== key) {
    entry = { key, journey: null };
    pageJourneys.set(browser, entry);
    const excludeIds = new Set([
      ...lazy.ResumeActivity.getJourneysResumedIn(tab),
      ...lazy.ResumeActivity.getDismissedMemoryIds(),
    ]);
    lazy.JourneyManager.suggestJourneyForUrls(
      [browser.currentURI.specIgnoringRef],
      { excludeIds }
    )
      .then(journey => {
        if (journey && pageJourneys.get(browser) === entry) {
          entry.journey = journey;
          entry.previewIcons = journey.content.previewTabs.map(({ url }) => ({
            iconSrc: `page-icon:${url}`,
          }));
          onChange(browser);
        }
      })
      .catch(error => lazy.console.error("Failed to match a journey:", error));
  }
  const { journey } = entry;
  if (!journey || isJourneyHidden(journey.memory.id, tab)) {
    return null;
  }
  return {
    type: "resume",
    label: journey.content.headline,
    l10nId: "suggestions-bar-resume-journey",
    l10nArgs: { headline: journey.content.headline },
    iconSrc: "chrome://browser/skin/history.svg",
    previewIcons: entry.previewIcons,
    run: () => lazy.AIWindowUI.resumeJourneyInSidebar(win, journey),
  };
}

/**
 * @param {MozBrowser} browser
 * @param {PageInfo} info
 * @returns {?ToolbarAction} Opens the monitor create form on a page that
 *   changes over time.
 */
function watchAction(browser, info) {
  const win = browser.documentGlobal;
  if (!ACTION_TYPES.watch.available(win)) {
    return null;
  }
  const [l10nId, conditionId, l10nArgs] = KINDS[info.kind]?.watch?.(info) || [];
  return (
    l10nId && {
      ...watchSuggestion(win),
      l10nId,
      l10nArgs,
      run: async () =>
        lazy.MonitorPanel.showCreateForm(win, {
          condition: await win.document.l10n.formatValue(conditionId, l10nArgs),
          source: "suggestions_bar",
        }),
    }
  );
}

/**
 * @param {ChromeWindow} win
 * @param {string} kind
 * @param {(browser: MozBrowser) => void} onChange - As for localActions.
 * @returns {MozBrowser[]} The window's browsers showing a page of that kind.
 */
function sameKindBrowsers(win, kind, onChange) {
  return win.gBrowser.tabs
    .filter(
      tab => !tab.closing && pageInfo(tab.linkedBrowser, onChange).kind == kind
    )
    .map(tab => tab.linkedBrowser);
}

/**
 * @param {nsIURI} uri
 * @returns {string} Its site, like amazon.com for www.amazon.com.
 */
function siteName(uri) {
  return lazy.BrowserUtils.formatURIForDisplay(uri, { onlyBaseDomain: true });
}

/**
 * @param {MozBrowser} browser
 * @param {PageInfo} info
 * @param {(browser: MozBrowser) => void} onChange - As for localActions.
 * @returns {?ToolbarAction} Makes a Smart Page comparing the open pages of
 *   this kind, naming a single other by brand, first word or site, or else
 *   the one this page's kind makes.
 */
function smartPageAction(browser, info, onChange) {
  const win = browser.documentGlobal;
  const kind = KINDS[info.kind];
  if (!ACTION_TYPES.smart_page.available(win) || !kind) {
    return null;
  }
  const browsers = kind.compare
    ? sameKindBrowsers(win, info.kind, onChange)
    : [];
  const count = lazy.AITab.selectContextUrls(
    browsers.map(({ currentURI }) => currentURI.specIgnoringRef)
  ).length;
  if (count >= 2) {
    const others = browsers.filter(candidate => candidate != browser);
    const other = count == 2 && others.length == 1 && others[0];
    const otherInfo = other && pageInfo(other, onChange);
    let name = otherInfo?.brand != info.brand && otherInfo?.brand;
    if (!name && otherInfo?.line != info.line) {
      name = otherInfo.line;
    }
    // The site comes from the address, so it's named even with nothing
    // declared, like on a store's page.
    const site = other && siteName(other.currentURI);
    if (!name && site != siteName(browser.currentURI)) {
      name = site;
    }
    return {
      ...smartPageSuggestion(win),
      ...(name
        ? { l10nId: "suggestions-bar-compare-with", l10nArgs: { name } }
        : { l10nId: "suggestions-bar-compare", l10nArgs: { count } }),
      // The tabs can change while the button shows the same count.
      run: () =>
        lazy.AIWindow.createAITab(
          win,
          sameKindBrowsers(win, info.kind, onChange).map(
            ({ currentURI }) => currentURI.specIgnoringRef
          ),
          "toolbar"
        ),
    };
  }
  const [l10nId, l10nArgs] = kind.smartPage?.(info) || [];
  const url = browser.currentURI.specIgnoringRef;
  return (
    l10nId && {
      ...smartPageSuggestion(win),
      l10nId,
      l10nArgs,
      run: async () =>
        lazy.AIWindow.createAITab(
          win,
          [url],
          "toolbar",
          await win.document.l10n.formatValue(`${l10nId}-focus`, l10nArgs)
        ),
    }
  );
}

/**
 * @param {MozBrowser} browser
 * @returns {?ToolbarAction} Goes back to the search results this tab came
 *   from, when they are further back than the Back button goes.
 */
function backToResultsAction(browser) {
  const history = browser.browsingContext.sessionHistory;
  const isResults = index =>
    !!lazy.SearchService.parseSubmissionURL(
      history.getEntryAtIndex(index).URI.spec
    )?.terms;
  // Back already goes there, or this is a search itself.
  if (
    isResults(history.index) ||
    (history.index >= 1 && isResults(history.index - 1))
  ) {
    return null;
  }
  for (let index = history.index - 2; index >= 0; index--) {
    if (isResults(index)) {
      return {
        l10nId: "suggestions-bar-back-to-results",
        iconSrc: "chrome://browser/skin/back.svg",
        run: () => {
          browser.gotoIndex(index);
          browser.focus();
        },
      };
    }
  }
  return null;
}

/**
 * @param {MozBrowser} browser
 * @param {(browser: MozBrowser) => void} onChange - Called when something the
 *   actions depend on changes, like what the page declares.
 * @returns {ToolbarAction[]} The page's local actions.
 */
export function localActions(browser, onChange) {
  const info = pageInfo(browser, onChange);
  return [
    backToResultsAction(browser),
    journeyAction(browser, onChange),
    smartPageAction(browser, info, onChange),
    watchAction(browser, info),
    info.steps &&
      KINDS[info.kind].jump && {
        ...jumpAction(browser.documentGlobal, undefined, info.steps),
        l10nId: KINDS[info.kind].jump,
      },
  ]
    .filter(Boolean)
    .map(action => ({ ...action, source: "local" }));
}

/**
 * @param {MozBrowser} browser
 * @param {(browser: MozBrowser) => void} onChange - As for localActions.
 * @returns {boolean} Whether the page's actions depend on the window's other
 *   tabs, as comparing the open pages of its kind does.
 */
export function dependsOnOtherTabs(browser, onChange) {
  return !!KINDS[pageInfo(browser, onChange).kind]?.compare;
}
