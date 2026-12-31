/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const SEARCH_TERM = "needle";

function buildPage(html, origin = "https://example.com") {
  return `${origin}/document-builder.sjs?html=${encodeURIComponent(html)}`;
}

function promiseMatches(findbar, expected) {
  const label = findbar.getElement("found-matches");
  return BrowserTestUtils.waitForMutationCondition(
    label,
    { attributes: true },
    () => {
      if (label.hidden) {
        return false;
      }
      const { args } = document.l10n.getAttributes(label);
      return Object.keys(expected).every(key => args?.[key] === expected[key]);
    },
    { msg: `Waiting for matches: ${JSON.stringify(expected)}` }
  );
}

async function assertSelection(browsingContext, expected, message) {
  await SpecialPowers.spawn(
    browsingContext,
    [expected, message],
    async (text, msg) => {
      await ContentTaskUtils.waitForCondition(
        () => content.getSelection().toString() === text,
        msg
      );
      Assert.equal(content.getSelection().toString(), text, msg);
    }
  );
}

add_task(async function test_findbar_persists_after_back_and_forward() {
  const firstPage = buildPage(`<p>${SEARCH_TERM}</p>`);
  const secondPage = buildPage(
    `<p>${SEARCH_TERM}</p><p>${SEARCH_TERM}</p>`,
    "https://example.org"
  );

  await BrowserTestUtils.withNewTab(firstPage, async browser => {
    const loaded = BrowserTestUtils.browserLoaded(browser, false, secondPage);
    BrowserTestUtils.startLoadingURIString(browser, secondPage);
    await loaded;

    await promiseFindFinished(gBrowser, SEARCH_TERM);
    await promiseMatches(gFindBar, { current: 1, total: 2 });

    for (const { command, url, total } of [
      { command: "Browser:Back", url: firstPage, total: 1 },
      { command: "Browser:Forward", url: secondPage, total: 2 },
    ]) {
      info(`Run ${command}.`);
      const shown = BrowserTestUtils.waitForContentEvent(
        browser,
        "pageshow",
        true
      );
      document.getElementById(command).doCommand();
      await shown;

      Assert.equal(browser.currentURI.spec, url, "The page was navigated.");
      ok(!gFindBar.hidden, "The find toolbar is still open.");
      Assert.equal(
        gFindBar._findField.value,
        SEARCH_TERM,
        "The find toolbar still has the search term."
      );

      gFindBar.getElement("find-next").click();
      await promiseMatches(gFindBar, { total });
    }
  });
});

add_task(async function test_search_again_after_following_link() {
  const nextPage = buildPage(`<p>${SEARCH_TERM}</p>`.repeat(3));
  const firstPage = buildPage(
    `<p>${SEARCH_TERM}</p><a href="${nextPage}">Next page</a>`
  );

  await BrowserTestUtils.withNewTab(firstPage, async browser => {
    await promiseFindFinished(gBrowser, SEARCH_TERM);
    await promiseMatches(gFindBar, { current: 1, total: 1 });

    info("Follow a link.");
    const loaded = BrowserTestUtils.browserLoaded(browser, false, nextPage);
    await BrowserTestUtils.synthesizeMouseAtCenter("a", {}, browser);
    await loaded;

    ok(!gFindBar.hidden, "The find toolbar is still open.");
    await assertSelection(browser, "", "Nothing is selected on the new page.");

    info("Press Enter in the find toolbar.");
    gFindBar._findField.focus();
    EventUtils.synthesizeKey("KEY_Enter");
    await promiseMatches(gFindBar, { current: 1, total: 3 });
    await assertSelection(
      browser,
      SEARCH_TERM,
      "The search term is selected on the new page."
    );
  });
});

add_task(async function test_find_next_and_previous_across_iframe() {
  for (const frameOrigin of ["https://example.com", "https://example.org"]) {
    info(`Test with an iframe from ${frameOrigin}.`);
    const frame = buildPage(`<p>${SEARCH_TERM}</p>`, frameOrigin);
    const page = buildPage(
      `<p>${SEARCH_TERM}</p><p>${SEARCH_TERM}</p><iframe src="${frame}"></iframe>`
    );

    await BrowserTestUtils.withNewTab(page, async browser => {
      const pageContext = browser.browsingContext;
      const [frameContext] = pageContext.children;

      await promiseFindFinished(gBrowser, SEARCH_TERM);
      await promiseMatches(gFindBar, { current: 1, total: 3 });
      await assertSelection(pageContext, SEARCH_TERM, "First match: page.");

      for (const { button, current, inFrame } of [
        { button: "find-next", current: 2, inFrame: false },
        { button: "find-next", current: 3, inFrame: true },
        { button: "find-previous", current: 2, inFrame: false },
      ]) {
        info(`Click ${button} to go to match ${current}.`);
        gFindBar.getElement(button).click();
        await promiseMatches(gFindBar, { current, total: 3 });
        await assertSelection(
          pageContext,
          inFrame ? "" : SEARCH_TERM,
          `Match ${current} is ${inFrame ? "not " : ""}in the page.`
        );
        await assertSelection(
          frameContext,
          inFrame ? SEARCH_TERM : "",
          `Match ${current} is ${inFrame ? "" : "not "}in the iframe.`
        );
      }
    });
  }
});
