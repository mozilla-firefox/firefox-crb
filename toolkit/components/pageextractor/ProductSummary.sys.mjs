/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// @ts-check

/**
 * @import { JsonObject, JsonValue } from './PageExtractor.d.ts'
 * @import { StructuredMetadataReader } from './StructuredMetadataReader.sys.mjs'
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  schemaOrgName:
    "moz-src:///toolkit/components/pageextractor/StructuredMetadataReader.sys.mjs",
});

// The page controls these sizes. A listing's other products are in its text.
const MAX_PRODUCTS = 5;
const MAX_VARIANTS = 30;
const MAX_OFFERS = 30;
const MAX_VALUE_LENGTH = 200;
const MAX_SUMMARY_LENGTH = 4000;

const AVAILABILITY_LABELS = new Map([
  ["InStock", "in stock"],
  ["OutOfStock", "out of stock"],
  ["SoldOut", "sold out"],
  ["LimitedAvailability", "limited availability"],
  ["PreOrder", "pre-order"],
  ["PreSale", "pre-sale"],
  ["BackOrder", "back-order"],
  ["Discontinued", "discontinued"],
  ["InStoreOnly", "in store only"],
  ["OnlineOnly", "online only"],
]);

/**
 * @typedef {object} OfferSummary
 * @property {string} label - The offer's name, or empty.
 * @property {string[]} prices - As the page wrote them.
 * @property {string} currency - As the page wrote it, or empty.
 * @property {string | null} availability - A readable label.
 */

/**
 * @param {StructuredMetadataReader} reader
 * @param {JsonValue | undefined} value - A property value.
 * @returns {string | null} Single-line text, short enough to show.
 */
function shortText(reader, value) {
  const text = reader.text(value);
  return text && text.slice(0, MAX_VALUE_LENGTH).replaceAll("\n", " ");
}

/**
 * Drops the rest before following references, as many of them can point to the
 * same long list.
 *
 * @param {StructuredMetadataReader} reader
 * @param {JsonValue | undefined} value - A property value.
 * @param {number} limit
 * @returns {JsonObject[]}
 */
function firstObjects(reader, value, limit) {
  return reader.objects(Array.isArray(value) ? value.slice(0, limit) : value);
}

/**
 * @param {StructuredMetadataReader} reader
 * @param {JsonValue | undefined} value - A property value of `availability`.
 * @returns {string | null}
 */
function availabilityLabel(reader, value) {
  const text = shortText(reader, value);
  if (!text) {
    return null;
  }
  const name = lazy.schemaOrgName(text);
  return AVAILABILITY_LABELS.get(name) ?? name;
}

/**
 * An aggregate offer stands for the offers inside it. Only one level is read,
 * as the page controls how deep the data goes.
 *
 * @param {StructuredMetadataReader} reader
 * @param {JsonValue | undefined} value - A property value of `offers`.
 * @returns {OfferSummary[]}
 */
function readOffers(reader, value) {
  return firstObjects(reader, value, MAX_OFFERS)
    .flatMap(offer => {
      const nested = firstObjects(reader, offer.offers, MAX_OFFERS);
      return (nested.length ? nested : [offer]).map(single => {
        const [specification] = firstObjects(
          reader,
          single.priceSpecification,
          1
        );
        return {
          label: shortText(reader, single.name) ?? "",
          prices: [
            single.price ?? specification?.price,
            single.lowPrice,
            single.highPrice,
          ].flatMap(price => shortText(reader, price) ?? []),
          currency:
            shortText(reader, single.priceCurrency) ??
            shortText(reader, specification?.priceCurrency) ??
            shortText(reader, offer.priceCurrency) ??
            "",
          availability: availabilityLabel(reader, single.availability),
        };
      });
    })
    .slice(0, MAX_OFFERS);
}

/**
 * @param {StructuredMetadataReader} reader
 * @param {JsonObject} variant
 * @returns {string} Its color and size, or its name when it has neither.
 */
function variantLabel(reader, variant) {
  const size =
    shortText(reader, variant.size) ??
    // A size can be written as a SizeSpecification.
    shortText(reader, firstObjects(reader, variant.size, 1)[0]?.name);
  return (
    [shortText(reader, variant.color), size].filter(Boolean).join(" ") ||
    (shortText(reader, variant.name) ?? "")
  );
}

/**
 * @param {OfferSummary[]} offers
 * @returns {string} The price or price range in each currency.
 */
function formatPrices(offers) {
  /** @type {Map<string, string[]>} */
  const pricesByCurrency = new Map();
  for (const { prices, currency } of offers) {
    if (prices.length) {
      const known = pricesByCurrency.get(currency) ?? [];
      pricesByCurrency.set(currency, [...known, ...prices]);
    }
  }
  return [...pricesByCurrency]
    .map(([currency, prices]) => {
      const numbers = prices.map(Number);
      const low = Math.min(...numbers);
      const high = Math.max(...numbers);
      let price = prices[0];
      if (Number.isNaN(low)) {
        price = [...new Set(prices)].join(", ");
      } else if (low != high) {
        price = `${prices[numbers.indexOf(low)]}–${prices[numbers.indexOf(high)]}`;
      }
      return `${price} ${currency}`.trim();
    })
    .join(", ");
}

/**
 * @param {Array<{ label: string, availability: string }>} stock
 * @returns {string} One label when all of the stock is alike, or else a label
 *   for each variant or offer.
 */
function formatStock(stock) {
  const labels = new Set(stock.map(({ availability }) => availability));
  if (labels.size <= 1) {
    return [...labels].join("");
  }
  const entries = stock.map(({ label, availability }) =>
    label ? `${label}: ${availability}` : availability
  );
  return [...new Set(entries)].join("; ");
}

/**
 * Pages describe a product's price and stock to search engines in schema.org
 * markup, and the visible text often leaves them out.
 *
 * @param {StructuredMetadataReader} reader
 * @returns {string} Lines with the price and stock of the page's top-level
 *   products, or an empty string when it declares neither.
 */
export function summarizeProducts(reader) {
  const lines = reader
    .findItems("Product", "ProductGroup")
    .filter(product => reader.depthOf(product) == 0)
    .slice(0, MAX_PRODUCTS)
    .flatMap(product => {
      const variants = firstObjects(reader, product.hasVariant, MAX_VARIANTS);
      const entries = variants.length
        ? variants.map(variant => ({
            label: variantLabel(reader, variant),
            offers: readOffers(reader, variant.offers ?? product.offers),
          }))
        : [{ label: "", offers: readOffers(reader, product.offers) }];

      const price = formatPrices(entries.flatMap(({ offers }) => offers));
      const stock = formatStock(
        entries.flatMap(({ label, offers }) =>
          offers.flatMap(offer =>
            offer.availability
              ? [
                  {
                    label: label || offer.label,
                    availability: offer.availability,
                  },
                ]
              : []
          )
        )
      );
      if (!price && !stock) {
        return [];
      }
      const name = shortText(reader, product.name);
      return [
        name && `Product: ${name}`,
        price && `Price: ${price}`,
        stock && `Availability: ${stock}`,
      ].filter(Boolean);
    });

  return lines.length
    ? ["Product data from the page:", ...lines]
        .join("\n")
        .slice(0, MAX_SUMMARY_LENGTH)
    : "";
}
