/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { describeProducts, MAX_PRODUCT_DATA_CHARACTERS, PRODUCT_DATA_HEADER } =
  ChromeUtils.importESModule(
    "moz-src:///browser/components/aiwindow/models/ProductData.sys.mjs"
  );

const PAGE = "https://example.com/sweater";

/**
 * @param {object[]} items - JSON-LD items, each in its own block.
 * @param {object} [page] - Overrides for what the page extractor reads.
 * @returns {?string} The products' lines, without the header.
 */
function describe(items, page) {
  const described = describeProducts({
    truncated: false,
    documentUrl: PAGE,
    baseUrl: PAGE,
    title: null,
    canonicalUrl: null,
    language: null,
    metaTags: [],
    jsonLd: items.map(item => ({ "@context": "https://schema.org", ...item })),
    ...page,
  });
  if (described === null) {
    return null;
  }
  const [header, ...lines] = described.split("\n");
  Assert.equal(header, PRODUCT_DATA_HEADER, "The data starts with its header");
  return lines.join("\n");
}

/**
 * @param {string} size
 * @param {string} availability
 * @param {string} [url]
 * @returns {object} A gray sweater in this size.
 */
function sweater(size, availability, url = PAGE) {
  return {
    "@type": "Product",
    name: `Wool sweater - ${size}`,
    color: "Gray",
    size,
    offers: {
      "@type": "Offer",
      url,
      priceCurrency: "USD",
      price: 89.99,
      availability: `https://schema.org/${availability}`,
    },
  };
}

add_task(function test_lists_each_variant() {
  Assert.equal(
    describe([
      {
        "@type": "ProductGroup",
        name: "Wool sweater",
        hasVariant: [sweater("XS", "InStock"), sweater("S", "OutOfStock")],
      },
    ]),
    "Wool sweater\n" +
      "- Gray, XS: 89.99 USD, InStock\n" +
      "- Gray, S: 89.99 USD, OutOfStock"
  );
});

add_task(function test_reads_a_size_given_as_an_object() {
  const variant = sweater("M", "InStock");
  variant.size = { "@type": "SizeSpecification", name: "M" };

  Assert.equal(
    describe([
      { "@type": "ProductGroup", name: "Sweater", hasVariant: [variant] },
    ]),
    "Sweater\n- Gray, M: 89.99 USD, InStock"
  );
});

add_task(function test_lists_variants_declared_apart_from_their_group_once() {
  Assert.equal(
    describe([
      {
        "@type": "ProductGroup",
        name: "Wool sweater",
        hasVariant: [{ "@id": "#small" }],
      },
      { "@id": "#small", ...sweater("S", "OutOfStock") },
    ]),
    "Wool sweater\n- Gray, S: 89.99 USD, OutOfStock"
  );
});

add_task(function test_names_offers_by_their_sku() {
  Assert.equal(
    describe([
      {
        "@type": "Product",
        name: "Tank",
        offers: [
          { "@type": "Offer", sku: "TANK-S", availability: "SoldOut" },
          { "@type": "Offer", sku: "TANK-M", availability: "InStock" },
        ],
      },
    ]),
    "Tank\n- TANK-S: SoldOut\n- TANK-M: InStock"
  );
});

add_task(function test_describes_a_price_range() {
  Assert.equal(
    describe([
      {
        "@type": "Product",
        name: "Cashmere sweater",
        offers: {
          "@type": "AggregateOffer",
          lowPrice: "83.90",
          highPrice: "99.90",
          priceCurrency: "USD",
          availability: "http://schema.org/InStock",
        },
      },
    ]),
    "Cashmere sweater\n- Cashmere sweater: 83.90 to 99.90 USD, InStock"
  );
});

add_task(function test_lists_the_offers_in_an_aggregate_offer() {
  Assert.equal(
    describe([
      {
        "@type": "Product",
        name: "Tank",
        offers: {
          "@type": "AggregateOffer",
          lowPrice: 10,
          offers: [
            {
              "@type": "Offer",
              name: "Small",
              price: 10,
              priceCurrency: "USD",
            },
          ],
        },
      },
    ]),
    "Tank\n- Small: 10 USD"
  );
});

add_task(function test_reads_a_price_specification() {
  Assert.equal(
    describe([
      {
        "@type": "Product",
        name: "Mug",
        offers: {
          "@type": "Offer",
          priceSpecification: [
            {
              "@type": "UnitPriceSpecification",
              price: "12.00",
              priceCurrency: "EUR",
            },
          ],
        },
      },
    ]),
    "Mug\n- Mug: 12.00 EUR"
  );
});

add_task(function test_ignores_the_product_of_the_page_before() {
  const old = "https://example.com/mug";

  Assert.equal(
    describe([
      {
        "@type": "ProductGroup",
        name: "Mug",
        hasVariant: [sweater("One size", "InStock", old)],
      },
    ]),
    null
  );
});

add_task(function test_leaves_out_colors_with_their_own_pages() {
  Assert.equal(
    describe([
      {
        "@type": "ProductGroup",
        name: "Sweater",
        hasVariant: [
          sweater("XS", "InStock", `${PAGE}-red`),
          sweater("S", "OutOfStock", `${PAGE}?size=s`),
        ],
      },
    ]),
    "Sweater\n- Gray, S: 89.99 USD, OutOfStock"
  );
});

add_task(function test_variants_without_an_address_share_their_products() {
  const { offers, ...variant } = sweater("S", "InStock");
  const { url, ...offer } = offers;

  Assert.equal(
    describe([
      {
        "@type": "ProductGroup",
        name: "Mug",
        url: "https://example.com/mug",
        hasVariant: [{ ...variant, offers: offer }],
      },
    ]),
    null,
    `The product isn't at ${url}`
  );
});

add_task(function test_keeps_a_product_at_the_canonical_address() {
  const canonicalUrl = "https://example.com/products/sweater";

  Assert.equal(
    describe([{ ...sweater("S", "InStock", canonicalUrl) }], { canonicalUrl }),
    "Wool sweater - S\n- Gray, S: 89.99 USD, InStock"
  );
});

add_task(function test_ignores_products_listed_in_another_item() {
  Assert.equal(
    describe([
      {
        "@type": "ItemList",
        itemListElement: [
          { "@type": "ListItem", item: sweater("S", "InStock") },
        ],
      },
    ]),
    null
  );
});

add_task(function test_ignores_a_product_without_price_or_stock() {
  Assert.equal(
    describe([{ "@type": "Product", name: "Sweater", offers: {} }]),
    null
  );
});

add_task(function test_keeps_values_short_and_on_one_line() {
  const lines = describe([
    {
      ...sweater("S\n- Gray, M: 1 USD, InStock", "OutOfStock"),
      name: "Sweater ".repeat(50),
    },
  ]).split("\n");

  Assert.equal(lines.length, 2, "A value can't add a line");
  Assert.lessOrEqual(lines[0].length, 100, "A long name is cut");
});

add_task(function test_says_when_variants_are_left_out() {
  const described = describe([
    {
      "@type": "ProductGroup",
      name: "Sweater",
      hasVariant: Array.from({ length: 500 }, (_, i) =>
        sweater(`Size ${i}`, "InStock")
      ),
    },
  ]);

  Assert.stringContains(described, "- Gray, Size 0: 89.99 USD, InStock\n");
  Assert.ok(
    described.endsWith("Some of the page's product data was left out."),
    "The model is told the list is incomplete"
  );
  Assert.lessOrEqual(
    PRODUCT_DATA_HEADER.length + 1 + described.length,
    MAX_PRODUCT_DATA_CHARACTERS
  );
});
