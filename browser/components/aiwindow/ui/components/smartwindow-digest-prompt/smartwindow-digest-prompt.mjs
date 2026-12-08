/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { html, classMap } from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://global/content/elements/moz-button.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/smartwindow-panel-list.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/smartwindow-digest-modal.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/smartwindow-digest-delete-modal.mjs";

const lazy = {};
if (!window.IS_STORYBOOK) {
  ChromeUtils.defineESModuleGetters(lazy, {
    DIGEST_HIGHLIGHT_CLEARED:
      "moz-src:///browser/components/aiwindow/ui/modules/DigestActivity.sys.mjs",
    DIGEST_STATUS:
      "moz-src:///browser/components/aiwindow/models/memories/digests/DigestConstants.sys.mjs",
    DigestActivity:
      "moz-src:///browser/components/aiwindow/ui/modules/DigestActivity.sys.mjs",
    DigestManager:
      "moz-src:///browser/components/aiwindow/models/memories/digests/DigestManager.sys.mjs",
  });
}

/**
 * A digest conversation starter prompt, rendered inside smartwindow-prompts.
 * Clicking it fires "prompt-selected" and ends its highlight in every window.
 * It is otherwise highlighted until highlightExpiresAt.
 *
 * Its delete button asks for confirmation in a modal for an enabled digest.
 * For a suggested digest, it sets the status to "disabled" and fires "prompt-dismissed".
 * Once the digest is disabled, the prompt is removed from every window.
 *
 * Right-clicking it opens a context menu:
 * - For an enabled digest, Edit opens the digest settings form in a modal, and
 *   Delete asks for confirmation in a modal.
 * - For a suggested digest, Dismiss sets the status to "disabled", like the
 *   delete button.
 *
 * @property {{id: string, title: string, status: string}} prompt - The
 *   digest's ID, title (the prompt's label) and status from DIGEST_STATUS. The
 *   status picks the delete button's accessible name.
 * @property {number} highlightExpiresAt - Epoch milliseconds when the
 *   highlight ends, or 0 for no highlight.
 */
export class SmartWindowDigestPrompt extends MozLitElement {
  static properties = {
    prompt: { type: Object },
    highlightExpiresAt: { type: Number },
    highlighted: { state: true },
    menuDigest: { state: true },
  };

  #highlightTimer = null;

  constructor() {
    super();
    this.prompt = null;
    this.highlightExpiresAt = 0;
    this.highlighted = false;
    this.menuDigest = null;
  }

  // Render into smartwindow-prompts' shadow root so the pill shares its styles.
  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    if (!window.IS_STORYBOOK) {
      Services.obs.addObserver(
        this.#onHighlightCleared,
        lazy.DIGEST_HIGHLIGHT_CLEARED
      );
      // Unsubscribe from the highlight notifications when the tab closes, since
      // closing a tab doesn't call disconnectedCallback. Otherwise Services.obs
      // keeps this pill, and its whole page, in memory.
      window.addEventListener("unload", () => this.remove(), { once: true });
    }
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (!window.IS_STORYBOOK) {
      Services.obs.removeObserver(
        this.#onHighlightCleared,
        lazy.DIGEST_HIGHLIGHT_CLEARED
      );
    }
    this.#clearHighlightTimer();
  }

  #onHighlightCleared = (_subject, _topic, id) => {
    if (id === this.prompt?.id) {
      this.#clearHighlightTimer();
      this.highlighted = false;
    }
  };

  willUpdate(changedProperties) {
    if (changedProperties.has("highlightExpiresAt")) {
      this.#scheduleHighlight();
    }
  }

  #scheduleHighlight() {
    this.#clearHighlightTimer();
    const remaining = this.highlightExpiresAt - Date.now();
    this.highlighted = remaining > 0;
    if (this.highlighted) {
      this.#highlightTimer = setTimeout(() => {
        this.highlighted = false;
      }, remaining);
    }
  }

  #clearHighlightTimer() {
    clearTimeout(this.#highlightTimer);
    this.#highlightTimer = null;
  }

  #dispatch(eventName, detail) {
    this.dispatchEvent(
      new CustomEvent(`SmartWindowPrompt:${eventName}`, {
        detail,
        bubbles: true,
        composed: true,
      })
    );
  }

  #onSelected() {
    this.#clearHighlightTimer();
    this.highlighted = false;
    const { id, title } = this.prompt;
    lazy.DigestActivity?.clearHighlight(id);
    this.#dispatch("prompt-selected", { text: title, type: "digest", id });
  }

  async #onDismissClick(e) {
    e.stopPropagation();
    const digest = await lazy.DigestManager?.getDigestById(this.prompt.id);
    if (digest && this.#isEnabled(digest)) {
      this.#openModal("smartwindow-digest-delete-modal").open({ digest });
      return;
    }
    await this.#dismiss();
  }

  async #dismiss() {
    const { id } = this.prompt;
    this.#dispatch("prompt-dismissed", { type: "digest", id });
    lazy.DigestActivity?.dismiss(id);
    try {
      await lazy.DigestManager?.disableDigest(id);
    } catch (error) {
      console.error("Failed to disable digest:", error);
    }
  }

  async #onContextMenu(event) {
    event.preventDefault();
    if (!lazy.DigestManager) {
      return;
    }
    // Read the stored digest because Edit needs all of it, and its status
    // decides which items the menu shows.
    const digest = await lazy.DigestManager.getDigestById(this.prompt.id);
    if (!digest) {
      return;
    }
    this.menuDigest = digest;
    await this.updateComplete;
    const menu = this.querySelector("smartwindow-panel-list");
    // A keyboard-opened menu has no pointer position, so anchor it to the prompt.
    if (event.inputSource == MouseEvent.MOZ_SOURCE_KEYBOARD) {
      menu.anchor = this.querySelector(".sw-prompt-button");
      menu.show();
    } else {
      menu.anchor = null;
      menu.show(event);
    }
  }

  #onMenuItemSelected(event) {
    event.stopPropagation();
    const digest = this.menuDigest;
    this.querySelector("smartwindow-panel-list").hide();
    switch (event.detail.id) {
      case "edit":
        this.#openModal("smartwindow-digest-modal").open({
          digest,
          mode: "edit",
        });
        break;
      case "delete":
        this.#openModal("smartwindow-digest-delete-modal").open({ digest });
        break;
      case "dismiss":
        this.#dismiss();
        break;
    }
  }

  #isEnabled(digest) {
    return digest.status === lazy.DIGEST_STATUS.ENABLED;
  }

  // Reuse one modal per page, appended to the body because the starter row
  // re-renders and would remove a modal placed inside it.
  #openModal(localName) {
    const doc = this.ownerDocument;
    let modal = doc.body.querySelector(`:scope > ${localName}`);
    if (!modal) {
      modal = doc.createElement(localName);
      doc.body.append(modal);
    }
    return modal;
  }

  #renderMenu() {
    if (!this.menuDigest) {
      return null;
    }

    const items = this.#isEnabled(this.menuDigest)
      ? [
          { id: "edit", l10nId: "smartwindow-digest-prompt-menu-edit" },
          { id: "delete", l10nId: "smartwindow-digest-prompt-menu-delete" },
        ]
      : [{ id: "dismiss", l10nId: "smartwindow-digest-prompt-menu-dismiss" }];

    return html`<smartwindow-panel-list
      .groups=${[{ items }]}
      @item-selected=${this.#onMenuItemSelected}
    ></smartwindow-panel-list>`;
  }

  #hasInteracted(e) {
    e.currentTarget.classList.add("has-interacted");
  }

  render() {
    if (!this.prompt) {
      return html``;
    }
    const { title } = this.prompt;
    return html`
      <span class="sw-prompt">
        <moz-button
          class=${classMap({
            "sw-prompt-button": true,
            "sw-digest-highlighted": this.highlighted,
          })}
          @click=${this.#onSelected}
          @contextmenu=${this.#onContextMenu}
          @mouseenter=${this.#hasInteracted}
          @focusin=${this.#hasInteracted}
          aria-label=${title}
        >
          <img
            class="sw-digest-prompt-icon"
            src="chrome://browser/content/aiwindow/assets/smart-page-16.svg"
            role="presentation"
          />
          <span class="sw-digest-prompt-title">${title}</span>
        </moz-button>
        <button
          class="sw-prompt-dismiss"
          @click=${this.#onDismissClick}
          data-l10n-id=${this.#isEnabled(this.prompt)
            ? "aiwindow-starter-digest-delete"
            : "aiwindow-starter-digest-dismiss"}
          data-l10n-args=${JSON.stringify({ text: title })}
        >
          <img
            class="sw-prompt-dismiss-icon"
            src="chrome://global/skin/icons/delete.svg"
            alt=""
          />
        </button>
        ${this.#renderMenu()}
      </span>
    `;
  }
}

customElements.define("smartwindow-digest-prompt", SmartWindowDigestPrompt);
