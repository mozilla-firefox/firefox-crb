/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Bug 2068800: a connection reset or interruption on an https URI used to be
// relabelled as an SSL error, on the assumption that it meant TLS version
// intolerance. Check that these errors reach their own error pages instead.

// Not in Components.results.
const NS_ERROR_NET_UNCLEAN_SHUTDOWN = 0x804b0065;

async function errorPageFor(browser, error, uri) {
  const loaded = BrowserTestUtils.browserLoaded(browser, false, uri, true);
  await SpecialPowers.spawn(browser, [error, uri], (code, spec) => {
    docShell.displayLoadError(code, Services.io.newURI(spec), null, null);
  });
  const internalURL = await loaded;
  return new URLSearchParams(internalURL.split("?")[1]).get("e");
}

add_task(async function test_net_errors_are_not_ssl_errors() {
  await BrowserTestUtils.withNewTab("about:blank", async browser => {
    for (const [errorName, error, expected] of [
      ["NS_ERROR_NET_RESET", Cr.NS_ERROR_NET_RESET, "netReset"],
      [
        "NS_ERROR_NET_UNCLEAN_SHUTDOWN",
        NS_ERROR_NET_UNCLEAN_SHUTDOWN,
        "netReset",
      ],
      ["NS_ERROR_NET_INTERRUPT", Cr.NS_ERROR_NET_INTERRUPT, "netInterrupt"],
    ]) {
      for (const scheme of ["https", "http"]) {
        const shown = await errorPageFor(
          browser,
          error,
          `${scheme}://example.com/`
        );
        Assert.equal(
          shown,
          expected,
          `${errorName} on ${scheme} shows the ${expected} page`
        );
      }
    }
  });
});
