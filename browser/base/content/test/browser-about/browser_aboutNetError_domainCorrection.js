/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { UrlbarTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/UrlbarTestUtils.sys.mjs"
);
// Give the Urlbar helper the test harness focus API for both windows.
UrlbarTestUtils.init(this);

const MISSING_HOST = "example";
const ALTERNATE_SUFFIX = ".org";
const LOCAL_HOST = MISSING_HOST + ALTERNATE_SUFFIX;
const PAGE_PATH = `/document-builder.sjs?html=${encodeURIComponent(
  "<title>Suggested site</title>"
)}`;
// eslint-disable-next-line sdl/no-insecure-url
const FAILED_URL = `http://${MISSING_HOST}${PAGE_PATH}`;
const SUGGESTED_URL = `https://${LOCAL_HOST}${PAGE_PATH}`;

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      // Route the alternate-host suggestion to a Mochitest server alias.
      ["browser.fixup.alternate.prefix", ""],
      ["browser.fixup.alternate.suffix", ALTERNATE_SUFFIX],
      ["browser.netError.searchCTA.enabled", false],
      ["browser.urlbar.suggest.searches", false],
      ["network.trr.mode", Ci.nsIDNSService.MODE_TRROFF],
      ["security.certerrors.felt-privacy-v1", true],
    ],
  });

  const dnsOverride = Cc[
    "@mozilla.org/network/native-dns-override;1"
  ].getService(Ci.nsINativeDNSResolverOverride);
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
      await UrlbarTestUtils.promiseAutocompleteResultPopup({
        window: win,
        value: FAILED_URL,
      });
      const errorPage = BrowserTestUtils.waitForErrorPage(browser);
      EventUtils.synthesizeKey("KEY_Enter", {}, win);
      await errorPage;
      await waitForSettledNetErrorCard(browser);

      const suggestedPage = BrowserTestUtils.browserLoaded(browser, {
        wantLoad: SUGGESTED_URL,
      });
      await SpecialPowers.spawn(
        browser,
        [MISSING_HOST, SUGGESTED_URL],
        async (missingHost, suggestedURL) => {
          const doc = content.document;
          const { shadowRoot } =
            doc.querySelector("net-error-card").wrappedJSObject;
          Assert.equal(
            doc.title,
            "Problem loading page",
            "The error page title"
          );
          Assert.equal(
            new URL(doc.documentURI).searchParams.get("e"),
            "dnsNotFound",
            "The single-label host produces a DNS error"
          );

          const hostname = await ContentTaskUtils.waitForCondition(
            () =>
              shadowRoot
                .querySelector("#error-intro strong")
                ?.textContent.trim(),
            "Fluent inserts the hostname into the error description"
          );
          Assert.equal(hostname, missingHost, "The page names the failed host");
          const heading = shadowRoot
            .querySelector("#error-title")
            .textContent.trim();
          Assert.ok(
            ["Server Not Found", "This site can’t be reached"].includes(
              heading
            ),
            `The heading identifies the server-not-found error (got "${heading}")`
          );

          const suggestion = await ContentTaskUtils.waitForCondition(() => {
            const link = shadowRoot.querySelector("#dns-suggestion a[href]");
            return link?.textContent.trim() ? link : null;
          }, "The localized DNS suggestion appears");
          // Only follow the exact local fixture URL, including its path and query.
          if (suggestion.href !== suggestedURL) {
            throw new Error(
              `Expected DNS suggestion ${suggestedURL}, got ${suggestion.href}`
            );
          }
          suggestion.click();
        }
      );
      await suggestedPage;
      Assert.equal(
        browser.currentURI.spec,
        SUGGESTED_URL,
        "The suggestion navigates to the local fixture"
      );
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
