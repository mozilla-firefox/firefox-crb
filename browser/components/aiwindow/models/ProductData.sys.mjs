/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

/**
 * @import { StructuredMetadata } from "moz-src:///toolkit/components/pageextractor/PageExtractor.d.ts"
 * @import { StructuredMetadataReader } from "moz-src:///toolkit/components/pageextractor/StructuredMetadataReader.sys.mjs"
 */

const lazy = XPCOMUtils.declareLazy({
  schemaOrgName:
    "moz-src:///toolkit/components/pageextractor/StructuredMetadataReader.sys.mjs",
  StructuredMetadataReader:
    "moz-src:///toolkit/components/pageextractor/StructuredMetadataReader.sys.mjs",
});

/** Keeps product data a small addition to GetPageContent.MAX_CHARACTERS. */
export const MAX_PRODUCT_DATA_CHARACTERS = 4000;

export const PRODUCT_DATA_HEADER =
  "Product data the page declares about itself, which may be incomplete or " +
  "wrong:";

const LEFT_OUT_NOTICE = "Some of the page's product data was left out.";

const MAX_VALUE_LENGTH = 100;

/**
 * @param {?string} text
 * @returns {string} The text on one line, so it can't pass for another entry.
 */
function shortLine(text) {
  return (text ?? "").replace(/\s+/g, " ").slice(0, MAX_VALUE_LENGTH);
}

/**
 * @param {StructuredMetadataReader} reader
 * @param {object} item - A product, a variant or an offer.
 * @returns {string} What tells it from its siblings, like "Black, S".
 */
function variantLabel(reader, item) {
  const options = [item.color, item.size]
    .map(
      value => reader.text(value) ?? reader.text(reader.objects(value)[0]?.name)
    )
    .filter(Boolean);
  return options.length
    ? options.map(shortLine).join(", ")
    : shortLine(reader.text(item.name) ?? reader.text(item.sku));
}

/**
 * @param {StructuredMetadataReader} reader
 * @param {object} offer
 * @returns {string} Its price and stock, like "89.99 USD, OutOfStock".
 */
function offerTerms(reader, offer) {
  const [specification = {}] = reader.objects(offer.priceSpecification);
  const range = [offer.lowPrice, offer.highPrice]
    .map(price => reader.text(price))
    .filter(Boolean);
  const price =
    reader.text(offer.price) ??
    reader.text(specification.price) ??
    [...new Set(range)].join(" to ");
  const currency =
    reader.text(offer.priceCurrency) ??
    reader.text(specification.priceCurrency) ??
    "";
  return [
    price && `${price} ${currency}`.trim(),
    lazy.schemaOrgName(reader.text(offer.availability) ?? ""),
  ]
    .filter(Boolean)
    .map(shortLine)
    .join(", ");
}

/**
 * @param {StructuredMetadataReader} reader
 * @param {object} item - A product or a variant.
 * @returns {string[]} A line for each of its own offers with a price or stock.
 */
function offerLines(reader, item) {
  return reader
    .objects(item.offers)
    .flatMap(offer => {
      const offers = reader.objects(offer.offers);
      return offers.length ? offers : [offer];
    })
    .map(offer => {
      const terms = offerTerms(reader, offer);
      const label =
        variantLabel(reader, offer) || variantLabel(reader, item) || "Offer";
      return terms && `- ${label}: ${terms}`;
    })
    .filter(Boolean);
}

/**
 * @param {StructuredMetadataReader} reader
 * @param {object} item - A product or a variant.
 * @param {URL[]} pages - The page's address and its canonical one.
 * @returns {?boolean} Whether its own or its offers' addresses lead to this
 *   page, or null when it gives none on this site.
 */
function isHere(reader, item, pages) {
  const path = ({ pathname }) => pathname.replace(/\/+$/, "");
  const urls = [item, ...reader.objects(item.offers)]
    .map(({ url }) => URL.parse(reader.resolveUrl(url) ?? ""))
    .filter(url => url && pages.some(({ origin }) => origin == url.origin));
  return urls.length
    ? urls.some(url => pages.some(page => path(page) == path(url)))
    : null;
}

/**
 * Lists the price and stock of each variant of the products a page is about,
 * which the page's text often leaves out, such as which sizes are sold out.
 * Leaves out those with a page of their own, like other colors, whose stock
 * would pass for this page's, and what a site that changes pages without
 * loading them left behind.
 *
 * @param {StructuredMetadata} metadata - From the page, so untrusted.
 * @returns {?string} Null when the page declares none.
 */
export function describeProducts(metadata) {
  const reader = new lazy.StructuredMetadataReader(metadata);
  const products = reader
    .findItems("Product", "ProductGroup")
    .filter(item => reader.depthOf(item) == 0);
  const pages = [metadata.documentUrl, metadata.canonicalUrl]
    .map(url => URL.parse(url ?? ""))
    .filter(Boolean);
  const variants = new Set(
    products.flatMap(product => reader.objects(product.hasVariant))
  );

  const entries = new Set();
  for (const product of products) {
    if (variants.has(product)) {
      continue;
    }
    const productIsHere = isHere(reader, product, pages) ?? true;
    const lines = [product, ...reader.objects(product.hasVariant)]
      .filter(entry => isHere(reader, entry, pages) ?? productIsHere)
      .flatMap(entry => offerLines(reader, entry));
    if (lines.length) {
      const name = shortLine(reader.text(product.name)) || "Product";
      entries.add([name, ...new Set(lines)].join("\n"));
    }
  }
  if (!entries.size) {
    return null;
  }

  const kept = [PRODUCT_DATA_HEADER];
  let length = PRODUCT_DATA_HEADER.length + 1 + LEFT_OUT_NOTICE.length;
  for (const line of [...entries].join("\n").split("\n")) {
    length += 1 + line.length;
    if (length > MAX_PRODUCT_DATA_CHARACTERS) {
      kept.push(LEFT_OUT_NOTICE);
      break;
    }
    kept.push(line);
  }
  return kept.join("\n");
}
