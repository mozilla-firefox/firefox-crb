/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { LightweightThemeManager } = ChromeUtils.importESModule(
  "resource://gre/modules/LightweightThemeManager.sys.mjs"
);

import { AboutAddonsHTMLElement } from "../aboutaddons-utils.mjs";

const THEME_UPDATE_TOPIC = "lightweight-theme-styling-update";

class ThemeColorSchemeNotice extends AboutAddonsHTMLElement {
  #themeObserver = {
    observe: () => this.render(),
    QueryInterface: ChromeUtils.generateQI(["nsIObserver"]),
  };

  static get markup() {
    return `
      <template>
        <moz-message-bar
          data-l10n-id="theme-color-scheme-notice"
          data-l10n-attrs="message"
          dismissable
        >
        </moz-message-bar>
      </template>
    `;
  }

  connectedCallback() {
    Services.obs.addObserver(this.#themeObserver, THEME_UPDATE_TOPIC);
    this.render();
  }

  disconnectedCallback() {
    Services.obs.removeObserver(this.#themeObserver, THEME_UPDATE_TOPIC);
  }

  // Dismissing removes the message bar, so this shows it again on theme changes.
  render() {
    this.hidden = LightweightThemeManager.themeFollowsSystemColorScheme;
    if (!this.hidden && this.childElementCount == 0) {
      this.appendChild(ThemeColorSchemeNotice.fragment);
    }
  }
}
customElements.define("theme-color-scheme-notice", ThemeColorSchemeNotice);
