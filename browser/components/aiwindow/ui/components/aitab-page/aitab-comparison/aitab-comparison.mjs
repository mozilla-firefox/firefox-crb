/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { html, nothing } from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
import { formatValue } from "chrome://browser/content/aiwindow/modules/AITabFieldFormatter.mjs";
import { httpUrl } from "chrome://browser/content/aiwindow/modules/AITabUtils.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/smartwindow-chip.mjs";

/** @import { Field } from "chrome://browser/content/aiwindow/modules/AITabFieldFormatter.mjs" */

/**
 * Displays items as columns and their attributes as rows.
 *
 * @property {string} heading - Title above the comparison.
 * @property {string} description - Optional description above the table.
 * @property {Field[]} columns - Field definitions for the comparison.
 * @property {object[]} rows - Items with a title and values keyed by field.
 *   Each item can also have an eyebrow, an image with a src and optional
 *   alt_text, and an href for its source.
 */
export class AITabComparison extends MozLitElement {
  static properties = {
    heading: { type: String },
    description: { type: String },
    columns: { type: Array, attribute: false },
    rows: { type: Array, attribute: false },
  };

  constructor() {
    super();
    this.heading = "";
    this.description = "";
    this.columns = [];
    this.rows = [];
  }

  #renderItemHeader(item) {
    const image = URL.parse(item.image?.src ?? "");
    const source = httpUrl(item.href);

    return html`<th scope="col">
      ${image?.href.startsWith("chrome://browser/content/aiwindow/assets/")
        ? html`<img
            class="aitab-comparison-image"
            src=${image.href}
            alt=${item.image.alt_text ?? ""}
            loading="lazy"
          />`
        : nothing}
      ${item.eyebrow
        ? html`<div class="aitab-eyebrow">${item.eyebrow}</div>`
        : nothing}
      <div class="aitab-comparison-title">${item.title}</div>
      ${source
        ? html`<smartwindow-chip
            class="aitab-comparison-chip"
            type="source"
            .label=${source.hostname}
            .href=${source.href}
            .iconSrc=${`page-icon:${source.href}`}
            openLinkEvent="AITab:OpenLink"
          ></smartwindow-chip>`
        : nothing}
    </th>`;
  }

  render() {
    if (!this.columns.length || !this.rows.length) {
      return nothing;
    }

    return html`
      <link
        rel="stylesheet"
        href="chrome://browser/content/aiwindow/components/aitab-base.css"
      />
      <link
        rel="stylesheet"
        href="chrome://browser/content/aiwindow/components/aitab-comparison.css"
      />
      <section class="aitab-comparison">
        ${this.heading ? html`<h2 id="heading">${this.heading}</h2>` : nothing}
        ${this.description ? html`<p>${this.description}</p>` : nothing}

        <table
          class="aitab-comparison-table"
          aria-labelledby=${this.heading ? "heading" : nothing}
        >
          <thead>
            <tr>
              <td></td>
              ${this.rows.map(item => this.#renderItemHeader(item))}
            </tr>
          </thead>
          <tbody>
            ${this.columns.map(
              field =>
                html`<tr>
                  <th scope="row">${field.label || field.key}</th>
                  ${this.rows.map(
                    item => html`<td>${formatValue(field, item)}</td>`
                  )}
                </tr>`
            )}
          </tbody>
        </table>
      </section>
    `;
  }
}

customElements.define("aitab-comparison", AITabComparison);
