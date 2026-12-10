/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const SJS_PATH = "/browser/dom/reporting/tests/reporting_headers.sjs";
const ORIGINS = ["https://example.com", "https://example.org"];

function expiringReportTo(origin) {
  let endpoints = `[{ "url": "${origin}/browser/dom/reporting/tests/report" }]`;
  return ["a", "b"]
    .map(g => `{ "group": "${g}", "max_age": 1, "endpoints": ${endpoints} }`)
    .join(", ");
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["dom.reporting.enabled", true],
      ["dom.reporting.header.enabled", true],
      ["dom.reporting.cleanup.timeout", 4],
    ],
  });

  // Cancels any pending cleanup timer, so the next one uses the pref above.
  Services.obs.notifyObservers(null, "reporting:purge-all");
  registerCleanupFunction(() => {
    Services.obs.notifyObservers(null, "reporting:purge-all");
  });
});

add_task(async function cleanupRemovesAllExpiredGroups() {
  await Promise.all(
    ORIGINS.map(origin =>
      BrowserTestUtils.withNewTab(
        `${origin}${SJS_PATH}?reportTo=${encodeURIComponent(
          expiringReportTo(origin)
        )}`,
        async () => {}
      )
    )
  );
  for (let origin of ORIGINS) {
    ok(
      ChromeUtils.hasReportingHeaderForOrigin(origin),
      `Client stored for ${origin}`
    );
  }

  // Both clients have expired by the time the first cleanup runs, so it must
  // remove both of them at once.
  await TestUtils.waitForCondition(
    () => ORIGINS.some(o => !ChromeUtils.hasReportingHeaderForOrigin(o)),
    "Waiting for the cleanup",
    500,
    60
  );
  for (let origin of ORIGINS) {
    ok(
      !ChromeUtils.hasReportingHeaderForOrigin(origin),
      `Expired client removed for ${origin}`
    );
  }
});
