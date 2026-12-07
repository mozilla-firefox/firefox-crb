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
    ...options,
  };
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["network.early-hints.enabled", true],
      ["network.early-hints.from-document.enabled", true],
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

const REFERRER_SJS =
  "https://example.com/browser/netwerk/test/browser/early_hint_referrer_policy_html.sjs";

async function test_referrer_policy(asset, docPolicy, attrPolicy, expected) {
  let headers = new Headers();
  headers.append("X-Early-Hint-Count-Start", "");
  await fetch(
    "https://example.com/browser/netwerk/test/browser/early_hint_pixel_count.sjs",
    { headers }
  );
  await fetch(`${REFERRER_SJS}?action=reset_referrer_results`);

  let params = new URLSearchParams({ as: asset, hinted: "0" });
  if (docPolicy) {
    params.set("doc_referrer_policy", docPolicy);
  }
  if (attrPolicy) {
    params.set("attr_referrer_policy", attrPolicy);
  }
  let url = `${REFERRER_SJS}?${params}`;

  await BrowserTestUtils.withNewTab({ gBrowser, url }, async () => {});

  let name = `${asset}: document ${docPolicy || "none"}, element ${
    attrPolicy || "none"
  }`;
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
  }
});
