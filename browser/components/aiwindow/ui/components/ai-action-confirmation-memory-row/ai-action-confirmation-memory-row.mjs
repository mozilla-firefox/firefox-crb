/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  html,
  nothing,
  ref,
  createRef,
} from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";

// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://global/content/elements/moz-button.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://global/content/elements/moz-textarea.mjs";

/**
 * Memory shown in a confirmation card row.
 *
 * @typedef {object} MemoryRowData
 * @property {string} id - Identifies the memory when editing or deleting it
 * @property {string} memorySummary - The saved memory text
 */

/**
 * A single saved memory inside an action confirmation card.
 *
 * @property {MemoryRowData} memory - Memory this row represents.
 */
export class AIActionConfirmationMemoryRow extends MozLitElement {
  #inputRef = createRef();

  static properties = {
    memory: { type: Object },
    isEditing: { type: Boolean, state: true },
  };

  constructor() {
    super();
    this.memory = null;
    this.isEditing = false;
  }

  #dispatch(eventName, detail) {
    this.dispatchEvent(
      new CustomEvent(eventName, { bubbles: true, composed: true, detail })
    );
  }

  #handleDelete() {
    this.#dispatch("ai-action-confirmation-memory-row:delete", {
      id: this.memory.id,
    });
  }

  #handleEdit() {
    this.isEditing = true;
  }

  #commitEdit(value) {
    this.isEditing = false;
    const memorySummary = value.trim();
    if (!memorySummary || memorySummary === this.memory.memorySummary) {
      return;
    }
    this.#dispatch("ai-action-confirmation-memory-row:edit", {
      id: this.memory.id,
      memorySummary,
    });
  }

  #handleKeydown(event) {
    if (event.key === "Enter") {
      event.preventDefault();
      this.#commitEdit(event.target.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      this.isEditing = false;
    }
  }

  #handleFocusout(event) {
    if (this.isEditing) {
      this.#commitEdit(event.target.value);
    }
  }

  updated(changedProperties) {
    super.updated?.(changedProperties);
    if (changedProperties.get("isEditing") === false && this.isEditing) {
      // The field renders its own input, so wait for that before focusing.
      const field = this.#inputRef.value;
      field?.updateComplete.then(() => field.focus());
    }
  }

  render() {
    if (!this.memory) {
      return nothing;
    }
    return html`
      <link
        rel="stylesheet"
        href="chrome://browser/content/aiwindow/components/ai-action-confirmation-memory-row.css"
      />
      ${this.isEditing
        ? html`
            <moz-textarea
              class="memory-row-input"
              rows="1"
              data-l10n-id="smartwindow-nl-memory-row-input"
              data-l10n-attrs="aria-label"
              .value=${this.memory.memorySummary}
              ${ref(this.#inputRef)}
              @keydown=${this.#handleKeydown}
              @focusout=${this.#handleFocusout}
            >
            </moz-textarea>
          `
        : html`
            <div class="memory-row">
              <span class="memory-row-label">${this.memory.memorySummary}</span>
              <div class="memory-row-actions">
                <moz-button
                  type="ghost"
                  size="small"
                  class="memory-row-action memory-row-edit"
                  iconsrc="chrome://global/skin/icons/edit.svg"
                  data-l10n-id="smartwindow-nl-memory-row-edit-button"
                  data-l10n-attrs="tooltiptext"
                  @click=${this.#handleEdit}
                >
                </moz-button>
                <moz-button
                  type="ghost"
                  size="small"
                  class="memory-row-action memory-row-delete"
                  iconsrc="chrome://global/skin/icons/delete.svg"
                  data-l10n-id="smartwindow-nl-memory-row-delete-button"
                  data-l10n-attrs="tooltiptext"
                  @click=${this.#handleDelete}
                >
                </moz-button>
              </div>
            </div>
          `}
    `;
  }
}

customElements.define(
  "ai-action-confirmation-memory-row",
  AIActionConfirmationMemoryRow
);
