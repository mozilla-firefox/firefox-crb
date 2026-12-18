/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { html } from "chrome://global/content/vendor/lit.all.mjs";

/**
 * A comparison field, as described by the RankedTable `Field` schema in
 * component_schema.json.
 *
 * @typedef {object} Field
 * @property {string} key - Property read from each row object.
 * @property {string} [label] - Field label. Falls back to `key`.
 * @property {"text"|"number"|"currency"|"rating"|"date"} [type] - How the
 *   value is formatted.
 * @property {"title"|"subtitle"|"detail"} [role] - How the field is used
 *   in the table layout.
 * @property {string} [prefix] - Text put before every value.
 * @property {string} [suffix] - Text put after every value.
 * @property {number} [max] - Denominator for `rating`.
 * @property {string} [currency] - ISO 4217 code for `currency`.
 */

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T/;

const formatters = new Map();

/**
 * @param {string} key
 * @param {Function} create
 * @returns {Intl.NumberFormat|Intl.DateTimeFormat}
 */
function formatter(key, create) {
  let instance = formatters.get(key);
  if (!instance) {
    instance = create();
    formatters.set(key, instance);
  }
  return instance;
}

function numberFormatter() {
  return formatter("number", () => new Intl.NumberFormat());
}

function ratingFormatter() {
  return formatter(
    "rating",
    () => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
  );
}

function currencyFormatter(currency) {
  return formatter(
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
  return formatter(
    `date:${timeZone ?? ""}`,
    () => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone })
  );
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
export function formatValue(field, row) {
  const value = row?.[field.key];
  if (value == null || value === "") {
    return "";
  }
  const prefix = field.prefix ?? "";
  const suffix = field.suffix ?? "";
  const isNumber = typeof value == "number" && Number.isFinite(value);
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
      const isoDate =
        typeof value == "string" &&
        (DATE_ONLY.test(value) || ISO_DATE_TIME.test(value));
      const date = isoDate ? new Date(value) : null;
      if (!date || Number.isNaN(date.valueOf())) {
        return `${prefix}${value}${suffix}`;
      }
      const timeZone = DATE_ONLY.test(value) ? "UTC" : undefined;
      return `${prefix}${dateFormatter(timeZone).format(date)}${suffix}`;
    }
    default:
      return `${prefix}${value}${suffix}`;
  }
}
