/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { html, nothing } from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://global/content/elements/moz-button.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://global/content/elements/moz-promo.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/smartwindow-chip.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/widgets/widget-error-message.mjs";

const TIP_PREF = "browser.widgets.generated.promptTip.seen";

const { XPCOMUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/XPCOMUtils.sys.mjs"
);
const { GENERATION_ERRORS, MAX_PROMPT_LENGTH } = ChromeUtils.importESModule(
  "moz-src:///browser/components/widgets/WidgetGenerator.sys.mjs"
);
const lazy = {};
XPCOMUtils.defineLazyPreferenceGetter(lazy, "promptTipSeen", TIP_PREF, false);

// The counter appears when this many characters or fewer remain.
const COUNTER_REMAINING = 250;

/**
 * @param {string} text - The raw text of the prompt.
 * @returns {"normal"|"approaching"|"over"} How near the trimmed prompt is to
 *   the limit, counted in UTF-16 code units as the generator counts it.
 */
function limitState(text) {
  let count = text.trim().length;
  if (count > MAX_PROMPT_LENGTH) {
    return "over";
  }
  return count >= MAX_PROMPT_LENGTH - COUNTER_REMAINING
    ? "approaching"
    : "normal";
}

/**
 * The errors the composer shows above its text field, with the Fluent id of
 * each.
 */
export const COMPOSER_ERROR_L10N_IDS = new Map([
  [GENERATION_ERRORS.BUDGET, "widget-generation-error-budget"],
  [
    GENERATION_ERRORS.PROMPT_TOO_LONG,
    "widget-generation-error-prompt-too-long",
  ],
  [GENERATION_ERRORS.UNSUPPORTED, "widget-generation-error-unsupported"],
  [GENERATION_ERRORS.UNCLEAR, "widget-generation-error-generation"],
  [GENERATION_ERRORS.POLICY, "widget-generation-error-policy"],
]);

const EXAMPLE_IDS = [
  "widget-composer-example-plants",
  "widget-composer-example-books",
  "widget-composer-example-word",
];

export const SUBMIT_ICON =
  "chrome://browser/content/aiwindow/assets/ask-icon.svg";

const WIDGET_ICON = "chrome://browser/skin/topsites.svg";

/**
 * A prompt for creating widgets.
 *
 * @property {string} value - The text of the prompt.
 * @property {boolean} submitDisabled - Whether submitting the prompt is disabled.
 * @property {boolean} hideExamples - Whether to leave out the example prompts.
 * @property {?{id: string, name: string}} widget - The widget the prompt updates,
 *   shown as a removable chip.
 * @property {boolean} edited - Whether the user typed the prompt or picked an
 *   example.
 * @property {?string} error - A code from COMPOSER_ERROR_L10N_IDS for the
 *   error to show above the text field, or null. Deleting all the text
 *   clears it and dispatches WidgetComposer:ClearError.
 */
export class WidgetComposer extends MozLitElement {
  static properties = {
    value: { type: String },
    submitDisabled: { type: Boolean },
    hideExamples: { type: Boolean },
    widget: { type: Object },
    error: { type: String },
    focused: { type: Boolean, state: true },
    showTip: { type: Boolean, state: true },
    disclaimerText: { type: String, state: true },
  };

  static queries = {
    errorMessage: "widget-error-message",
    textareaEl: "textarea",
  };

  static shadowRootOptions = {
    ...MozLitElement.shadowRootOptions,
    delegatesFocus: true,
  };

  #examples = EXAMPLE_IDS.map(id => ({ id, key: Math.random() }))
    .sort((a, b) => a.key - b.key)
    .slice(0, 3)
    .map(({ id }) => id);

  #promptChangedSinceError = false;

  #stateBeforeComposition = null;

  #limitAnnouncement = 0;

  constructor() {
    super();
    this.value = "";
    this.submitDisabled = false;
    this.hideExamples = false;
    this.widget = null;
    this.error = null;
    this.edited = false;
    this.focused = false;
    this.showTip = false;
    this.disclaimerText = "";
    this.addEventListener("keydown", event => this.#onHostKeyDown(event));
    // The disclaimer describes the text field, so it is formatted once rather
    // than given a data-l10n-id: every update translates the shadow root again,
    // which replaces the text and makes VoiceOver read the description again
    // on each keystroke.
    document.l10n
      .formatValue("widget-composer-disclaimer")
      .then(text => (this.disclaimerText = text));
  }

  willUpdate(changedProperties) {
    if (changedProperties.has("error")) {
      this.#promptChangedSinceError = false;
    }
  }

  /**
   * Announces the error shown above the text field to screen readers.
   */
  async announceError() {
    await this.updateComplete;
    let { errorMessage } = this;
    if (!errorMessage) {
      return;
    }
    await document.l10n.translateElements([errorMessage]);
    let announcement = errorMessage.text;
    if (announcement) {
      this.textareaEl.ariaNotify(announcement, { priority: "high" });
    }
  }

  #renderError() {
    let l10nId = COMPOSER_ERROR_L10N_IDS.get(this.error);
    if (!l10nId) {
      return nothing;
    }
    return html`<widget-error-message
      id="error"
      data-l10n-id=${l10nId}
    ></widget-error-message>`;
  }

  #onFocus() {
    this.focused = true;
  }

  #onBlur() {
    this.focused = false;
  }

  #onInput(event) {
    let before = this.#stateBeforeComposition ?? limitState(this.value);
    this.value = event.target.value;
    this.edited = true;
    this.#promptChangedSinceError = true;
    if (!this.value && this.error) {
      this.error = null;
      this.dispatchEvent(
        new CustomEvent("WidgetComposer:ClearError", { bubbles: true })
      );
    }
    this.#maybeShowTip();
    if (event.isComposing) {
      this.#stateBeforeComposition = before;
    } else {
      this.#stateBeforeComposition = null;
      let after = limitState(this.value);
      if (after != before && (after == "over" || before == "normal")) {
        this.#announce(after);
      }
    }
  }

  /**
   * Announces that the prompt is approaching or over the limit, or that it
   * couldn't be sent because it is over. An announcement still being
   * formatted is dropped if a newer one starts or the prompt has left that
   * state by the time it is ready.
   *
   * @param {"approaching"|"over"} state - The limit state to announce.
   * @param {boolean} [submitting] - Whether the user tried to send the prompt.
   */
  async #announce(state, submitting = false) {
    let id = ++this.#limitAnnouncement;
    let l10nId = "widget-composer-approaching-limit-announcement";
    if (submitting) {
      l10nId = "widget-composer-submit-blocked-announcement";
    } else if (state == "over") {
      l10nId = "widget-composer-prompt-too-long-announcement";
    }
    let text = await document.l10n.formatValue(l10nId, {
      maxAllowedCharacters: MAX_PROMPT_LENGTH,
    });
    if (
      text &&
      id == this.#limitAnnouncement &&
      this.isConnected &&
      limitState(this.value) == state
    ) {
      this.textareaEl.ariaNotify(
        text,
        state == "over" ? { priority: "high" } : undefined
      );
    }
  }

  #maybeShowTip() {
    if (this.value.trim() && !lazy.promptTipSeen) {
      Services.prefs.setBoolPref(TIP_PREF, true);
      this.showTip = true;
    }
  }

  #onExampleClick(event) {
    let text = event.currentTarget.getAttribute("prompt");
    if (!text) {
      return;
    }
    this.value = text;
    this.edited = true;
    this.#promptChangedSinceError = true;
    this.#maybeShowTip();
    this.textareaEl.focus();
  }

  #onTipDismissed(event) {
    event.preventDefault();
    this.showTip = false;
    this.textareaEl.focus();
  }

  #onRemoveWidget() {
    this.dispatchEvent(
      new CustomEvent("WidgetComposer:RemoveWidget", { bubbles: true })
    );
    this.textareaEl.focus();
  }

  #onHostKeyDown(event) {
    if (event.key === "Escape" && !event.isComposing) {
      event.preventDefault();
      this.dispatchEvent(
        new CustomEvent("WidgetComposer:Dismiss", { bubbles: true })
      );
    }
  }

  #onKeyDown(event) {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!event.repeat) {
        this.#submit();
      }
    }
  }

  #submit() {
    if (limitState(this.value) == "over") {
      this.#announce("over", true);
      return;
    }
    let text = this.value.trim();
    if (!text || this.submitDisabled) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent("WidgetComposer:Submit", {
        bubbles: true,
        detail: { prompt: text, widgetId: this.widget?.id ?? null },
      })
    );
  }

  #renderChip() {
    if (!this.widget) {
      return nothing;
    }
    return html`<div class="chips">
      <smartwindow-chip
        type="context"
        .label=${this.widget.name}
        .iconSrc=${WIDGET_ICON}
        .removable=${true}
        @smartwindow-chip:remove=${this.#onRemoveWidget}
      ></smartwindow-chip>
    </div>`;
  }

  render() {
    let hasText = !!this.value.trim();
    let state = limitState(this.value);
    let over = state == "over";
    let canSubmit = hasText && !this.submitDisabled && !over;
    let concealed = this.value !== "" || this.showTip || !!this.widget;
    let hasError = COMPOSER_ERROR_L10N_IDS.has(this.error);
    let showErrorRing = hasError && !this.#promptChangedSinceError;
    let invalid = showErrorRing && this.error != GENERATION_ERRORS.BUDGET;
    let describedBy = hasError ? "error disclaimer" : "disclaimer";
    return html`
      <link
        rel="stylesheet"
        href="chrome://browser/content/widgets/widget-composer.css"
      />
      <div aria-live="polite">
        ${this.showTip
          ? html`<moz-promo
              class="tip"
              type="vibrant"
              dismissable
              data-l10n-id="widget-composer-tip"
              @promo:user-dismissed=${this.#onTipDismissed}
            >
              <img
                slot="image"
                src="chrome://global/skin/icons/lightbulb.svg"
                alt=""
              />
              <div slot="actions" class="tip-body">
                <p data-l10n-id="widget-composer-tip-describe"></p>
                <p data-l10n-id="widget-composer-tip-refine"></p>
              </div>
            </moz-promo>`
          : nothing}
      </div>
      ${!this.hideExamples
        ? html`<div
            class="examples"
            ?concealed=${concealed}
            ?inert=${concealed}
          >
            <div
              class="examples-list"
              role="group"
              aria-labelledby="examples-intro"
            >
              <p
                id="examples-intro"
                class="examples-intro"
                data-l10n-id="widget-composer-examples-intro"
              ></p>
              ${this.#examples.map(
                id =>
                  html`<moz-button
                    class="example"
                    data-l10n-id=${id}
                    data-l10n-attrs="prompt"
                    @click=${this.#onExampleClick}
                  ></moz-button>`
              )}
            </div>
          </div>`
        : nothing}
      ${this.#renderError()}
      <div class="field" ?focused=${this.focused} ?error=${showErrorRing}>
        <div class="background"></div>
        ${this.#renderChip()}
        <textarea
          autofocus
          aria-describedby=${describedBy}
          aria-invalid=${invalid ? "true" : nothing}
          data-l10n-id="widget-composer-input"
          .value=${this.value}
          @focus=${this.#onFocus}
          @blur=${this.#onBlur}
          @input=${this.#onInput}
          @keydown=${this.#onKeyDown}
        ></textarea>
        <div class="actions">
          ${state != "normal"
            ? html`<span class="counter">
                ${over
                  ? html`<img
                      class="counter-icon"
                      src="chrome://browser/content/widgets/assets/warning.svg"
                      alt=""
                    />`
                  : nothing}
                <span
                  id="counter"
                  data-l10n-id="widget-composer-character-limit"
                  data-l10n-args=${JSON.stringify({
                    totalCharacters: this.value.trim().length,
                    maxAllowedCharacters: MAX_PROMPT_LENGTH,
                  })}
                ></span>
              </span>`
            : nothing}
          <moz-button
            class="submit"
            type="primary"
            iconsrc=${SUBMIT_ICON}
            data-l10n-id="widget-composer-submit-button"
            ?disabled=${!canSubmit}
            @click=${this.#submit}
          ></moz-button>
        </div>
      </div>
      <p id="disclaimer" class="disclaimer">${this.disclaimerText}</p>
    `;
  }
}

customElements.define("widget-composer", WidgetComposer);
