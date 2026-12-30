/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * The randomization key: the noise is the same for the same content wherever
 * the key should be shared, and differs where it should not.
 */

/* import-globals-from head.js */
/* import-globals-from canvas_suites.js */

"use strict";

Services.scriptloader.loadSubScript(CANVAS_ROOT + "canvas_suites.js", this);

requestLongerTimeout(8);

const KEY_FAMILIES = ["2d-readback", "encode"];
const ALL_GLOBALS = [
  "window",
  "dedicated-worker",
  "data-worker",
  "shared-worker",
  "service-worker",
];

function keyCases(globals, fields = {}) {
  const cases = representativeCases(KEY_FAMILIES, globals, fields);
  if (globals.includes("window")) {
    cases.push(representativeCase("webgl-readback", "window", fields));
  }
  return cases;
}

function withFields(cases, fields) {
  return cases.map(c => ({ ...c, ...fields }));
}

/**
 * Compares the results of the same cases in two runs; each run's results
 * were already checked against the unprotected original.
 */
function compareRuns(casesA, resultsA, resultsB, expectSame, what) {
  for (let i = 0; i < casesA.length; i++) {
    const name = `${CanvasDimensions.caseName(casesA[i])}: ${what}`;
    const [a, b] = [resultsA[i], resultsB[i]];
    if (a.unsupported || b.unsupported) {
      todo(
        false,
        `${name}: not supported here (${a.unsupported || b.unsupported})`
      );
      continue;
    }
    if (a.error || b.error) {
      ok(
        false,
        `${name}: cannot compare, extraction failed: ${a.error || b.error}`
      );
      continue;
    }
    if (expectSame) {
      is(a.results[0].data, b.results[0].data, `${name}: same noise`);
    } else {
      isnot(a.results[0].data, b.results[0].data, `${name}: different noise`);
    }
  }
}

async function runInNewHost(cases, originals, { origin, mode } = {}) {
  const host = await openHostAt(origin, mode);
  try {
    return await checkCasesAt(
      host.browsingContext,
      cases,
      originals,
      host.base
    );
  } finally {
    await host.close();
  }
}

add_setup(async function () {
  registerCleanupFunction(() => Services.rfp.cleanAllRandomKeys());
});

add_task(async function test_same_first_party() {
  const cases = keyCases(["window", "dedicated-worker"]);
  const originals = await collectOriginals(cases);
  await pushCanvasConfig("randomization");
  const first = await openHostAt();
  const second = await openHostAt();
  try {
    const a = await checkCasesAt(first.browsingContext, cases, originals);
    const b = await checkCasesAt(second.browsingContext, cases, originals);
    compareRuns(cases, a, b, true, "two documents of the same first party");
  } finally {
    await second.close();
    await first.close();
    await SpecialPowers.popPrefEnv();
  }
});

add_task(async function test_different_first_party() {
  const cases = keyCases(["window", "dedicated-worker"]);
  const originals = await collectOriginals(cases);
  await pushCanvasConfig("randomization");
  try {
    const a = await runInNewHost(cases, originals, {
      origin: "https://example.com",
    });
    const b = await runInNewHost(cases, originals, {
      origin: "https://example.org",
    });
    compareRuns(cases, a, b, false, "example.com and example.org");
  } finally {
    await SpecialPowers.popPrefEnv();
  }
});

for (const mode of ["private", "container"]) {
  add_task(async function test_mode_has_own_key() {
    const normal = keyCases(ALL_GLOBALS);
    const other = withFields(normal, { mode });
    const originals = await collectOriginals(normal);
    await pushCanvasConfig("randomization");
    try {
      const a = await runInNewHost(normal, originals, { mode: "normal" });
      const b = await runInNewHost(other, originals, { mode });
      compareRuns(normal, a, b, false, `normal and ${mode} window`);
    } finally {
      await SpecialPowers.popPrefEnv();
    }
  });
}

/**
 * Runs cases in a host, does `between` and reloads, then runs them again
 * with `timing`, and compares the two runs.
 */
async function compareAcrossReload(timing, between, expectSame, what) {
  const before = keyCases(["window", "dedicated-worker"]);
  const after = withFields(before, { timing });
  const originals = await collectOriginals(before);
  await pushCanvasConfig("randomization");
  const host = await openHostAt();
  try {
    const a = await checkCasesAt(host.browsingContext, before, originals);
    await between();
    await reloadHost(host);
    const b = await checkCasesAt(host.browsingContext, after, originals);
    compareRuns(after, a, b, expectSame, what);
  } finally {
    await host.close();
    await SpecialPowers.popPrefEnv();
  }
}

add_task(async function test_reload_keeps_key() {
  await compareAcrossReload(
    "after-reload",
    async () => {},
    true,
    "before and after a reload"
  );
});

add_task(async function test_key_reset_changes_noise() {
  await compareAcrossReload(
    "after-key-reset",
    async () => Services.rfp.cleanAllRandomKeys(),
    false,
    "before and after the randomization keys are reset"
  );
});

add_task(async function test_clear_site_data_changes_noise() {
  await compareAcrossReload(
    "after-clear-site-data",
    () =>
      new Promise(resolve =>
        Services.clearData.deleteDataFromSite(
          "example.com",
          {},
          true,
          Ci.nsIClearDataService.CLEAR_COOKIES_AND_SITE_DATA,
          resolve
        )
      ),
    false,
    "before and after clearing the site's data"
  );
});

add_task(async function test_service_worker_shares_client_key() {
  const page = [
    representativeCase("2d-readback", "window", { holder: "offscreen" }),
    representativeCase("encode", "window", {
      holder: "offscreen",
      sink: "convertToBlob",
    }),
  ];
  const worker = [
    representativeCase("2d-readback", "service-worker"),
    representativeCase("encode", "service-worker"),
  ];
  const originals = await collectOriginals([...page, ...worker]);
  for (let i = 0; i < page.length; i++) {
    const [p, w] = [
      originals.get(caseShape(page[i])),
      originals.get(caseShape(worker[i])),
    ];
    if (!p.error && !w.error && !p.unsupported && !w.unsupported) {
      is(
        p.results[0].data,
        w.results[0].data,
        `${worker[i].sink}: the page and its service worker draw the same pixels`
      );
    }
  }
  await pushCanvasConfig("randomization");
  const host = await openHostAt();
  try {
    const a = await checkCasesAt(host.browsingContext, page, originals);
    const b = await checkCasesAt(host.browsingContext, worker, originals);
    compareRuns(worker, a, b, true, "a page and its service worker");
  } finally {
    await host.close();
    await SpecialPowers.popPrefEnv();
  }
});
