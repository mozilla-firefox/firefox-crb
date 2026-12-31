/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  classMap,
  html,
  nothing,
} from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://global/content/elements/moz-button.mjs";

const ASK_EVENT = "aitab-block-menu:ask";
const MOVE_EVENT = "aitab-block-menu:move";
const DELETE_EVENT = "aitab-block-menu:delete";

/**
 * The menu of one block of a generated AI Tab page while the page is edited:
 * ask for a change to the block, move it up or down, or delete it.
 *
 * @property {string} blockTitle - Title of the block, which names the menu
 *   for assistive technology.
 * @property {boolean} first - Whether the block is the first on the page.
 *   Move up then looks and is described as unavailable. It still fires
 *   `aitab-block-menu:move`, so that the page can say why nothing moved.
 * @property {boolean} last - The same for the last block and Move down.
 * @property {boolean} disabled - Whether the block can't be changed, as while
 *   the edits to the page are saved.
 */
export class AITabBlockMenu extends MozLitElement {
  static properties = {
    blockTitle: { type: String },
    first: { type: Boolean },
    last: { type: Boolean },
    disabled: { type: Boolean },
  };

  constructor() {
    super();
    this.blockTitle = "";
    this.first = false;
    this.last = false;
    this.disabled = false;
  }

  /**
   * Moves keyboard focus to one of the buttons.
   *
   * @param {"ask"|"move-up"|"move-down"|"delete"} action - What the button
   *   does.
   * @param {FocusOptions} [options]
   */
  async focusButton(action, options) {
    await this.updateComplete;
    const button = this.renderRoot.querySelector(`.aitab-block-menu-${action}`);
    // A button that was just created has nothing to focus until it renders.
    await button.updateComplete;
    button.focus(options);
  }

  /**
   * Fires the event of a button that moves or deletes the block, unless the
   * click is a later one of a double-click. By then another block's menu is
   * under the pointer, and the click was not aimed at that block.
   *
   * @param {MouseEvent} event
   * @param {string} type
   * @param {object} [detail]
   */
  #onChangeClick(event, type, detail) {
    if (event.detail > 1) {
      return;
    }

    this.#emit(type, detail);
  }

  #emit(type, detail) {
    this.dispatchEvent(
      new CustomEvent(type, { bubbles: true, composed: true, detail })
    );
  }

  render() {
    return html`
      <link
        rel="stylesheet"
        href="chrome://browser/content/aiwindow/components/aitab-block-menu.css"
      />
      <div
        class="aitab-block-menu"
        role="group"
        data-l10n-id=${this.blockTitle
          ? "aitab-block-menu"
          : "aitab-block-menu-untitled"}
        data-l10n-args=${this.blockTitle
          ? JSON.stringify({ title: this.blockTitle })
          : nothing}
      >
        <moz-button
          class="aitab-block-menu-ask"
          type="icon ghost"
          iconSrc="chrome://browser/content/aiwindow/assets/ask-icon.svg"
          ?disabled=${this.disabled}
          data-l10n-id="aitab-block-menu-ask"
          @click=${() => this.#emit(ASK_EVENT)}
        ></moz-button>
        <moz-button
          class=${classMap({
            "aitab-block-menu-move-up": true,
            "aitab-block-menu-at-limit": this.first,
          })}
          type="icon ghost"
          iconSrc="chrome://global/skin/icons/arrow-up.svg"
          ?disabled=${this.disabled}
          .ariaDisabled=${this.first ? "true" : null}
          data-l10n-id="aitab-block-menu-move-up"
          @click=${event => this.#onChangeClick(event, MOVE_EVENT, { by: -1 })}
        ></moz-button>
        <moz-button
          class=${classMap({
            "aitab-block-menu-move-down": true,
            "aitab-block-menu-at-limit": this.last,
          })}
          type="icon ghost"
          iconSrc="chrome://global/skin/icons/arrow-down.svg"
          ?disabled=${this.disabled}
          .ariaDisabled=${this.last ? "true" : null}
          data-l10n-id="aitab-block-menu-move-down"
          @click=${event => this.#onChangeClick(event, MOVE_EVENT, { by: 1 })}
        ></moz-button>
        <moz-button
          class="aitab-block-menu-delete"
          type="icon ghost"
          iconSrc="chrome://global/skin/icons/delete.svg"
          ?disabled=${this.disabled}
          data-l10n-id="aitab-block-menu-delete"
          @click=${event => this.#onChangeClick(event, DELETE_EVENT)}
        ></moz-button>
      </div>
    `;
  }
}

customElements.define("aitab-block-menu", AITabBlockMenu);
