/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  html,
  nothing,
  render,
} from "chrome://global/content/vendor/lit.all.mjs";

const OVERLAY_ID = "custom-widgets-about-overlay";
const TITLE_ID = "custom-widgets-about-title";
const CARD_OFFSET = 32;

/**
 * The About overlay for a custom widget, a panel in the browser window that
 * opens over the widget's card in the sidebar.
 */
export class WidgetAboutOverlay {
  #doc;
  #onShown;
  #onHidden;
  #panel = null;
  #openToken = 0;
  /** @type {?Promise} */
  #stylesheetLoaded = null;
  /** @type {?("escape"|"close")} */
  #reason = null;

  /**
   * @param {Document} topDoc - the browser window's document
   * @param {object} callbacks
   * @param {() => void} [callbacks.onShown] - called when the overlay shows
   * @param {(reason: ?("escape"|"close")) => void} callbacks.onHidden
   *   Receives "escape" for Escape, "close" for the Close button,
   *   or null otherwise.
   */
  constructor(topDoc, { onShown, onHidden }) {
    this.#doc = topDoc;
    this.#onShown = onShown;
    this.#onHidden = onHidden;
  }

  /**
   * @param {Element} card - the widget's card in the sidebar
   * @param {object} details
   * @param {?string} details.description
   * @param {?number} details.installDate - in milliseconds since the epoch
   * @param {?number} details.updateDate - in milliseconds since the epoch
   */
  async open(card, details) {
    let panel = (this.#panel ??= this.#create());
    let token = ++this.#openToken;
    this.#reason = null;
    render(this.#template(details), panel, { creationScope: this.#doc });
    // Styles and translations can change the overlay's dimensions.
    await Promise.all([
      this.#stylesheetLoaded,
      this.#doc.l10n.translateElements(
        panel.querySelectorAll("[data-l10n-id]")
      ),
    ]);
    if (token != this.#openToken) {
      return;
    }

    let sidebarWin = card.documentGlobal;
    let topWin = this.#doc.defaultView;
    let rect = card.getBoundingClientRect();
    let cardLeft = sidebarWin.mozInnerScreenX + rect.left;
    let cardRight = sidebarWin.mozInnerScreenX + rect.right;
    let panelTop = sidebarWin.mozInnerScreenY + rect.top + CARD_OFFSET;
    let winLeft = topWin.mozInnerScreenX;
    let winTop = topWin.mozInnerScreenY;
    // Open toward the page on either side of the window.
    let towardRight =
      (cardLeft + cardRight) / 2 < winLeft + topWin.innerWidth / 2;
    let leftFor = width =>
      towardRight ? cardLeft + CARD_OFFSET : cardRight - CARD_OFFSET - width;

    // The popup manager only keeps the panel on the screen, so move it into
    // the window once its size is known, before it shows.
    panel.addEventListener(
      "popuppositioned",
      () => {
        let content = panel.panelContent.getBoundingClientRect();
        let box = panel.getBoundingClientRect();
        let { width, height } = content;
        let x = Math.max(
          winLeft,
          Math.min(leftFor(width), winLeft + topWin.innerWidth - width)
        );
        let y = Math.max(
          winTop,
          Math.min(panelTop, winTop + topWin.innerHeight - height)
        );
        // moveTo() places the panel's box, which starts a shadow margin
        // before the content.
        panel.moveTo(
          Math.round(x - (content.left - box.left)),
          Math.round(y - (content.top - box.top))
        );
      },
      { once: true }
    );
    panel.openPopupAtScreen(
      Math.round(leftFor(0)),
      Math.round(panelTop),
      false
    );
  }

  /** Hides the overlay or cancels a pending call to open(). */
  hide() {
    this.#openToken++;
    this.#panel?.hidePopup();
  }

  /** Hides and removes the overlay without calling onHidden. */
  destroy() {
    this.#openToken++;
    let panel = this.#panel;
    if (!panel) {
      return;
    }
    this.#panel = null;
    for (let type of ["keydown", "popupshown", "popuphidden"]) {
      panel.removeEventListener(type, this);
    }
    panel.hidePopup();
    panel.remove();
  }

  handleEvent(event) {
    if (event.type == "keydown") {
      if (event.key == "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.#close("escape");
      }
      return;
    }
    if (event.target != this.#panel) {
      return;
    }
    switch (event.type) {
      case "popupshown":
        this.#panel.querySelector("moz-button").focus();
        this.#onShown?.();
        break;
      case "popuphidden":
        this.#onHidden(this.#reason);
        this.#reason = null;
        break;
    }
  }

  #close(reason) {
    this.#reason = reason;
    this.#panel.hidePopup();
  }

  #create() {
    let panel = this.#doc.createXULElement("panel");
    panel.id = OVERLAY_ID;
    panel.setAttribute("orient", "vertical");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-labelledby", TITLE_ID);
    panel.setAttribute("consumeoutsideclicks", "false");
    // Otherwise the popup manager handles Escape before the panel can record it.
    panel.setAttribute("ignorekeys", "true");
    panel.setAttribute("norestorefocus", "true");
    for (let type of ["keydown", "popupshown", "popuphidden"]) {
      panel.addEventListener(type, this);
    }
    let link = this.#doc.createElement("link");
    link.rel = "stylesheet";
    link.href = "chrome://browser/content/widgets/widget-about-overlay.css";
    this.#stylesheetLoaded = new Promise(
      resolve => (link.onload = link.onerror = resolve)
    );
    panel.append(link);
    this.#doc.getElementById("mainPopupSet").append(panel);
    return panel;
  }

  #dateTemplate(type, date) {
    if (!Number.isFinite(date)) {
      return nothing;
    }
    return html`<div class="row">
      <dt
        class="label"
        data-l10n-id=${`custom-widgets-about-${type}-label`}
      ></dt>
      <dd
        class="value"
        data-l10n-id=${`custom-widgets-about-${type}-date`}
        data-l10n-args=${JSON.stringify({ date })}
      ></dd>
    </div>`;
  }

  #template({ description, installDate, updateDate }) {
    return html`<div class="header">
        <img
          class="icon"
          src="chrome://browser/content/widgets/assets/sparkles-16.svg"
          alt=""
        />
        <h2
          id=${TITLE_ID}
          class="title"
          data-l10n-id="custom-widgets-about-title"
        ></h2>
      </div>
      <div class="body" role="document" aria-labelledby=${TITLE_ID}>
        <dl class="details">
          ${this.#dateTemplate("created", installDate)}
          ${this.#dateTemplate("updated", updateDate)}
          ${description
            ? html`<div class="row description">
                <dt
                  class="label"
                  data-l10n-id="custom-widgets-about-description-label"
                ></dt>
                <dd class="value"><q dir="auto">${description}</q></dd>
              </div>`
            : nothing}
        </dl>
      </div>
      <div class="footer">
        <p class="note" data-l10n-id="custom-widgets-about-ai-note"></p>
        <div class="buttons">
          <moz-button
            type="primary"
            data-l10n-id="custom-widgets-about-close-button"
            @click=${() => this.#close("close")}
          ></moz-button>
        </div>
      </div>`;
  }
}
