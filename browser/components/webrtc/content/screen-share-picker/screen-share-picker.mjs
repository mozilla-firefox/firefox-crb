/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { html } from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://global/content/elements/moz-button.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://global/content/elements/moz-segmented-control.mjs";

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs"
);

/**
 * Lets the user choose a tab, window or screen to share. Fires
 * "screen-share-picker:close" when the user asks to close the picker without
 * sharing.
 */
export class ScreenSharePicker extends MozLitElement {
  static properties = {
    // The host name of the site requesting to share the screen.
    host: { type: String },
    // The selected share type: "tab", "window", "screen", or null if none.
    sourceType: { type: String },
  };

  constructor() {
    super();
    this.sourceType = null;
  }

  #onClose() {
    this.dispatchEvent(new CustomEvent("screen-share-picker:close"));
  }

  #onSourceTypeChange(event) {
    this.sourceType = event.currentTarget.value;
  }

  sourceTypeTemplate() {
    if (AppConstants.platform != "win") {
      return "";
    }
    return html`
      <moz-segmented-control
        class="source-type-control"
        name="source-type"
        deck="source-type-deck"
        data-l10n-id="screen-share-picker-source-type"
        .value=${this.sourceType}
        @change=${this.#onSourceTypeChange}
      >
        <moz-segmented-control-item
          value="tab"
          iconsrc="chrome://browser/skin/tabs.svg"
          data-l10n-id="screen-share-picker-source-type-tab"
        ></moz-segmented-control-item>
        <moz-segmented-control-item
          value="window"
          iconsrc="chrome://browser/skin/window.svg"
          data-l10n-id="screen-share-picker-source-type-window"
        ></moz-segmented-control-item>
        <moz-segmented-control-item
          value="screen"
          iconsrc="chrome://browser/skin/device-desktop.svg"
          data-l10n-id="screen-share-picker-source-type-screen"
        ></moz-segmented-control-item>
      </moz-segmented-control>
      <named-deck id="source-type-deck" selected-view=${this.sourceType}>
        <section name="tab">Tab sharing section</section>
        <section name="window">Window sharing section</section>
        <section name="screen">Screen sharing section</section>
      </named-deck>
    `;
  }

  render() {
    return html`
      <link
        rel="stylesheet"
        href="chrome://global/skin/design-system/text-and-typography.css"
      />
      <link
        rel="stylesheet"
        href="chrome://browser/content/webrtc/screen-share-picker.css"
      />
      <moz-button
        class="close-button"
        type="icon ghost"
        iconsrc="chrome://global/skin/icons/close.svg"
        data-l10n-id="screen-share-picker-close-button"
        @click=${this.#onClose}
      ></moz-button>
      <header>
        ${this.host
          ? html`<h2
              class="heading-xlarge"
              data-l10n-id="screen-share-picker-heading"
              data-l10n-args=${JSON.stringify({ host: this.host })}
            ></h2>`
          : ""}
        <p data-l10n-id="screen-share-picker-subheading"></p>
      </header>
      ${this.sourceTypeTemplate()}
    `;
  }
}
customElements.define("screen-share-picker", ScreenSharePicker);
