/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/**
 * There is some inconsistency in newline handling between the modes. Make all newlines
 * collapse to just spaces.
 *
 * @param {string} text
 */
function normalizeWhitespace(text) {
  return text.replaceAll("\n\n", "\n").replaceAll("\n", " ");
}

add_task(async function test_dom_extractor_reader_mode() {
  const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  const title = "Etymology of Mochitests";
  const article =
    `It's interesting that inside of Mozilla most people call mochitests "moh` +
    `kee tests". I believe this is because it is adjacent to the term` +
    `"mocha tests", which is pronounced with the hard k sound. However, the` +
    `testing infrastructure is named after the delicious Japanese treat known` +
    `as mochi. Mochi, pronounced like "moh chee" is a food that is made from` +
    `pounding steamed rice into a soft elastic mass.`;

  const { cleanup, getPageExtractor } = await html`
    <article>
      <h1>${title}</h1>
      <p>${article}</p>
    </article>
  `;

  const text = `${title} ${article}`;

  /** @type {GetTextOptions} */
  const forceBoilerplateRemoval = {
    _forceRemoveBoilerplate: true,
  };

  is(
    normalizeWhitespace((await getPageExtractor().getText()).text),
    text,
    "Normal page content supports getText"
  );

  is(
    normalizeWhitespace(
      (await getPageExtractor().getText(forceBoilerplateRemoval)).text
    ),
    text,
    "Normal page content supports boilerplate removal through reader mode"
  );

  await toggleReaderMode();

  {
    const result = normalizeWhitespace(
      (await getPageExtractor().getText(forceBoilerplateRemoval)).text
    );
    ok(result.includes(text), "about:reader is supported with getText");
  }

  await cleanup();
});

const REVIEW =
  "Cushioning and a lightweight build stand out on these shoes, giving a " +
  "soft, walking-on-clouds feel for long days on your feet, at work, and on " +
  "trips. Fit runs true to size for most buyers, though some find they run " +
  "a half size small. The retro styling pairs easily with athletic wear.";

const PRODUCT_JSON_LD = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "Product",
  name: "Zoom Vomero 5",
  offers: { "@type": "Offer", price: "106.97", priceCurrency: "USD" },
});

add_task(async function test_reader_mode_skipped_for_a_product_page() {
  const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  // Some shops declare every page to be an article.
  for (const declaration of [
    "",
    `<meta property="og:type" content="article" />`,
  ]) {
    const { cleanup, getPageExtractor } = await html`
      ${declaration}
      <script type="application/ld+json">
        ${PRODUCT_JSON_LD}
      </script>
      <div>
        <h1>Zoom Vomero 5 Women's Shoes</h1>
        <div>$106.97</div>
        <div>Add to Bag</div>
      </div>
      <div>
        <p>${REVIEW}</p>
        <p>${REVIEW}</p>
        <p>${REVIEW}</p>
      </div>
    `;

    const { text } = await getPageExtractor().getText();
    ok(text.includes("$106.97"), "The price survives boilerplate removal");
    ok(text.includes("Zoom Vomero 5 Women's Shoes"), "The title survives");
    ok(text.includes("Add to Bag"), "The buy button survives");
    ok(text.includes("walking-on-clouds"), "The reviews are still extracted");

    await cleanup();
  }
});

add_task(async function test_reader_mode_applied_to_a_declared_article() {
  const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  const { cleanup, getPageExtractor } = await html`
    <script type="application/ld+json">
      ${JSON.stringify({
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "NewsArticle",
            mentions: { "@type": "Product", name: "Mochi" },
          },
          // A roundup declares its list of picks next to the article.
          { "@type": "ItemList" },
        ],
      })}
    </script>
    <nav><a href="/home">Site navigation</a></nav>
    <article>
      <h1>Etymology of Mochitests</h1>
      <p>${REVIEW}</p>
      <p>${REVIEW}</p>
      <p>${REVIEW}</p>
    </article>
    <div>Share this story</div>
    <footer>Subscribe to our newsletter</footer>
  `;

  const { text } = await getPageExtractor().getText();
  ok(text.includes("walking-on-clouds"), "The article body is extracted");
  ok(!text.includes("Site navigation"), "Navigation is removed");
  ok(!text.includes("Subscribe to our newsletter"), "The footer is removed");
  ok(!text.includes("Share this story"), "Text outside the article is removed");

  await cleanup();
});

add_task(async function test_reader_mode_applied_for_og_type_article() {
  const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  const { cleanup, getPageExtractor } = await html`
    <meta property="og:type" content="article" />
    <nav><a href="/home">Site navigation</a></nav>
    <article>
      <h1>Etymology of Mochitests</h1>
      <p>${REVIEW}</p>
      <p>${REVIEW}</p>
      <p>${REVIEW}</p>
    </article>
    <div>Share this story</div>
  `;

  const { text } = await getPageExtractor().getText();
  ok(text.includes("walking-on-clouds"), "The article body is extracted");
  ok(!text.includes("Site navigation"), "Navigation is removed");
  ok(!text.includes("Share this story"), "Text outside the article is removed");

  const kept = await getPageExtractor().getText({ keepBoilerplate: true });
  ok(
    kept.text.includes("Share this story"),
    "Keeping the boilerplate reads the whole article page"
  );

  await cleanup();
});

add_task(async function test_landmarks_holding_the_product_are_kept() {
  const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  const { cleanup, getPageExtractor } = await html`
    <nav>Shop all shoes</nav>
    <header>
      <h1>Zoom Vomero 5</h1>
      <p>$106.97</p>
    </header>
    <div role="main">
      <p>Product photos</p>
      <aside>Add to Bag</aside>
      <div role="complementary">Free shipping</div>
    </div>
  `;

  is(
    (await getPageExtractor().getText()).text,
    [
      "Zoom Vomero 5",
      "$106.97",
      "Product photos",
      "Add to Bag",
      "Free shipping",
    ].join("\n"),
    "A banner with the page's title and a sidebar in the content are read"
  );

  await cleanup();
});

add_task(
  async function test_header_in_a_web_component_in_the_content_is_kept() {
    const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
    const { cleanup, getPageExtractor } = await html`
      <nav>Shop all hoodies</nav>
      <main>
        <p>New this week</p>
        <div>
          <template shadowrootmode="open">
            <header>
              <h2>8 Ball Zip Hoodie</h2>
              <p>$165</p>
            </header>
          </template>
        </div>
      </main>
    `;

    is(
      (await getPageExtractor().getText()).text,
      ["New this week", "8 Ball Zip Hoodie", "$165"].join("\n"),
      "A header in a shadow root belongs to the content around its host"
    );

    await cleanup();
  }
);

add_task(async function test_page_with_only_landmarks_is_not_read_as_empty() {
  const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  const { cleanup, getPageExtractor } = await html`
    <header><p>We are closed for the holidays</p></header>
  `;

  is(
    (await getPageExtractor().getText()).text,
    "We are closed for the holidays",
    "Landmarks are read when the page has no other text"
  );

  await cleanup();
});

add_task(
  async function test_boilerplate_removal_without_reader_mode_skips_landmarks() {
    const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
    const { cleanup, getPageExtractor } = await html`
      <header>
        <span>Site logo</span>
        <nav><a href="/shop">Shop</a> <a href="/help">Help</a></nav>
      </header>
      <div role="navigation">Breadcrumb trail</div>
      <main>
        <section>
          <header><h1>Thread title</h1></header>
          <p>The first post in the thread.</p>
          <footer>Posted yesterday</footer>
        </section>
      </main>
      <aside>Related threads</aside>
      <footer>Copyright and legal links</footer>
    `;

    is(
      (await getPageExtractor().getText()).text,
      [
        "Thread title",
        "The first post in the thread.",
        "Posted yesterday",
      ].join("\n"),
      "Boilerplate removal keeps the main content and skips the page landmarks"
    );
    ok(
      (
        await getPageExtractor().getText({ keepBoilerplate: true })
      ).text.includes("Breadcrumb trail"),
      "Without boilerplate removal the landmarks are still read"
    );

    await cleanup();
  }
);

add_task(async function test_viewport_and_canvas_reads_of_an_article() {
  const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  const { cleanup, getPageExtractor } = await html`
    <meta property="og:type" content="article" />
    <nav>Site navigation</nav>
    <article>
      <h1>Etymology of Mochitests</h1>
      <canvas width="100" height="100"></canvas>
      <p>${REVIEW}</p>
      <p>${REVIEW}</p>
      <p>${REVIEW}</p>
    </article>
    <p style="margin-top: 5000px">Below the fold</p>
  `;
  const actor = getPageExtractor();

  const viewport = await actor.getText({ justViewport: true });
  ok(
    viewport.text.includes("Site navigation"),
    "A viewport read has the navigation the user can see"
  );
  ok(
    !viewport.text.includes("Below the fold"),
    "A viewport read has nothing the user has to scroll to"
  );

  const { text, canvasSnapshots } = await actor.getText({
    includeCanvasSnapshots: true,
  });
  is(canvasSnapshots.length, 1, "The article's canvas is captured");
  ok(!text.includes("Site navigation"), "Navigation is still removed");

  await cleanup();
});
