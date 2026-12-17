/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { UrlbarTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/UrlbarTestUtils.sys.mjs"
);
// Initialize the helper with the browser-chrome scope so it can focus either window.
UrlbarTestUtils.init(this);

const MISSING_HOST = "example";
const LOCAL_HOST = "example.org";
const PAGE_PATH =
  "/document-builder.sjs?html=" + encodeURIComponent("<title>Suggested site</title>");
// eslint-disable-next-line sdl/no-insecure-url
const FAILED_URL = `http://${MISSING_HOST}${PAGE_PATH}`;
const SUGGESTED_URL = `https://${LOCAL_HOST}${PAGE_PATH}`;

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      // Route the alternate-host suggestion to a Mochitest server alias.
      ["browser.fixup.alternate.prefix", ""],
      ["browser.fixup.alternate.suffix", ".org"],
      ["browser.netError.searchCTA.enabled", false],
      ["browser.urlbar.suggest.searches", false],
      ["network.trr.mode", 5],
      ["security.certerrors.felt-privacy-v1", true],
    ],
  });

  const dnsOverride = Cc["@mozilla.org/network/native-dns-override;1"].getService(
    Ci.nsINativeDNSResolverOverride
  );
  registerCleanupFunction(() => {
    dnsOverride.clearHostOverride(MISSING_HOST);
    dnsOverride.clearHostOverride(LOCAL_HOST);
    Services.dns.clearCache(true);
  });

  // Simulate the failed and successful DNS lookups without a real resolver.
  dnsOverride.addIPOverride(MISSING_HOST, "N/A");
  dnsOverride.addIPOverride(LOCAL_HOST, "127.0.0.1");
  Services.dns.clearCache(true);
});

async function checkDomainCorrection(win) {
  await BrowserTestUtils.withNewTab(
    { gBrowser: win.gBrowser, url: "about:blank" },
    async browser => {
      const errorPage = BrowserTestUtils.waitForErrorPage(browser);
      await UrlbarTestUtils.promiseAutocompleteResultPopup({
        window: win,
        value: FAILED_URL,
      });
      EventUtils.synthesizeKey("KEY_Enter", {}, win);
      await errorPage;
      await waitForSettledNetErrorCard(browser);

      const suggestedPage = BrowserTestUtils.browserLoaded(
        browser,
        false,
        SUGGESTED_URL
      );
      await SpecialPowers.spawn(
        browser,
        [MISSING_HOST, SUGGESTED_URL],
        async (missingHost, suggestedURL) => {
          const doc = content.document;
          const card = doc.querySelector("net-error-card").wrappedJSObject;
          Assert.equal(doc.title, "Problem loading page");
          Assert.ok(
            doc.documentURI.includes("e=dnsNotFound"),
            "The single-label host produces a DNS error"
          );

          const hostname = await ContentTaskUtils.waitForCondition(
            () => card.shadowRoot.querySelector("#error-intro strong"),
            "Wait for Fluent to insert the hostname into the error description"
          );
          Assert.equal(hostname.textContent.trim(), missingHost);
          const heading = card.shadowRoot.querySelector("#error-title");
          Assert.ok(
            ["Server Not Found", "This site can’t be reached"].includes(
              heading.textContent.trim()
            ),
            "The heading identifies the server-not-found error"
          );

          // Only follow the link once it points to the exact local fixture.
          const suggestion = await ContentTaskUtils.waitForCondition(() => {
            const link = card.dnsSuggestion?.querySelector("a");
            return link?.href === suggestedURL ? link : null;
          }, "The DNS suggestion points to the local page with the original path and query");
          suggestion.click();
        }
      );
      await suggestedPage;
      Assert.equal(browser.currentURI.spec, SUGGESTED_URL);
    }
  );
}

add_task(async function test_domain_correction_navigation() {
  await checkDomainCorrection(window);
});

add_task(async function test_domain_correction_navigation_private() {
  const win = await BrowserTestUtils.openNewBrowserWindow({ private: true });
  try {
    await checkDomainCorrection(win);
  } finally {
    await BrowserTestUtils.closeWindow(win);
  }
});
