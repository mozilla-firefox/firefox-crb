/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { html, nothing } from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
import { formatValue } from "chrome://browser/content/aiwindow/modules/AITabFieldFormatter.mjs";
import { httpUrl } from "chrome://browser/content/aiwindow/modules/AITabUtils.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-image.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/smartwindow-chip.mjs";

/** @import { Field } from "chrome://browser/content/aiwindow/modules/AITabFieldFormatter.mjs" */

/**
 * Compares a small set of items across a few text attributes: a header row of
 * column labels and one row per item, whose name leads the row and can carry
 * a chip naming the site the item came from.
 *
 * @property {string} heading - Short title above the table.
 * @property {string} description - Optional one-sentence subtitle.
 * @property {Field[]} columns - Column definitions.
 * @property {object[]} rows - One object per item, keyed by the column keys.
 *   An optional `href` is the page the item came from, rendered as a source
 *   chip in the name cell.
 */
export class AITabTable extends MozLitElement {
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

  /**
   * Splits the columns by where they render. The first column that is not a
   * subtitle stands in as the title when no column claims that role.
   *
   * @returns {{title: ?Field, subtitles: Field[], details: Field[]}}
   */
  get #columnsByRole() {
    const title =
      this.columns.find(field => field.role == "title") ??
      this.columns.find(field => field.role != "subtitle");
    const subtitles = this.columns.filter(field => field.role == "subtitle");
    const details = this.columns.filter(
      field => field !== title && field.role != "subtitle"
    );
    return { title, subtitles, details };
  }

  #label(field) {
    return field.label || field.key;
  }

  #renderSourceChip(row) {
    const url = httpUrl(row?.href);
    if (!url) {
      return nothing;
    }
    return html`<smartwindow-chip
      class="aitab-table-source"
      type="source"
      .label=${url.hostname}
      .href=${url.href}
      .iconSrc=${`page-icon:${url.href}`}
      openLinkEvent="AITab:OpenLink"
    ></smartwindow-chip>`;
  }

  #renderRow(row, { title, subtitles, details }) {
    const hasImage = !!row?.image;
    const subtitleValues = subtitles
      .map(field => formatValue(field, row))
      .filter(Boolean);
    return html`<tr>
      <th scope="row">
        <div class=${hasImage ? "aitab-table-header-group" : nothing}>
          ${hasImage
            ? html`<aitab-image
                class="aitab-table-image"
                .src=${row.image.src}
              ></aitab-image>`
            : nothing}
          <div class="aitab-table-name-cell">
            <span class="aitab-table-name">${formatValue(title, row)}</span>
            ${subtitleValues.map(
              text => html`<span class="aitab-table-subtitle">${text}</span>`
            )}
            ${this.#renderSourceChip(row)}
          </div>
        </div>
      </th>
      ${details.map(field => html`<td>${formatValue(field, row)}</td>`)}
    </tr>`;
  }

  render() {
    const { title, subtitles, details } = this.#columnsByRole;
    if (!title) {
      return nothing;
    }
    return html`
      <link
        rel="stylesheet"
        href="chrome://browser/content/aiwindow/components/aitab-base.css"
      />
      <link
        rel="stylesheet"
        href="chrome://browser/content/aiwindow/components/aitab-table.css"
      />
      <section class="aitab-table">
        ${this.heading
          ? html`<h2 id="heading" class="aitab-heading-3">${this.heading}</h2>`
          : nothing}
        ${this.description
          ? html`<p class="aitab-table-description">${this.description}</p>`
          : nothing}
        <table
          aria-labelledby=${this.heading ? "heading" : nothing}
          data-details=${details.length}
        >
          <colgroup>
            <col class="aitab-table-name-col" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">${this.#label(title)}</th>
              ${details.map(
                field => html`<th scope="col">${this.#label(field)}</th>`
              )}
            </tr>
          </thead>
          <tbody>
            ${this.rows.map(row =>
              this.#renderRow(row, { title, subtitles, details })
            )}
          </tbody>
        </table>
      </section>
    `;
  }
}

customElements.define("aitab-table", AITabTable);
