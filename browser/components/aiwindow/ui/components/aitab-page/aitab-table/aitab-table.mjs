/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { html, nothing } from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
import { httpUrl } from "chrome://browser/content/aiwindow/modules/AITabUtils.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-image.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/smartwindow-chip.mjs";

/**
 * A column of the table, as described by the RankedTable `Field` schema in
 * component_schema.json.
 *
 * @typedef {object} Field
 * @property {string} key - Property read from each row object.
 * @property {string} [label] - Column heading; falls back to `key`.
 * @property {"text"|"number"|"currency"|"rating"|"date"} type - How the value
 *   is formatted.
 * @property {"title"|"subtitle"|"detail"} [role] - Where the value renders:
 *   title and subtitle share the first column, detail gets its own column.
 * @property {string} [prefix] - Text put before every value.
 * @property {string} [suffix] - Text put after every value.
 * @property {number} [max] - Denominator for `rating`.
 * @property {string} [currency] - ISO 4217 code for `currency`.
 * @property {"min"|"max"} [goal] - Which end of the range to sort first.
 */

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T/;

const SORT_STATUS_L10N_IDS = {
  ascending: "ai-tab-table-sort-status-ascending",
  descending: "ai-tab-table-sort-status-descending",
  original: "ai-tab-table-sort-status-restored",
};

const intlInstances = new Map();

/**
 * @param {string} key
 * @param {Function} create
 * @returns {Intl.NumberFormat|Intl.DateTimeFormat|Intl.Collator}
 */
function getIntlInstance(key, create) {
  let instance = intlInstances.get(key);
  if (!instance) {
    instance = create();
    intlInstances.set(key, instance);
  }
  return instance;
}

function numberFormatter() {
  return getIntlInstance("number", () => new Intl.NumberFormat());
}

function ratingFormatter() {
  return getIntlInstance(
    "rating",
    () => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
  );
}

function currencyFormatter(currency) {
  return getIntlInstance(
    `currency:${currency}`,
    () =>
      new Intl.NumberFormat(undefined, {
        style: "currency",
        currency,
        trailingZeroDisplay: "stripIfInteger",
      })
  );
}

function dateFormatter(timeZone) {
  return getIntlInstance(
    `date:${timeZone ?? ""}`,
    () => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone })
  );
}

function textCollator() {
  return getIntlInstance(
    "text-sort",
    () => new Intl.Collator(undefined, { numeric: true })
  );
}

/**
 * @param {Field} field
 * @param {*} value A nonempty cell value.
 * @returns {string|number|undefined} The sortable value, if it matches the column type.
 */
function getSortValue(field, value) {
  switch (field.type) {
    case "text":
      return String(value);
    case "date":
      return parseDateValue(value)?.getTime();
    default:
      return Number.isFinite(value) ? value : undefined;
  }
}

/**
 * @param {*} value
 * @returns {?Date} The parsed ISO date, if valid.
 */
function parseDateValue(value) {
  if (
    typeof value != "string" ||
    !(DATE_ONLY.test(value) || ISO_DATE_TIME.test(value))
  ) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? null : date;
}

/**
 * @param {object[]} rows The rows in model order.
 * @param {Field} field
 * @param {"ascending"|"descending"} direction
 * @returns {object[]} The rows in display order.
 */
function sortRows(rows, field, direction) {
  const entries = rows.map(row => {
    const value = row?.[field.key];
    if (value == null || value === "") {
      return { row, group: "empty" };
    }
    const sortValue = getSortValue(field, value);
    const group = sortValue === undefined ? "untyped" : "sortable";
    return { row, sortValue, group };
  });
  const {
    sortable = [],
    untyped = [],
    empty = [],
  } = Object.groupBy(entries, entry => entry.group);

  const compare =
    field.type == "text" ? textCollator().compare : (a, b) => a - b;
  const order = direction == "ascending" ? 1 : -1;
  sortable.sort((a, b) => order * compare(a.sortValue, b.sortValue));
  return [...sortable, ...untyped, ...empty].map(({ row }) => row);
}

/**
 * Formats a row's value for one column. Only machine-typed values are
 * formatted: numbers, and dates written as ISO 8601. A value the model already
 * wrote out as text, in whatever language and notation, is shown as it is.
 *
 * @param {Field} field
 * @param {object} row
 * @returns {string|import("lit").TemplateResult}
 */
function formatValue(field, row) {
  const value = row?.[field.key];
  if (value == null || value === "") {
    return "";
  }
  const prefix = field.prefix ?? "";
  const suffix = field.suffix ?? "";
  const isNumber = Number.isFinite(value);
  switch (field.type) {
    case "number": {
      const text = isNumber ? numberFormatter().format(value) : value;
      return `${prefix}${text}${suffix}`;
    }
    case "currency": {
      if (!isNumber) {
        return `${prefix}${value}${suffix}`;
      }
      let text;
      try {
        text = currencyFormatter(field.currency ?? "USD").format(value);
      } catch {
        // The model gave a currency code Intl does not know.
        text = numberFormatter().format(value);
      }
      return `${prefix}${text}${suffix}`;
    }
    case "rating": {
      if (!isNumber) {
        return `${prefix}${value}${suffix}`;
      }
      const args = JSON.stringify({
        value: ratingFormatter().format(value),
        max: numberFormatter().format(field.max ?? 5),
      });
      return html`${prefix}<span
          data-l10n-id="ai-tab-table-rating"
          data-l10n-args=${args}
        ></span
        >${suffix}`;
    }
    case "date": {
      const date = parseDateValue(value);
      if (!date) {
        return `${prefix}${value}${suffix}`;
      }
      const timeZone = DATE_ONLY.test(value) ? "UTC" : undefined;
      return `${prefix}${dateFormatter(timeZone).format(date)}${suffix}`;
    }
    default:
      return `${prefix}${value}${suffix}`;
  }
}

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

  #sort = null;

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

  #initialSortDirection(field) {
    return field.goal == "max" ? "descending" : "ascending";
  }

  /**
   * Cycles through the preferred direction, its reverse, and model order.
   *
   * @param {Field} field The column whose heading was activated.
   */
  #sortColumn(field) {
    const initialDirection = this.#initialSortDirection(field);
    const currentDirection =
      this.#sort?.field === field ? this.#sort.direction : null;
    let direction = initialDirection;
    if (currentDirection == initialDirection) {
      direction = currentDirection == "ascending" ? "descending" : "ascending";
    } else if (currentDirection) {
      direction = null;
    }
    this.#sort = { field, direction };
    this.requestUpdate();

    let sortState = "model_order";
    if (direction !== null) {
      sortState = direction === initialDirection ? "best_first" : "reversed";
    }
    this.dispatchEvent(
      new CustomEvent("AITab:RecordTableSort", {
        bubbles: true,
        composed: true,
        detail: {
          column_type: field.type,
          goal: field.goal ?? "none",
          sort_state: sortState,
        },
      })
    );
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
        <div class=${hasImage ? "aitab-table-name-cell-layout" : nothing}>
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

  #renderHeadingButton(field) {
    const direction = this.#sort?.field === field ? this.#sort.direction : null;
    const iconDirection = direction ?? this.#initialSortDirection(field);
    const icon = iconDirection == "descending" ? "arrow-down" : "arrow-up";
    const label = this.#label(field);
    return html`<th scope="col" aria-sort=${direction ?? nothing}>
      <moz-button
        class="aitab-table-heading-button"
        iconposition="end"
        type="ghost"
        .iconSrc=${`chrome://global/skin/icons/${icon}.svg`}
        .tooltipText=${label}
        @click=${() => this.#sortColumn(field)}
      >
        ${label}
      </moz-button>
    </th>`;
  }

  render() {
    const { title, subtitles, details } = this.#columnsByRole;
    if (!title) {
      return nothing;
    }
    const sort = this.columns.includes(this.#sort?.field) ? this.#sort : null;
    const rows = sort?.direction
      ? sortRows(this.rows, sort.field, sort.direction)
      : this.rows;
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
        <div class="aitab-table-scroll">
          <table
            aria-labelledby=${this.heading ? "heading" : nothing}
            data-detail-column-count=${details.length}
          >
            <colgroup>
              <col class="aitab-table-name-col" />
            </colgroup>
            <thead>
              <tr>
                ${this.#renderHeadingButton(title)}
                ${details.map(field => this.#renderHeadingButton(field))}
              </tr>
            </thead>
            <tbody>
              ${rows.map(row =>
                this.#renderRow(row, { title, subtitles, details })
              )}
            </tbody>
          </table>
        </div>
        <div class="aitab-table-sort-status" role="status">
          ${sort
            ? html`<span
                data-l10n-id=${SORT_STATUS_L10N_IDS[
                  sort.direction ?? "original"
                ]}
                data-l10n-args=${sort.direction
                  ? JSON.stringify({ column: this.#label(sort.field) })
                  : nothing}
              ></span>`
            : nothing}
        </div>
      </section>
    `;
  }
}

customElements.define("aitab-table", AITabTable);
