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
    removeBoilerplate: true,
    _forceRemoveBoilerplate: true,
  };

  is(
    normalizeWhitespace((await getPageExtractor().getText()).text),
    text,
    "Normal page content supports getText"
  );

  is(
    normalizeWhitespace(
      (await getPageExtractor(forceBoilerplateRemoval).getText()).text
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

/** @type {GetTextOptions} */
const READER_OPTIONS = {
  removeBoilerplate: true,
  _forceRemoveBoilerplate: true,
};

const NOTICE = `<div>${"<p>We use cookies, and similar technologies, to run this site, to measure how it is used, and to show ads that fit your interests.</p>".repeat(5)}</div>`;

const PARAGRAPH =
  "Mochi is made by pounding steamed rice, often in a large mortar, until it " +
  "turns into a smooth, elastic mass, which is then shaped by hand, filled, " +
  "or grilled.";

/**
 * Reader mode keeps the longest prose, which can be a notice next to a main
 * element that is mostly short text.
 */
add_task(async function test_dom_extractor_reader_mode_without_main() {
  const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  const products = Array.from({ length: 40 }, (_, i) => `Runner ${i} $90.00`);
  const { cleanup, getPageExtractor } = await html`
    <nav><a href="/sale">Sale</a></nav>
    <svg role="main"></svg>
    <main style="display: none">${"Loading ".repeat(100)}</main>
    <main>
      <h1>Sneakers</h1>
      <ul>
        ${products.map(product => `<li>${product}</li>`).join("")}
      </ul>
    </main>
    ${NOTICE}
  `;

  is(
    normalizeWhitespace(
      (await getPageExtractor().getText(READER_OPTIONS)).text
    ),
    `Sneakers ${products.join(" ")}`,
    "The visible main element is read when reader mode leaves it out"
  );

  await cleanup();
});

add_task(async function test_dom_extractor_reader_mode_within_main() {
  const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  const { cleanup, getPageExtractor } = await html`
    <main>
      <article>
        <h1>Mochi</h1>
        ${`<p>${PARAGRAPH}</p>`.repeat(5)}
      </article>
      <div class="sidebar"><a href="/daifuku">Try daifuku next</a></div>
    </main>
  `;

  const { text } = await getPageExtractor().getText(READER_OPTIONS);
  ok(text.includes(PARAGRAPH), "The article is kept");
  ok(
    !text.includes("Try daifuku next"),
    "Reader mode's result is used when it keeps the main content"
  );

  await cleanup();
});

add_task(async function test_dom_extractor_reader_mode_second_main() {
  const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  const { cleanup, getPageExtractor } = await html`
    <div role="main">
      <ul>
        ${`<li><a href="/daifuku">Try daifuku next</a></li>`.repeat(50)}
      </ul>
    </div>
    <main>${`<p>${PARAGRAPH}</p>`.repeat(5)}</main>
  `;

  const { text } = await getPageExtractor().getText(READER_OPTIONS);
  ok(text.includes(PARAGRAPH), "An article in a second main element is kept");

  await cleanup();
});

add_task(async function test_dom_extractor_reader_mode_short_main() {
  const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  const { cleanup, getPageExtractor } = await html`
    <main><h1>Welcome to the mochi blog</h1></main>
    <div>${`<p>${PARAGRAPH}</p>`.repeat(5)}</div>
  `;

  const { text } = await getPageExtractor().getText(READER_OPTIONS);
  ok(
    text.includes(PARAGRAPH),
    "An article outside a main element that is only a title is kept"
  );

  await cleanup();
});

add_task(async function test_dom_extractor_reader_mode_collapsed_article() {
  const { html } = await MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  const { cleanup, getPageExtractor } = await html`
    <style>
      .collapsed {
        display: none;
      }
    </style>
    <main>
      <div class="collapsed">${`<p>${PARAGRAPH}</p>`.repeat(5)}</div>
      <ul>
        ${`<li><a href="/daifuku">Try daifuku next</a></li>`.repeat(50)}
      </ul>
    </main>
  `;

  const { text } = await getPageExtractor().getText(READER_OPTIONS);
  ok(text.includes(PARAGRAPH), "An article the page has collapsed is kept");

  await cleanup();
});
