/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const ORIGIN = "https://example.com";
const SJS = ORIGIN + "/browser/dom/reporting/tests/reporting_headers.sjs";
const ENDPOINT = ORIGIN + "/browser/dom/reporting/tests/report";

async function loadWithHeaders(params) {
  let query = Object.entries(params)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  await BrowserTestUtils.withNewTab(`${SJS}?${query}`, async () => {});
}

async function registerClient() {
  await loadWithHeaders({ endpoints: `default="${ENDPOINT}"` });
  ok(
    ChromeUtils.hasReportingHeaderForOrigin(ORIGIN),
    "Reporting client was stored"
  );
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

add_task(async function responseWithoutHeadersKeepsClient() {
  await registerClient();
  await loadWithHeaders({});
  ok(
    ChromeUtils.hasReportingHeaderForOrigin(ORIGIN),
    "A response without reporting headers keeps the client"
  );
});

add_task(async function reportToWithoutEndpointsRemovesClient() {
  await registerClient();
  await loadWithHeaders({
    reportTo: '{ "group": "default", "max_age": 0, "endpoints": [] }',
  });
  ok(
    !ChromeUtils.hasReportingHeaderForOrigin(ORIGIN),
    "A Report-To header without endpoints removes the client"
  );
});

add_task(async function invalidReportToRemovesClient() {
  await registerClient();
  await loadWithHeaders({ reportTo: "not json" });
  ok(
    !ChromeUtils.hasReportingHeaderForOrigin(ORIGIN),
    "An invalid Report-To header removes the client"
  );
});

add_task(async function invalidReportingEndpointsRemovesClient() {
  await registerClient();
  await loadWithHeaders({ endpoints: 'default="http://insecure.test/"' });
  ok(
    !ChromeUtils.hasReportingHeaderForOrigin(ORIGIN),
    "A Reporting-Endpoints header without usable endpoints removes the client"
  );
});
