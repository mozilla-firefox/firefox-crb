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
import { pageInfo } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs";

/**
 * @import { PageInfo } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs"
 * @import { ToolbarAction } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsCatalog.sys.mjs"
 */

const lazy = XPCOMUtils.declareLazy({
  AIWindow:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindow.sys.mjs",
  MonitorPanel:
    "moz-src:///browser/components/aiwindow/ui/modules/MonitorPanel.sys.mjs",
});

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
        }),
    }
  );
}

/**
 * @param {MozBrowser} browser
 * @param {PageInfo} info
 * @returns {?ToolbarAction} Makes the Smart Page the page's kind makes from
 *   it.
 */
function smartPageAction(browser, info) {
  const win = browser.documentGlobal;
  const kind = KINDS[info.kind];
  if (!ACTION_TYPES.smart_page.available(win) || !kind) {
    return null;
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
 * @param {(browser: MozBrowser) => void} onChange - Called when something the
 *   actions depend on changes, like what the page declares.
 * @returns {ToolbarAction[]} The page's local actions.
 */
export function localActions(browser, onChange) {
  const info = pageInfo(browser, onChange);
  return [
    smartPageAction(browser, info),
    watchAction(browser, info),
    info.steps &&
      KINDS[info.kind].jump && {
        ...jumpAction(browser.documentGlobal, undefined, info.steps),
        l10nId: KINDS[info.kind].jump,
      },
  ].filter(Boolean);
}
