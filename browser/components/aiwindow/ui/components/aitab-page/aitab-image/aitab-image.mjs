/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { html, nothing } from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";

/**
 * Images are 16:9 and reserve their space, hidden, until they load and pass
 * the upscale check. Nothing renders without a src, once loading fails, or
 * when showing the image at `renderWidth` would upscale it past
 * `AITabImage.maxUpscale`. Either failure sets the `failed` custom state, so
 * containers can drop the image's space, and fires `error` on this element.
 * Images load eagerly, so a failure changes the layout before the reader
 * scrolls to it.
 *
 * @property {string} src - Image URL.
 * @property {string} alt - Alternative text; empty marks the image decorative.
 * @property {number} [renderWidth] - Largest CSS width the container renders
 *   this image at.
 */
export class AITabImage extends MozLitElement {
  #internals = this.attachInternals();

  static maxUpscale = 1.5;
  // DPR the images were captured for; excludes page zoom.
  static devicePixelRatio = 1;

  static properties = {
    src: { type: String },
    alt: { type: String },
    renderWidth: { type: Number },
    failed: { type: Boolean, state: true },
    accepted: { type: Boolean, state: true },
  };

  constructor() {
    super();
    this.src = "";
    this.alt = "";
    // The widest AITab image render.
    this.renderWidth = 660;
    this.failed = false;
    this.accepted = false;
  }

  willUpdate(changedProperties) {
    if (changedProperties.has("src")) {
      this.failed = false;
      this.accepted = false;
    }
    if (this.failed) {
      this.#internals.states.add("failed");
    } else {
      this.#internals.states.delete("failed");
    }
  }

  #fail() {
    this.failed = true;
    this.dispatchEvent(new Event("error"));
  }

  #onLoad(event) {
    const { naturalWidth, naturalHeight } = event.target;
    const renderWidth = this.renderWidth * AITabImage.devicePixelRatio;
    // Captures truncate fractional heights, so a 16:9 image is a pixel short.
    const renderHeight = Math.floor((renderWidth * 9) / 16);
    const upscale = Math.max(
      renderWidth / naturalWidth,
      renderHeight / naturalHeight
    );
    if (upscale > AITabImage.maxUpscale) {
      this.#fail();
    } else {
      this.accepted = true;
    }
  }

  render() {
    if (!this.src || this.failed) {
      return nothing;
    }

    return html`
      <link
        rel="stylesheet"
        href="chrome://browser/content/aiwindow/components/aitab-image.css"
      />
      <div class="aitab-image">
        <img
          class=${this.accepted
            ? "aitab-image-img"
            : "aitab-image-img aitab-image-pending"}
          src=${this.src}
          alt=${this.alt ?? ""}
          @load=${this.#onLoad}
          @error=${this.#fail}
        />
      </div>
    `;
  }
}

customElements.define("aitab-image", AITabImage);
