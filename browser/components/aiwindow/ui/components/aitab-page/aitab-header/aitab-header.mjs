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
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/ai-grouped-chip-container.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-page-actions.mjs";

const EDIT_EVENT = "aitab-header:edit";
const CANCEL_EVENT = "aitab-header:cancel";
const SAVE_EVENT = "aitab-header:save";
const TITLE_CHANGE_EVENT = "aitab-header:title-change";

const EDIT_ICON = "chrome://global/skin/icons/edit-outline.svg";

/** @typedef {{ favicon?: string, title?: string, href: string }} SourceLink */

/**
 * @param {Element} element - An element that has focus, or holds it in its
 *   shadow tree.
 * @returns {boolean} Whether that focus shows a ring, as focus that was moved
 *   with the keyboard does.
 */
function showsFocusRing(element) {
  let focused = element;
  while (focused.shadowRoot?.activeElement) {
    focused = focused.shadowRoot.activeElement;
  }
  return focused.matches(":focus-visible");
}

/**
 * Header for a generated AI Tab page, rendered from the page config's `Header`
 * block. The title is model generated, so it is bound as text and never as
 * markup.
 *
 * The `eyebrow` field is expected to come back blank, so `createdAt` is
 * supplied by the renderer from the stored page's creation date rather than
 * from the page config.
 *
 * In edit mode the page actions give way to Cancel and Save, and the title
 * can be edited in place. The header performs none of this itself: it fires
 * `aitab-header:edit`, `aitab-header:cancel`, `aitab-header:save` and, with
 * the new title as `detail.title`, `aitab-header:title-change`. All of them
 * bubble and cross shadow boundaries.
 *
 * @property {string} createdAt - Ready to display run date, already localized
 *   by AITabParent. The component does no date handling of its own.
 * @property {string} title - Page title.
 * @property {SourceLink[]} references - Pages this report was built from.
 * @property {boolean} refreshing - Whether sources are being re-fetched.
 * @property {boolean} editable - Whether the page can be revised, which
 *   decides the page actions offered.
 * @property {boolean} canEdit - Whether edit mode is offered.
 * @property {boolean} editing - Whether the page is in edit mode.
 * @property {boolean} applying - Whether the edits are being saved. Cancel,
 *   Save and the title are disabled meanwhile.
 * @property {number} pendingRequests - How many changes requested from the
 *   assistant wait to be applied. Save says so when there are any.
 */
export class AITabHeader extends MozLitElement {
  static properties = {
    createdAt: { type: String },
    title: { type: String },
    references: { type: Array },
    refreshing: { type: Boolean },
    editable: { type: Boolean },
    canEdit: { type: Boolean },
    editing: { type: Boolean, reflect: true },
    applying: { type: Boolean },
    pendingRequests: { type: Number },
  };

  #modeChanged = false;
  /** @type {?FocusOptions} */
  #actionFocus = null;
  #titleEdited = false;

  constructor() {
    super();
    this.createdAt = "";
    this.title = "";
    this.references = [];
    this.refreshing = false;
    this.editable = true;
    this.canEdit = false;
    this.editing = false;
    this.applying = false;
    this.pendingRequests = 0;
  }

  get #titleInput() {
    return this.renderRoot.querySelector(".aitab-title-input");
  }

  willUpdate(changedProperties) {
    if (
      changedProperties.has("editing") &&
      changedProperties.get("editing") !== undefined
    ) {
      this.#modeChanged = true;
      // Changing mode replaces the buttons, which would drop keyboard focus
      // on the floor if one of them has it. Leaving edit mode also puts the
      // header back at the top of the page, and only focus that shows a ring
      // has to be followed there: a reader who used a pointer stays where
      // they are.
      const focused = this.shadowRoot.activeElement;
      this.#actionFocus = focused?.closest(".aitab-header-actions")
        ? { preventScroll: !showsFocusRing(focused) }
        : null;
    }
  }

  updated() {
    if (this.#actionFocus) {
      this.#focusFirstAction(this.#actionFocus);
      this.#actionFocus = null;
    }

    // While the title has focus its text is the user's, so that typing is
    // never overwritten and the caret stays put.
    const input = this.#titleInput;
    if (input && this.shadowRoot.activeElement != input) {
      this.#showTitle(input, this.title);
    }
  }

  /**
   * @param {FocusOptions} options
   */
  async #focusFirstAction(options) {
    const button = Array.from(
      this.renderRoot.querySelectorAll(".aitab-header-actions moz-button")
    ).find(action => action.checkVisibility());
    // Reading mode has no button of the header's own unless edit mode is
    // offered.
    if (!button) {
      return;
    }

    // A button that was just created has nothing to focus until it renders.
    await button.updateComplete;
    button.focus(options);
  }

  #emit(type, detail) {
    this.dispatchEvent(
      new CustomEvent(type, { bubbles: true, composed: true, detail })
    );
  }

  /**
   * Fires the event of a button that changes mode, unless the click is the
   * second of a double-click. By then the buttons of the other mode are under
   * the pointer, and the click would press one of them.
   *
   * @param {string} type
   * @param {MouseEvent} event
   */
  #onModeClick(type, event) {
    if (event.detail > 1) {
      return;
    }

    this.#emit(type);
  }

  /**
   * Makes the title field hold a title and nothing else.
   *
   * @param {HTMLElement} input
   * @param {string} title
   */
  #showTitle(input, title) {
    this.#titleEdited = false;
    if (!input.childElementCount && input.textContent == title) {
      return;
    }

    input.textContent = title;
    // Replacing the text leaves the caret in front of it.
    if (this.shadowRoot.activeElement == input) {
      const selection = window.getSelection();
      selection.selectAllChildren(input);
      selection.collapseToEnd();
    }
  }

  /**
   * Reports the title as typed, on one line with runs of whitespace
   * collapsed, and shows it that way. A page always has a title, so an
   * emptied one stays what it was. A field that was not typed in is not read,
   * because tidying its text could change a title the user never touched.
   *
   * @param {HTMLElement} input
   */
  #commitTitle(input) {
    if (!this.#titleEdited) {
      this.#showTitle(input, this.title);
      return;
    }

    // Pasted line breaks are elements, which textContent leaves out, running
    // the lines together.
    const title = input.innerText.replace(/\s+/g, " ").trim() || this.title;
    if (title != this.title) {
      this.#emit(TITLE_CHANGE_EVENT, { title });
    }
    this.#showTitle(input, title);
  }

  #onTitleBlur(event) {
    // The field stays the focused element when it is the window or the tab
    // that loses focus, and the user comes back to what they were typing.
    if (this.shadowRoot.activeElement == event.target) {
      return;
    }

    this.#commitTitle(event.target);
  }

  #onTitleKeydown(event) {
    if (event.isComposing) {
      return;
    }

    if (event.key == "Enter") {
      event.preventDefault();
      this.#commitTitle(event.target);
    } else if (event.key == "Escape") {
      this.#showTitle(event.target, this.title);
    }
  }

  #renderCreatedAt() {
    if (!this.createdAt) {
      return nothing;
    }

    return html`<span class="aitab-eyebrow">${this.createdAt}</span>`;
  }

  #renderText() {
    if (!this.editing) {
      return html`<div class="aitab-header-text">
        ${this.#renderCreatedAt()}
        <h1 class="aitab-title">${this.title}</h1>
      </div>`;
    }

    // The text is set in updated() rather than bound here: it is the user's
    // to change, and Lit can't keep track of nodes the editor replaces.
    return html`<div class="aitab-header-text">
      <h1 class="aitab-title">
        <span
          class="aitab-title-input"
          role="textbox"
          contenteditable=${this.applying ? "false" : "plaintext-only"}
          aria-readonly=${this.applying}
          data-l10n-id="aitab-page-edit-title"
          @input=${() => {
            this.#titleEdited = true;
          }}
          @blur=${this.#onTitleBlur}
          @keydown=${this.#onTitleKeydown}
        ></span>
      </h1>
    </div>`;
  }

  #renderReferences() {
    if (!this.references.length) {
      return nothing;
    }
    const chips = this.references.map(source => ({
      url: source.href,
      label: source.title || source.href,
      iconSrc: source.favicon ?? "",
    }));
    return html`<ai-grouped-chip-container
      class="aitab-references"
      .chips=${chips}
      .chipsLabel=${"smart-window-aitab-sources-count"}
      openLinkEvent="AITab:OpenLink"
    ></ai-grouped-chip-container>`;
  }

  #renderEditButton() {
    if (!this.canEdit) {
      return nothing;
    }

    // Narrow layouts have no room for the label. Which of the two shows is
    // up to the stylesheet.
    return html`
      <moz-button
        class="aitab-action-edit aitab-action-edit-labelled"
        iconSrc=${EDIT_ICON}
        data-l10n-id="aitab-page-edit"
        @click=${event => this.#onModeClick(EDIT_EVENT, event)}
      ></moz-button>
      <moz-button
        class="aitab-action-edit aitab-action-edit-compact"
        type="icon"
        iconSrc=${EDIT_ICON}
        data-l10n-id="aitab-page-edit-compact"
        @click=${event => this.#onModeClick(EDIT_EVENT, event)}
      ></moz-button>
    `;
  }

  #renderActions() {
    if (!this.editing) {
      return html`<div class="aitab-header-actions aitab-header-read-actions">
        ${this.#renderEditButton()}
        <aitab-page-actions
          ?refreshing=${this.refreshing}
          .editable=${this.editable}
        ></aitab-page-actions>
      </div>`;
    }

    const applies = this.pendingRequests > 0;
    return html`<div class="aitab-header-actions aitab-header-edit-actions">
      <moz-button
        class="aitab-action-cancel"
        ?disabled=${this.applying}
        data-l10n-id="aitab-page-edit-cancel"
        @click=${event => this.#onModeClick(CANCEL_EVENT, event)}
      ></moz-button>
      <moz-button
        class="aitab-action-save"
        type="primary"
        iconSrc=${applies
          ? "chrome://global/skin/icons/reload.svg"
          : "chrome://global/skin/icons/check.svg"}
        ?disabled=${this.applying}
        data-l10n-id=${applies
          ? "aitab-page-edit-apply"
          : "aitab-page-edit-save"}
        data-l10n-args=${applies
          ? JSON.stringify({ count: this.pendingRequests })
          : nothing}
        @click=${event => this.#onModeClick(SAVE_EVENT, event)}
      ></moz-button>
    </div>`;
  }

  render() {
    return html`
      <link
        rel="stylesheet"
        href="chrome://browser/content/aiwindow/components/aitab-base.css"
      />
      <link
        rel="stylesheet"
        href="chrome://browser/content/aiwindow/components/aitab-header.css"
      />
      <header
        class=${classMap({
          "aitab-header": true,
          "aitab-header-mode-changed": this.#modeChanged,
        })}
      >
        <img
          class="aitab-header-logo"
          src="chrome://branding/content/about-logo.svg"
          alt=""
        />
        ${this.#renderText()}
        <div class="aitab-header-end">
          ${this.#renderReferences()} ${this.#renderActions()}
        </div>
      </header>
    `;
  }
}

customElements.define("aitab-header", AITabHeader);
