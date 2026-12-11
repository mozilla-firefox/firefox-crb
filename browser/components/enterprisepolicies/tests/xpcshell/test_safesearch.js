/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Whether a given engine actually honors the parameter/header it emits can only
// be verified manually against the live service, so we use a single
// representative engine per behavior rather than every engine's values.

const { NetUtil } = ChromeUtils.importESModule(
  "resource://gre/modules/NetUtil.sys.mjs"
);
const { XPCShellContentUtils } = ChromeUtils.importESModule(
  "resource://testing-common/XPCShellContentUtils.sys.mjs"
);
const { getSafeSearchAction } = ChromeUtils.importESModule(
  "moz-src:///browser/components/enterprisepolicies/helpers/SafeSearch.sys.mjs"
);

XPCShellContentUtils.ensureInitialized(this);

const server = XPCShellContentUtils.createHttpServer({
  hosts: ["www.google.com", "www.youtube.com"],
});

function action(spec, config, isDocument = true) {
  return getSafeSearchAction(Services.io.newURI(spec), config, isDocument);
}

add_task(async function test_method_redirect() {
  let result = action("https://www.google.com/search?q=x", {
    Google: "Strict",
  });
  equal(result.type, "redirect", "parameter engines redirect");
  let url = URL.fromURI(result.uri);
  equal(url.host, "www.google.com", "the redirect stays on the same domain");
  equal(
    url.searchParams.get("safe"),
    "active",
    "the safe-search params are added"
  );
  equal(url.searchParams.get("q"), "x", "the original query is preserved");
});

add_task(async function test_method_header() {
  equal(
    action(
      "https://www.youtube-nocookie.com/embed/x",
      { YouTube: "Strict" },
      false
    )?.type,
    "header",
    "embeds from youtube-nocookie.com get the header"
  );
  Assert.deepEqual(
    action("https://www.youtube.com/watch?v=x", { YouTube: "Strict" }, false),
    { type: "header", name: "YouTube-Restrict", value: "Strict" },
    "header engines set a request header"
  );

  // The level is threaded through, not hardcoded to Strict.
  equal(
    action("https://www.youtube.com/watch?v=x", { YouTube: "Moderate" }).value,
    "Moderate",
    "the Moderate level is honored"
  );
});

add_task(async function test_parameter_gating() {
  equal(
    action("https://www.google.com/search?q=x", { Google: "Strict" }, false),
    null,
    "non-document requests are left alone"
  );
  equal(
    action("https://www.google.com/search", { Google: "Strict" }),
    null,
    "a search with no query is left alone"
  );
  equal(
    action("https://www.google.com/search?q=x&safe=active&ssui=on", {
      Google: "Strict",
    }),
    null,
    "an already-safe URL is left alone, so we never loop"
  );
});

add_task(async function test_default_and_off() {
  equal(
    action("https://www.bing.com/search?q=x", { Default: "Strict" }).type,
    "redirect",
    "Default applies to engines with no explicit key"
  );
  equal(
    action("https://www.bing.com/search?q=x", {
      Default: "Strict",
      Bing: "Off",
    }),
    null,
    "an explicit Off overrides Default"
  );
});

add_task(async function test_unmatched_hosts() {
  let allOn = {
    Google: "Strict",
    Bing: "Strict",
    DuckDuckGo: "Strict",
    YouTube: "Strict",
  };
  equal(
    action("https://example.com/search?q=x", allOn),
    null,
    "unrelated hosts are untouched"
  );
  equal(
    action("https://mail.google.com/search?q=x", allOn),
    null,
    "non-search subdomains are not treated as search hosts"
  );
});

add_task(async function test_end_to_end() {
  // youtube.com is HSTS-preloaded, which would upgrade the load away from the
  // plain HTTP test server.
  Services.prefs.setBoolPref(
    "network.stricttransportsecurity.preloadlist",
    false
  );
  registerCleanupFunction(() =>
    Services.prefs.clearUserPref("network.stricttransportsecurity.preloadlist")
  );

  let received = {};
  server.registerPathHandler("/search", request => {
    received.search = request.queryString;
  });
  server.registerPathHandler("/watch", request => {
    received.restrict = request.hasHeader("YouTube-Restrict")
      ? request.getHeader("YouTube-Restrict")
      : null;
  });

  await setupPolicyEngineWithJson({
    policies: {
      SafeSearch: { Google: "Strict", YouTube: "Moderate" },
    },
  });

  let load = url =>
    new Promise(resolve => {
      let channel = NetUtil.newChannel({
        uri: url,
        loadUsingSystemPrincipal: true,
      });
      channel.loadFlags |= Ci.nsIChannel.LOAD_DOCUMENT_URI;
      NetUtil.asyncFetch(channel, () => resolve());
    });

  await load("http://www.google.com/search?q=x");
  let params = new URLSearchParams(received.search);
  equal(params.get("q"), "x", "the server receives the original query");
  equal(params.get("safe"), "active", "the server receives the safe params");

  await load("http://www.youtube.com/watch?v=x");
  equal(received.restrict, "Moderate", "the server receives the header");
});
