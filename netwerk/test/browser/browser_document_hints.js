/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { test_preload_hint_and_request } = ChromeUtils.importESModule(
  "resource://testing-common/early_hint_preload_test_helper.sys.mjs"
);

const OTHER_HOST = "https://example.org/browser/netwerk/test/browser/";

function input(test_name, resource_type, options = {}) {
  return {
    test_name,
    resource_type,
    csp: "",
    csp_in_early_hint: "",
    host: "",
    hinted: false,
    // An element that doesn't use its preload then makes a second request, and
    // real scripts and stylesheets are used rather than failing.
    nocache: true,
    typed: true,
    ...options,
  };
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["network.early-hints.enabled", true],
      ["network.early-hints.from-document.enabled", true],
      ["network.early-hints.from-document.mark_requests", true],
    ],
  });
});

add_task(async function test_document_hints() {
  let tests = [
    [input("style", "style"), { hinted: 1, normal: 0 }],
    [input("script", "script"), { hinted: 1, normal: 0 }],
    [input("image in body", "image"), { hinted: 0, normal: 1 }],
    [
      input("style with 103 for the same url", "style", { hinted: true }),
      { hinted: 1, normal: 0 },
    ],
    [
      input("style-src 'none'", "style", { csp: "style-src 'none';" }),
      { hinted: 0, normal: 0 },
    ],
    [
      input("script-src 'none'", "script", { csp: "script-src 'none';" }),
      { hinted: 0, normal: 0 },
    ],
    [
      input("style-src 'self', other host", "style", {
        csp: "style-src 'self';",
        host: OTHER_HOST,
      }),
      { hinted: 0, normal: 0 },
    ],
    [
      input("other host", "style", { host: OTHER_HOST }),
      { hinted: 1, normal: 0 },
    ],
  ];
  for (let [testInput, expected] of tests) {
    await test_preload_hint_and_request(testInput, expected);
  }
});

add_task(async function test_document_hints_disabled() {
  await SpecialPowers.pushPrefEnv({
    set: [["network.early-hints.from-document.enabled", false]],
  });
  await test_preload_hint_and_request(input("pref off", "style"), {
    hinted: 0,
    normal: 1,
  });
  await SpecialPowers.popPrefEnv();
});

// Without the test marker, the preload is still the only request for the
// resource, and it isn't marked as an Early Hint.
add_task(async function test_document_hints_unmarked() {
  await SpecialPowers.pushPrefEnv({
    set: [["network.early-hints.from-document.mark_requests", false]],
  });
  await test_preload_hint_and_request(input("unmarked", "style"), {
    hinted: 0,
    normal: 1,
  });
  await SpecialPowers.popPrefEnv();
});

const REFERRER_SJS =
  "https://example.com/browser/netwerk/test/browser/early_hint_referrer_policy_html.sjs";

async function test_referrer_policy(
  asset,
  docPolicy,
  attrPolicy,
  expected,
  metaPolicy = ""
) {
  let headers = new Headers();
  headers.append("X-Early-Hint-Count-Start", "");
  await fetch(
    "https://example.com/browser/netwerk/test/browser/early_hint_pixel_count.sjs",
    { headers }
  );
  await fetch(`${REFERRER_SJS}?action=reset_referrer_results`);

  // no-cache, so a preload the element doesn't use shows up as a second
  // request.
  let params = new URLSearchParams({
    as: asset,
    hinted: "0",
    nocache: "1",
    typed: "1",
  });
  if (docPolicy) {
    params.set("doc_referrer_policy", docPolicy);
  }
  if (attrPolicy) {
    params.set("attr_referrer_policy", attrPolicy);
  }
  if (metaPolicy) {
    params.set("meta_referrer_policy", metaPolicy);
  }
  let url = `${REFERRER_SJS}?${params}`;

  await BrowserTestUtils.withNewTab({ gBrowser, url }, async () => {});

  let name = `${asset}: document ${docPolicy || "none"}, meta ${
    metaPolicy || "none"
  }, element ${attrPolicy || "none"}`;
  let count = await fetch(
    "https://example.com/browser/netwerk/test/browser/early_hint_pixel_count.sjs"
  ).then(response => response.json());
  Assert.deepEqual(count, { hinted: 1, normal: 0 }, `${name}: requests`);

  let referrer = await fetch(
    `${REFERRER_SJS}?action=get_request_referrer_results`
  ).then(response => response.text());
  Assert.equal(
    referrer,
    expected === "url" ? url : expected,
    `${name}: referrer`
  );
  Services.cache2.clear();
}

add_task(async function test_document_hints_referrer_policy() {
  const ORIGIN = "https://example.com/";
  for (let asset of ["style", "script"]) {
    await test_referrer_policy(asset, "", "", "url");
    await test_referrer_policy(asset, "origin", "", ORIGIN);
    await test_referrer_policy(asset, "no-referrer", "", "");
    await test_referrer_policy(asset, "", "no-referrer", "");
    await test_referrer_policy(asset, "no-referrer", "origin", ORIGIN);
    await test_referrer_policy(asset, "origin", "no-referrer", "");
    await test_referrer_policy(asset, "", "", "", "no-referrer");
    await test_referrer_policy(asset, "", "", ORIGIN, "origin");
    await test_referrer_policy(asset, "", "", "", "never");
    await test_referrer_policy(asset, "", "origin", ORIGIN, "no-referrer");
    await test_referrer_policy(asset, "origin", "", "", "no-referrer");
  }
});

const DOC_SJS = "/browser/netwerk/test/browser/document_hints_html.sjs";
const COUNT_SJS =
  "https://example.com/browser/netwerk/test/browser/early_hint_pixel_count.sjs";

async function loadAndCount(url) {
  let headers = new Headers();
  headers.append("X-Early-Hint-Count-Start", "");
  await fetch(COUNT_SJS, { headers });
  await BrowserTestUtils.withNewTab({ gBrowser, url }, async () => {});
  return fetch(COUNT_SJS).then(response => response.json());
}

function caseUrl(name, uuid, origin = "https://example.com") {
  return `${origin}${DOC_SJS}?case=${name}&uuid=${uuid}`;
}

add_task(async function test_document_hints_scanner_cases() {
  let cases = [
    ["style", { hinted: 1, normal: 0 }],
    ["uppercase", { hinted: 1, normal: 0 }],
    ["amp", { hinted: 1, normal: 0 }],
    ["preload", { hinted: 1, normal: 0 }],
    ["crossorigin", { hinted: 1, normal: 0 }],
    ["async", { hinted: 0, normal: 1 }],
    ["defer", { hinted: 0, normal: 1 }],
    ["module", { hinted: 0, normal: 1 }],
    ["print", { hinted: 0, normal: 1 }],
    ["base", { hinted: 0, normal: 1 }],
    ["csp_meta", { hinted: 0, normal: 1 }],
    ["body", { hinted: 0, normal: 1 }],
    ["iframe", { hinted: 0, normal: 1 }],
    // Fetched, though not applied, by the document; a preload would go unused.
    ["css_type", { hinted: 0, normal: 1 }],
    // The scan stays out of quirks mode, element charsets, sandboxed
    // documents and encodings that aren't ASCII-compatible.
    ["quirks", { hinted: 0, normal: 1 }],
    ["charset", { hinted: 0, normal: 1 }],
    ["sandbox", { hinted: 0, normal: 1 }],
    ["iso2022jp", { hinted: 0, normal: 1 }],
    // Without a charset in the response, only a document that says it is UTF-8.
    ["meta_utf8", { hinted: 1, normal: 0 }],
    ["meta_1252", { hinted: 0, normal: 1 }],
    // The document loads it more than once while it works out its encoding.
    ["no_charset", { hinted: 0 }],
    // Preloads aren't checked against a Cross-Origin-Embedder-Policy.
    ["coep", { hinted: 0, normal: 1 }],
    // Nor against an Integrity-Policy (the script has no integrity, so the
    // document blocks it).
    ["integrity_policy", { hinted: 0, normal: 0 }],
    ["comment", { hinted: 0, normal: 0 }],
    ["inline_script", { hinted: 0, normal: 0 }],
    ["noscript", { hinted: 0, normal: 0 }],
    ["template", { hinted: 0, normal: 0 }],
    ["xmp", { hinted: 0, normal: 0 }],
    ["many", { hinted: 16, normal: 4 }],
  ];
  for (let [name, expected] of cases) {
    let uuid = Services.uuid.generateUUID().toString();
    let count = await loadAndCount(caseUrl(name, uuid));
    if (!("normal" in expected)) {
      delete count.normal;
    }
    Assert.deepEqual(count, expected, `${name}: requests`);
  }
});

add_task(async function test_document_hints_are_used() {
  let headers = new Headers();
  headers.append("X-Early-Hint-Count-Start", "");
  await fetch(COUNT_SJS, { headers });
  let uuid = Services.uuid.generateUUID().toString();
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: caseUrl("applied", uuid) },
    async browser => {
      let [ran, hinted] = await SpecialPowers.spawn(browser, [], () => [
        content.wrappedJSObject.hintedScriptRan,
        content
          .getComputedStyle(content.document.documentElement)
          .getPropertyValue("--hinted")
          .trim(),
      ]);
      Assert.equal(ran, 1, "The hinted script ran once");
      Assert.equal(hinted, "1", "The hinted stylesheet applies");
    }
  );
  Assert.deepEqual(
    await fetch(COUNT_SJS).then(response => response.json()),
    { hinted: 2, normal: 0 },
    "Both were preloaded and used"
  );
});

add_task(async function test_document_hints_redirects() {
  let uuid = Services.uuid.generateUUID().toString();
  Assert.deepEqual(
    await loadAndCount(caseUrl("redirect_same", uuid)),
    { hinted: 2, normal: 0 },
    "A same-origin redirect is preloaded"
  );
  // With style-src 'self', the cross-origin target of the redirect is never
  // fetched, by the preload or the document.  The redirect isn't cached, so the
  // document's own load of it is the only normal request.
  uuid = Services.uuid.generateUUID().toString();
  let count = await loadAndCount(caseUrl("redirect_cross", uuid));
  Assert.equal(count.hinted, 1, "Only the redirect itself was preloaded");
  Assert.lessOrEqual(count.normal, 1, "The target wasn't loaded");
  Services.cache2.clear();
});

add_task(async function test_document_hints_insecure_document() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["dom.security.https_first", false],
      ["dom.security.https_first_schemeless", false],
    ],
  });
  let uuid = Services.uuid.generateUUID().toString();
  Assert.deepEqual(
    // eslint-disable-next-line sdl/no-insecure-url
    await loadAndCount(caseUrl("style", uuid, "http://example.com")),
    { hinted: 0, normal: 1 },
    "No preloads for an insecure document's subresources"
  );
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_document_hints_skip_cached() {
  // The stylesheet is no-cache, so a preload of the cached one would reach
  // the server.
  let uuid = Services.uuid.generateUUID().toString();
  Assert.deepEqual(
    await loadAndCount(caseUrl("style", uuid)),
    { hinted: 1, normal: 0 },
    "First load preloads the stylesheet"
  );
  Assert.deepEqual(
    await loadAndCount(caseUrl("style", uuid)),
    { hinted: 0, normal: 1 },
    "Second load revalidates the cached stylesheet without preloading it"
  );
  Services.cache2.clear();
});

add_task(async function test_document_hints_javascript_disabled() {
  await SpecialPowers.pushPrefEnv({ set: [["javascript.enabled", false]] });
  let uuid = Services.uuid.generateUUID().toString();
  Assert.deepEqual(
    await loadAndCount(caseUrl("script", uuid)),
    { hinted: 0, normal: 0 },
    "No script preloads for a document that can't run scripts"
  );
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_document_hints_initiator_type() {
  let headers = new Headers();
  headers.append("X-Early-Hint-Count-Start", "");
  await fetch(COUNT_SJS, { headers });
  let uuid = Services.uuid.generateUUID().toString();
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: caseUrl("initiators", uuid) },
    async browser => {
      let types = await SpecialPowers.spawn(browser, [], async () => {
        let entries = () =>
          content.performance
            .getEntriesByType("resource")
            .filter(e => e.name.includes("early_hint_pixel"));
        await ContentTaskUtils.waitForCondition(() => entries().length == 3);
        return entries()
          .map(e => [new URL(e.name).searchParams.get("as"), e.initiatorType])
          .sort();
      });
      Assert.deepEqual(
        types,
        [
          ["image", "link"],
          ["script", "script"],
          ["style", "link"],
        ],
        "Document hints report the initiator type of their element"
      );
    }
  );
  Assert.deepEqual(
    await fetch(COUNT_SJS).then(response => response.json()),
    { hinted: 3, normal: 0 },
    "All three were preloaded"
  );
});

add_task(async function test_document_hints_compressed_document() {
  Services.cache2.clear();
  Assert.deepEqual(
    await loadAndCount(
      "https://example.com/browser/netwerk/test/browser/document_hints_gzip.html.gz"
    ),
    { hinted: 1, normal: 0 },
    "A gzip-encoded document is decoded and scanned"
  );
  Services.cache2.clear();
});

// The usage telemetry of <link rel=preload> is the same with and without
// preloads from the document head.
add_task(async function test_document_hints_link_preload_telemetry() {
  const labels = [
    "TYPE_STYLE_USED",
    "TYPE_STYLE_UNUSED",
    "TYPE_SCRIPT_USED",
    "TYPE_SCRIPT_UNUSED",
  ];
  let counts = async enabled => {
    await SpecialPowers.pushPrefEnv({
      set: [["network.early-hints.from-document.enabled", enabled]],
    });
    await Services.fog.testFlushAllChildren();
    Services.fog.testResetFOG();
    let uuid = Services.uuid.generateUUID().toString();
    await BrowserTestUtils.withNewTab(
      { gBrowser, url: caseUrl("applied", uuid) },
      () => Services.fog.testFlushAllChildren()
    );
    await SpecialPowers.popPrefEnv();
    return labels.map(l => Glean.network.relPreloadMissRatio[l].testGetValue());
  };
  Assert.deepEqual(await counts(true), await counts(false));
  Services.cache2.clear();
});
