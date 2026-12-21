/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  classMap,
  html,
  ifDefined,
} from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://global/content/elements/moz-button.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://global/content/elements/moz-message-bar.mjs";

/**
 * This widget is for messages that can be displayed in panelview menus.
 * Can be used to message signed out users encouraging them to sign in or
 * asking users to set firefox as default.
 */
export default class MenuMessage extends MozLitElement {
  static shadowRootOptions = {
    ...MozLitElement.shadowRootOptions,
    delegatesFocus: true,
  };
  static properties = {
    imageURL: { type: String },
    rtlImageURL: { type: String },
    logoURL: { type: String },
    buttonText: { type: String },
    primaryButtonSize: { type: String, reflect: true },
    primaryButtonType: { type: String },
    primaryText: { type: String },
    secondaryText: { type: String },
    layout: { type: String, reflect: true },
    imagePosition: { type: String, reflect: true, attribute: "image-position" },
    directionalImage: {
      type: Boolean,
      reflect: true,
      attribute: "directional-image",
    },
    messageBarType: { type: String },
  };
  static queries = {
    primaryButton: "#primary-button",
    closeButton: "#close-button",
  };

  constructor() {
    super();
    this.layout = "column"; // Default layout
    this.primaryButtonSize = "default"; // Default button size
    this.primaryButtonType = "primary";
    this.imagePosition = "end"; // Default position for split layout
    this.messageBarType = "info";
    this.addEventListener(
      "keydown",
      event => {
        let keyCode = event.code;
        switch (keyCode) {
          case "ArrowLeft":
          // Intentional fall-through
          case "ArrowRight":
          // Intentional fall-through
          case "ArrowUp":
          // Intentional fall-through
          case "ArrowDown": {
            if (this.shadowRoot.activeElement === this.primaryButton) {
              this.closeButton?.focus();
            } else {
              this.primaryButton?.focus();
            }
            break;
          }
        }
      },
      { capture: true }
    );
  }

  handleClose(event) {
    // Keep the menu open by stopping the click event from
    // propagating up.
    event.stopPropagation();
    this.dispatchEvent(new CustomEvent("MenuMessage:Close"), {
      bubbles: true,
    });
  }

  handlePrimaryButton() {
    this.dispatchEvent(new CustomEvent("MenuMessage:PrimaryButton"), {
      bubbles: true,
    });
  }

  get isRowLayout() {
    return this.layout === "row";
  }

  get isSplitLayout() {
    return this.layout === "split";
  }

  get isMessageBarLayout() {
    return this.layout === "message-bar";
  }

  renderIllustration() {
    const useRtl =
      this.rtlImageURL &&
      this.documentGlobal.getComputedStyle(this).direction === "rtl";

    return html`
      <img
        id="illustration"
        class=${classMap({
          "illustration-rtl": useRtl,
        })}
        role="presentation"
        src=${useRtl ? this.rtlImageURL : this.imageURL}
      />
    `;
  }

  /**
   * @param {string} [slot] The slot to place the button in.
   */
  renderPrimaryButton(slot) {
    if (!this.buttonText) {
      return null;
    }
    return html`
      <moz-button
        id="primary-button"
        slot=${ifDefined(slot)}
        @click=${this.handlePrimaryButton}
        type=${this.primaryButtonType}
        size=${this.primaryButtonSize}
        tabindex="1"
        autofocus
        title=${this.buttonText}
        aria-label=${this.buttonText}
      >
        ${this.buttonText}
      </moz-button>
    `;
  }

  renderSplitLayout() {
    return html`
      <div id="top-row">
        <div id="primary">${this.primaryText}</div>
        <moz-button
          id="close-button"
          @click=${this.handleClose}
          type="ghost"
          iconsrc="resource://content-accessible/close-12.svg"
          tabindex="2"
          data-l10n-id="fxa-menu-message-close-button"
        >
        </moz-button>
      </div>
      <div id="columns">
        <div id="content-column">
          <div id="secondary">${this.secondaryText}</div>
          ${this.renderPrimaryButton()}
        </div>
        <div id="illustration-container">${this.renderIllustration()}</div>
      </div>
    `;
  }

  renderRowLayout() {
    return html`
      <div id="top-row">
        <div id="logo-container">
          <img id="logo" role="presentation" src=${this.logoURL} />
        </div>
        <moz-button
          id="close-button"
          @click=${this.handleClose}
          type="ghost"
          iconsrc="resource://content-accessible/close-12.svg"
          tabindex="2"
          data-l10n-id="fxa-menu-message-close-button"
        >
        </moz-button>
      </div>
      <div id="bottom-row">
        <div id="primary">${this.primaryText}</div>
        <div id="secondary">${this.secondaryText}</div>
        <div id="illustration-button-container">
          ${this.renderPrimaryButton()}
          <div id="illustration-container">${this.renderIllustration()}</div>
        </div>
      </div>
    `;
  }

  renderColumnLayout() {
    return html`
      <div id="top-row">
        <div id="logo-container">
          <img id="logo" role="presentation" src=${this.logoURL} />
        </div>
        <moz-button
          id="close-button"
          @click=${this.handleClose}
          type="ghost"
          iconsrc="resource://content-accessible/close-12.svg"
          tabindex="2"
          data-l10n-id="fxa-menu-message-close-button"
        >
        </moz-button>
      </div>
      <div id="illustration-container">${this.renderIllustration()}</div>
      <div id="primary">${this.primaryText}</div>
      <div id="secondary">${this.secondaryText}</div>
      ${this.renderPrimaryButton()}
    `;
  }

  renderBody() {
    if (this.isSplitLayout) {
      return this.renderSplitLayout();
    }
    if (this.isRowLayout) {
      return this.renderRowLayout();
    }
    return this.renderColumnLayout();
  }

  renderMessageBarLayout() {
    return html`<moz-message-bar
      type=${this.messageBarType}
      heading=${this.primaryText}
      message=${ifDefined(this.secondaryText)}
      dismissable
      @message-bar:user-dismissed=${this.handleClose}
    >
      ${this.renderPrimaryButton("actions")}
    </moz-message-bar>`;
  }

  render() {
    const stylesheet = html`<link
      rel="stylesheet"
      href="chrome://browser/content/asrouter/components/menu-message.css"
    />`;
    if (this.isMessageBarLayout) {
      return html`${stylesheet}${this.renderMessageBarLayout()}`;
    }
    return html`${stylesheet}
      <div
        id="container"
        layout=${this.layout}
        image-position=${this.imagePosition}
        ?has-image=${this.imageURL}
        ?has-logo=${this.logoURL}
      >
        ${this.renderBody()}
      </div>`;
  }
}

customElements.define("menu-message", MenuMessage);
