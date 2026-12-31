/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const REDIRECT_URL =
  "https://example.com/browser/docshell/test/browser/redirect_to_unknown_protocol.sjs";

function getErrorDescription(documentURI) {
  const query = documentURI.substring(documentURI.indexOf("?"));
  return new URLSearchParams(query).get("d");
}

add_task(async function test_scheme_of_redirect_target_is_reported() {
  await BrowserTestUtils.withNewTab("about:blank", async browser => {
    const errorPageLoaded = BrowserTestUtils.waitForErrorPage(browser);
    BrowserTestUtils.startLoadingURIString(browser, REDIRECT_URL);
    await errorPageLoaded;

    const documentURI = await SpecialPowers.spawn(
      browser,
      [],
      () => content.document.documentURI
    );

    ok(
      documentURI.startsWith("about:neterror"),
      `Expected a neterror page, got ${documentURI}`
    );
    ok(
      documentURI.includes("e=unknownProtocolFound"),
      `Expected an unknownProtocolFound error, got ${documentURI}`
    );

    const description = getErrorDescription(documentURI);
    ok(
      description.includes("hackbotunknownprotocol"),
      `Description should name the redirect target scheme, got: ${description}`
    );
    ok(
      !description.includes("(https)"),
      `Description should not name the scheme of the redirecting server, got: ${description}`
    );
  });
});

add_task(async function test_error_page_text_names_the_protocol() {
  await SpecialPowers.pushPrefEnv({
    set: [["security.certerrors.felt-privacy-v1", true]],
  });

  for (const url of [REDIRECT_URL, "hackbotunknownprotocol://example.org/"]) {
    await BrowserTestUtils.withNewTab("about:blank", async browser => {
      const errorPageLoaded = BrowserTestUtils.waitForErrorPage(browser);
      BrowserTestUtils.startLoadingURIString(browser, url);
      await errorPageLoaded;

      await SpecialPowers.spawn(browser, [url], async loadedURL => {
        const card = await ContentTaskUtils.waitForCondition(
          () =>
            content.document.querySelector("net-error-card")?.wrappedJSObject,
          "Waiting for the error card"
        );
        await card.getUpdateComplete();
        await ContentTaskUtils.waitForCondition(
          () => card.errorIntro?.textContent.includes("hackbotunknownprotocol"),
          `The error page for ${loadedURL} names the protocol`
        );
        Assert.ok(
          !card.errorIntro.textContent.includes("example."),
          "The error page doesn't blame the server"
        );
      });
    });
  }

  await SpecialPowers.popPrefEnv();
});
