/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { MozAIStorage } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/mozai/MozAIStorage.sys.mjs"
);

const GENTAB_TYPE = "application/vnd.mozilla.gentab+json";
const HOST = "cookie-recipes";
const DOCUMENT = JSON.stringify({ title: "Cookie recipes", components: {} });

function newChannel(spec) {
  return NetUtil.newChannel({ uri: spec, loadUsingSystemPrincipal: true });
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({ set: [["network.mozai.enabled", true]] });

  await MozAIStorage.put(HOST, "/report.gentab", DOCUMENT, GENTAB_TYPE);

  registerCleanupFunction(async () => {
    await new Promise(resolve =>
      Services.clearData.deleteDataFromPrincipal(
        Services.scriptSecurityManager.createContentPrincipal(
          Services.io.newURI(`moz-ai://${HOST}`),
          {}
        ),
        false,
        Ci.nsIClearDataService.CLEAR_DOM_QUOTA,
        resolve
      )
    );
  });
});

add_task(async function test_gentab_document_is_rendered_as_shell() {
  const url = `moz-ai://${HOST}/report.gentab`;
  await BrowserTestUtils.withNewTab(url, async browser => {
    const page = await SpecialPowers.spawn(browser, [], async () => {
      const response = await content.fetch(content.location.href);
      return {
        href: content.location.href,
        contentType: content.document.contentType,
        engine: content.document.querySelector("script[type=module]")?.src,
        fetchedType: response.headers.get("content-type"),
        fetchedText: await response.text(),
      };
    });

    Assert.equal(page.href, url, "The document keeps its URL");
    Assert.equal(page.contentType, "text/html");
    Assert.equal(
      page.engine,
      "chrome://browser/content/aiwindow/components/gentab.mjs"
    );
    Assert.equal(page.fetchedType, GENTAB_TYPE, "A fetch is not converted");
    Assert.equal(page.fetchedText, DOCUMENT);
  });
});

add_task(function test_only_mozai_channels_are_converted() {
  const converter = Cc[
    `@mozilla.org/streamconv;1?from=${GENTAB_TYPE}&to=*/*`
  ].createInstance(Ci.nsIStreamConverter);

  Assert.equal(
    converter.getConvertedType(
      GENTAB_TYPE,
      newChannel(`moz-ai://${HOST}/report.gentab`)
    ),
    "text/html"
  );
  Assert.throws(
    () =>
      converter.getConvertedType(
        GENTAB_TYPE,
        newChannel("https://example.com/report.gentab")
      ),
    /NS_ERROR_NOT_AVAILABLE/,
    "A GenTab document served by a website is not rendered"
  );
});
