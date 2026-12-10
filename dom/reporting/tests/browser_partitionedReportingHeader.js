/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Reporting clients are keyed by the network partition key of the response
// that configured them.

const ORIGIN = "https://example.com";
const SJS_PATH = "/browser/dom/reporting/tests/reporting_headers.sjs";
const ENDPOINT = ORIGIN + "/browser/dom/reporting/tests/report";
const TOP_LEVEL = "https://example.org/browser/dom/reporting/tests/empty.html";

function headersURL(params) {
  let query = Object.entries(params)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  return `${ORIGIN}${SJS_PATH}?${query}`;
}

const SET_URL = headersURL({ endpoints: `default="${ENDPOINT}"` });
const CLEAR_URL = headersURL({
  reportTo: '{ "group": "default", "max_age": 0, "endpoints": [] }',
});

// Loads aURL in a third-party iframe of example.org, so its response is in
// the (https,example.org) network partition.
async function loadInThirdPartyFrame(aURL) {
  await BrowserTestUtils.withNewTab(TOP_LEVEL, async browser => {
    await SpecialPowers.spawn(browser, [aURL], async url => {
      let frame = content.document.createElement("iframe");
      let loaded = new Promise(resolve => (frame.onload = resolve));
      frame.src = url;
      content.document.body.appendChild(frame);
      await loaded;
    });
  });
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["dom.reporting.enabled", true],
      ["dom.reporting.header.enabled", true],
    ],
  });

  registerCleanupFunction(() => {
    Services.obs.notifyObservers(null, "reporting:purge-all");
  });
});

add_task(async function clearingInOnePartitionKeepsOthers() {
  await loadInThirdPartyFrame(SET_URL);
  ok(
    ChromeUtils.hasReportingHeaderForOrigin(ORIGIN),
    "Client stored for the third-party frame"
  );

  await BrowserTestUtils.withNewTab(CLEAR_URL, async () => {});
  ok(
    ChromeUtils.hasReportingHeaderForOrigin(ORIGIN),
    "Clearing the top-level configuration keeps the partitioned client"
  );

  await loadInThirdPartyFrame(CLEAR_URL);
  ok(
    !ChromeUtils.hasReportingHeaderForOrigin(ORIGIN),
    "Clearing from the same partition removes the client"
  );
});

add_task(async function purgeHostRemovesClientsPartitionedUnderIt() {
  await loadInThirdPartyFrame(SET_URL);
  ok(
    ChromeUtils.hasReportingHeaderForOrigin(ORIGIN),
    "Client stored for the third-party frame"
  );

  Services.obs.notifyObservers(null, "reporting:purge-host", "example.org");
  ok(
    !ChromeUtils.hasReportingHeaderForOrigin(ORIGIN),
    "purge-host removes clients partitioned under the purged host"
  );
});
