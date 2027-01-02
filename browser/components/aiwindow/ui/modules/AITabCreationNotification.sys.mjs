/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  LanguageDetector:
    "moz-src:///toolkit/components/translations/LanguageDetector.sys.mjs",
  URILoadingHelper: "resource:///modules/URILoadingHelper.sys.mjs",
});

// Keep a long page title or reason from wrapping the infobar over several lines.
const MAX_REASON_LENGTH = 200;
const MAX_TITLE_LENGTH = 60;

/**
 * The infobar a window shows, whichever tab is selected, while a Smart Page
 * requested from a tab menu is created, then once it is ready to open or could
 * not be created. One instance follows one page.
 */
export class AITabCreationNotification {
  /** @type {ChromeWindow} */
  #win;

  /** @type {?Element} */
  #creating = null;

  /** What the bars call the page until it has its own title. */
  #title = "";

  /**
   * @param {ChromeWindow} win - The window the user asked for the page in.
   */
  constructor(win) {
    this.#win = win;
  }

  /**
   * Shows that the page is being created, in place of any bar the window still
   * shows for an earlier page that could not be created. Dismissing the bar
   * leaves creation running, so the ready bar still appears.
   *
   * @param {object} options
   * @param {() => void} options.onStop - Called when the user stops creation.
   * @param {string} options.title - What to call the page until it has its own
   *   title, here and if it could not be created.
   */
  async showCreating({ onStop, title }) {
    const box = this.#win.gNotificationBox;
    this.#title = this.#shorten(title, MAX_TITLE_LENGTH);
    for (const notification of box.allNotifications) {
      if (notification.getAttribute("value") == "aitab-failed") {
        notification.close();
      }
    }
    this.#creating = await box.appendNotification(
      "aitab-creating",
      {
        label: {
          "l10n-id": "smartwindow-aitab-creating-titled-notification",
          "l10n-args": { title: this.#title },
        },
        priority: box.PRIORITY_INFO_MEDIUM,
      },
      [
        {
          "l10n-id": "smartwindow-aitab-creating-notification-stop",
          callback: () => onStop(),
        },
      ]
    );
  }

  /**
   * Replaces the creating bar with one that opens the page.
   *
   * @param {object} page
   * @param {string} page.title
   * @param {string} page.viewerURL
   */
  async showReady({ title, viewerURL }) {
    this.#closeCreating();
    const box = this.#win.gNotificationBox;
    const notification = await box.appendNotification(
      "aitab-ready",
      {
        label: {
          "l10n-id": "smartwindow-aitab-ready-notification",
          "l10n-args": { title },
        },
        priority: box.PRIORITY_INFO_MEDIUM,
      },
      [
        {
          "l10n-id": "smartwindow-aitab-ready-notification-open-current",
          callback: () => this.#open(viewerURL, "current"),
        },
        {
          "l10n-id": "smartwindow-aitab-ready-notification-open-new",
          callback: () => this.#open(viewerURL, "new"),
        },
      ]
    );
    notification.setAttribute("type", "success");
  }

  /**
   * Replaces the creating bar with one saying the page could not be created.
   */
  async showFailed() {
    await this.#showFailure("smartwindow-aitab-failed-titled-notification");
  }

  /**
   * Replaces the creating bar with one saying the model declined to make a
   * page from these sources, as opposed to creation going wrong.
   *
   * @param {number} sourceCount - How many pages it was asked to use.
   * @param {string} [reason] - Why, in the model's words. Only shown when it's
   *   in the user's language, since the model writes in that of the sources.
   */
  async showDeclined(sourceCount, reason) {
    if (reason && (await this.#isInAppLanguage(reason))) {
      await this.#showFailure(
        "smartwindow-aitab-declined-reason-notification",
        { reason: this.#shorten(reason, MAX_REASON_LENGTH) }
      );
      return;
    }
    await this.#showFailure("smartwindow-aitab-declined-titled-notification", {
      sourceCount,
    });
  }

  /**
   * Replaces the creating bar with one saying none of the sources could be
   * read, because they have no text or haven't loaded.
   *
   * @param {number} sourceCount - How many pages it was asked to use.
   */
  async showUnreadable(sourceCount) {
    await this.#showFailure("smartwindow-aitab-unreadable-notification", {
      sourceCount,
    });
  }

  /**
   * @param {string} text
   * @returns {Promise<boolean>}
   */
  async #isInAppLanguage(text) {
    const { language } = await lazy.LanguageDetector.detectLanguage(text);
    const [detected, app] = [language, Services.locale.appLocale].map(tag =>
      new Intl.Locale(tag).maximize()
    );
    return detected.language == app.language && detected.script == app.script;
  }

  /**
   * @param {string} text
   * @param {number} maxLength
   * @returns {string}
   */
  #shorten(text, maxLength) {
    const characters = [...text];
    return characters.length > maxLength
      ? `${characters.slice(0, maxLength).join("").trimEnd()}…`
      : text;
  }

  /**
   * @param {string} l10nId - Has a heading and a message.
   * @param {object} [l10nArgs]
   */
  async #showFailure(l10nId, l10nArgs) {
    this.#closeCreating();
    const box = this.#win.gNotificationBox;
    const notification = await box.appendNotification("aitab-failed", {
      priority: box.PRIORITY_WARNING_MEDIUM,
    });
    // appendNotification takes no heading, so the bar is localized here.
    const { l10n } = notification.ownerDocument;
    l10n.setAttributes(notification, l10nId, {
      ...l10nArgs,
      title: this.#title,
    });
    await l10n.translateElements([notification]);
    notification.setAlertRole();
  }

  #closeCreating() {
    this.#creating?.close();
    this.#creating = null;
  }

  /**
   * @param {string} viewerURL
   * @param {"current"|"new"} openTarget - Relative to the tab selected now.
   */
  #open(viewerURL, openTarget) {
    const browser = this.#win.gBrowser.selectedBrowser;
    const { userContextId } = browser.browsingContext.originAttributes;
    lazy.URILoadingHelper.openTrustedLinkIn(
      this.#win,
      viewerURL,
      openTarget == "current" ? "current" : "tab",
      {
        targetBrowser: browser,
        userContextId,
        forceForeground: true,
        relatedToCurrent: true,
      }
    );
    Glean.smartWindow.aitabOpen.record({
      open_target: openTarget,
      card_state: "notification",
    });
  }
}
