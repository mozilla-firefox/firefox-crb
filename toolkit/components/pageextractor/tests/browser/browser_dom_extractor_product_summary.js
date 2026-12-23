/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

function productGroup(sizes) {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "ProductGroup",
    name: "8 Ball Zip Hoodie",
    hasVariant: sizes.map(([size, availability]) => ({
      "@type": "Product",
      size,
      offers: {
        "@type": "Offer",
        price: "165",
        priceCurrency: "CAD",
        availability: `https://schema.org/${availability}`,
      },
    })),
  });
}

async function getProductPageText(jsonLd) {
  const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  const { cleanup, getPageExtractor } = await html`
    <script type="application/ld+json">
      ${jsonLd}
    </script>
    <div>
      <h1>8 BALL ZIP HOODIE</h1>
      <div>$165</div>
      <button disabled>XS</button>
      <button disabled>S</button>
    </div>
  `;
  const { text } = await getPageExtractor().getText();
  await cleanup();
  return text;
}

add_task(async function test_sold_out_product_is_reported() {
  const text = await getProductPageText(
    productGroup([
      ["XS", "OutOfStock"],
      ["S", "OutOfStock"],
    ])
  );
  is(
    text,
    [
      "Product data from the page:",
      "Product: 8 Ball Zip Hoodie",
      "Price: 165 CAD",
      "Availability: out of stock",
      "",
      "8 BALL ZIP HOODIE\n$165\nXS\nS",
    ].join("\n"),
    "A product with every size sold out says so before the page text"
  );
});

add_task(async function test_availability_is_listed_per_size() {
  const text = await getProductPageText(
    productGroup([
      ["XS", "InStock"],
      ["S", "OutOfStock"],
    ])
  );
  ok(
    text.includes("Availability: XS: in stock; S: out of stock"),
    "Each size reports its own availability"
  );
});

add_task(async function test_variants_differing_in_color_are_told_apart() {
  const text = await getProductPageText(
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "ProductGroup",
      hasVariant: [
        {
          color: "Navy",
          size: "S",
          offers: { availability: "OutOfStock" },
        },
        {
          color: "Black",
          size: { "@type": "SizeSpecification", name: "S" },
          offers: { availability: "InStock" },
        },
      ],
    })
  );
  ok(
    text.includes("Availability: Navy S: out of stock; Black S: in stock"),
    "The same size in two colors reports both"
  );
});

add_task(async function test_prices_keep_their_own_currency() {
  const text = await getProductPageText(
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Product",
      offers: [
        { price: "165", priceCurrency: "CAD" },
        { price: "165.00", priceCurrency: "CAD" },
        {
          "@type": "AggregateOffer",
          priceCurrency: "JPY",
          offers: [{ price: 17000 }, { price: 19000 }],
        },
      ],
    })
  );
  ok(
    text.includes("Price: 165 CAD, 17000–19000 JPY\n"),
    "Each currency has its own price, and equal prices are not a range"
  );
});

add_task(async function test_availability_is_listed_per_offer() {
  const text = await getProductPageText(
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Product",
      offers: [
        { name: "XS", price: "19.90", availability: "OutOfStock" },
        { name: "S", price: "29.90", availability: "InStock" },
      ],
    })
  );
  ok(
    text.includes(
      "Price: 19.90–29.90\nAvailability: XS: out of stock; S: in stock\n"
    ),
    "A product with one offer per size reports each size"
  );
});

add_task(async function test_prices_outside_the_price_property() {
  const text = await getProductPageText(
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Product",
      offers: [
        {
          "@type": "Offer",
          priceSpecification: [{ price: "24.50", priceCurrency: "USD" }],
        },
        {
          "@type": "AggregateOffer",
          lowPrice: 10,
          highPrice: 30,
          priceCurrency: "EUR",
        },
      ],
    })
  );
  ok(
    text.includes("Price: 24.50 USD, 10–30 EUR\n"),
    "Prices in a specification and in a range are reported"
  );
});

add_task(async function test_long_product_data_is_cut_short() {
  const text = await getProductPageText(
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Product",
      offers: Array.from({ length: 30 }, (_, index) => ({
        price: `${index} ${"x".repeat(190)}`,
      })),
    })
  );
  Assert.less(text.length, 4200, "The product data has a limited length");
  ok(text.includes("8 BALL ZIP HOODIE"), "The page text is still read");
});

add_task(async function test_listing_does_not_crowd_out_the_page_text() {
  const text = await getProductPageText(
    JSON.stringify({
      "@context": "https://schema.org",
      "@graph": Array.from({ length: 100 }, (_, index) => ({
        "@type": "Product",
        name: `Hoodie ${index}`,
        offers: { price: "165" },
      })),
    })
  );
  ok(text.includes("Product: Hoodie 0\n"), "The first products are described");
  ok(!text.includes("Product: Hoodie 50\n"), "The rest of a listing is not");
});

add_task(async function test_page_without_product_data_is_unchanged() {
  const text = await getProductPageText(
    JSON.stringify({ "@context": "https://schema.org", "@type": "WebPage" })
  );
  is(
    text,
    "8 BALL ZIP HOODIE\n$165\nXS\nS",
    "A page without product data is extracted as before"
  );
});

add_task(async function test_viewport_reads_skip_the_summary() {
  const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  const { cleanup, getPageExtractor } = await html`
    <script type="application/ld+json">
      ${productGroup([["XS", "OutOfStock"]])}
    </script>
    <div>8 BALL ZIP HOODIE</div>
  `;
  const { text } = await getPageExtractor().getText({ justViewport: true });
  is(text, "8 BALL ZIP HOODIE", "Only what is in the viewport is returned");
  await cleanup();
});
