/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { html, nothing } from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://global/content/elements/moz-message-bar.mjs";

const { XPCOMUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/XPCOMUtils.sys.mjs"
);

const lazy = XPCOMUtils.declareLazy({
  DigestActivity:
    "moz-src:///browser/components/aiwindow/ui/modules/DigestActivity.sys.mjs",
});

const CREATED_L10N_IDS = Object.freeze({
  daily: "smartwindow-digest-toast-created-daily",
  weekly: "smartwindow-digest-toast-created-weekly",
});
const DEFAULT_CREATED_L10N_ID = "smartwindow-digest-toast-created";

const ERROR_L10N_IDS = Object.freeze({
  default: "smartwindow-digest-toast-error-create",
  edit: "smartwindow-digest-toast-error-edit",
  delete: "smartwindow-digest-toast-error-delete",
});

/**
 * A toast pinned to the top corner of the page that notifies the result of
 * saving a digest. Each toast opens on top of any toast already showing.
 *
 * The toast opens once its text is translated because screen readers
 * announce it as it appears.
 * The toast stays on screen until the user closes it or clicks the toast CTA,
 * then removes itself.
 * The toast never takes focus.
 * The toast removes itself when the window switches to classic.
 *
 * "View digest" links to the digest's latest report.
 *
 * @property {"success"|"error"} type - Whether the save worked.
 * @property {?object} digest - Digest data.
 * @property {"default"|"edit"|"delete"} mode - What failed, for an error
 *   toast: "default" for creating a digest, "edit" for saving changes to one,
 *   "delete" for deleting one.
 */
export class SmartWindowDigestToast extends MozLitElement {
  static properties = {
    type: { type: String },
    digest: { type: Object },
    mode: { type: String },
    closing: { type: Boolean, reflect: true },
  };

  constructor() {
    super();
    this.type = "success";
    this.digest = null;
    this.mode = "default";
    this.closing = false;
  }

  connectedCallback() {
    super.connectedCallback();
    this.popover = "manual";
    if (!window.IS_STORYBOOK) {
      Services.obs.addObserver(
        this.#onWindowModeChange,
        "ai-window-state-changed"
      );
      // Remove the toast on unload because unloading doesn't call
      // disconnectedCallback, which removes the observer.
      this.documentGlobal.addEventListener("unload", () => this.remove(), {
        once: true,
      });
    }
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (!window.IS_STORYBOOK) {
      Services.obs.removeObserver(
        this.#onWindowModeChange,
        "ai-window-state-changed"
      );
    }
  }

  #onWindowModeChange = (subject, _topic, mode) => {
    if (
      mode == "classic" &&
      subject == window.browsingContext?.topChromeWindow
    ) {
      this.remove();
    }
  };

  async firstUpdated() {
    await this.ownerDocument.l10n?.translateFragment(this.shadowRoot);
    await this.shadowRoot.querySelector("moz-message-bar")?.updateComplete;
    if (this.isConnected) {
      this.showPopover();
    }
  }

  /**
   * Fades the toast out, then removes it.
   */
  async close() {
    if (this.closing) {
      return;
    }
    this.closing = true;
    await this.updateComplete;
    await Promise.allSettled(
      this.getAnimations().map(animation => animation.finished)
    );
    this.remove();
  }

  #onDismiss(event) {
    event.preventDefault();
    this.close();
  }

  #onClick(event) {
    lazy.DigestActivity?.clearHighlight(this.digest.id);
    lazy.DigestActivity?.runDigestGeneration(event, this.digest.id);
    this.close();
  }

  #onAuxClick(event) {
    if (event.button == 1) {
      this.#onClick(event);
    }
  }

  #renderSuccess() {
    const l10nId =
      CREATED_L10N_IDS[this.digest?.schedule?.type] ?? DEFAULT_CREATED_L10N_ID;
    return html`
      <moz-message-bar
        dismissable
        data-l10n-id=${l10nId}
        data-l10n-args=${JSON.stringify({ title: this.digest?.title })}
        @message-bar:user-dismissed=${this.#onDismiss}
      >
        <a
          slot="actions"
          class="view-button"
          href=${lazy.DigestActivity?.getReportURL(this.digest)}
          data-l10n-id="smartwindow-digest-toast-view"
          @click=${this.#onClick}
          @auxclick=${this.#onAuxClick}
        ></a>
      </moz-message-bar>
    `;
  }

  #renderError() {
    const firstReportFailed = this.mode == "default" && this.digest;
    return html`
      <moz-message-bar
        type="error"
        dismissable
        data-l10n-id=${firstReportFailed
          ? "smartwindow-digest-toast-error-create-named"
          : ERROR_L10N_IDS[this.mode]}
        data-l10n-args=${firstReportFailed
          ? JSON.stringify({ title: this.digest.title })
          : nothing}
        @message-bar:user-dismissed=${this.#onDismiss}
      ></moz-message-bar>
    `;
  }

  render() {
    return html`
      <link
        rel="stylesheet"
        href="chrome://browser/content/aiwindow/components/smartwindow-digest-toast.css"
      />
      ${this.type === "error" ? this.#renderError() : this.#renderSuccess()}
    `;
  }
}

customElements.define("smartwindow-digest-toast", SmartWindowDigestToast);
