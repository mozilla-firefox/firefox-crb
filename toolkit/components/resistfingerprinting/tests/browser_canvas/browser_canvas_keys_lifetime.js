/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * The lifetime of the randomization key: the daily reset, the end of the
 * private session, and clearing fingerprinting protection state for a host,
 * site, principal, container or everything each give new noise exactly to
 * the keys they cover.
 */

/* import-globals-from head.js */
/* import-globals-from canvas_suites.js */

"use strict";

Services.scriptloader.loadSubScript(CANVAS_ROOT + "canvas_suites.js", this);

requestLongerTimeout(8);

const LIFETIME_CASES = representativeCases(
  ["2d-readback"],
  ["window", "dedicated-worker"]
);
const FPP_STATE = Ci.nsIClearDataService.CLEAR_FINGERPRINTING_PROTECTION_STATE;

function withFields(cases, fields) {
  return cases.map(c => ({ ...c, ...fields }));
}

/**
 * Compares the results of the same cases in two runs; each run's results
 * were already checked against the unprotected original.
 */
function compareRuns(cases, resultsA, resultsB, expectSame, what) {
  for (let i = 0; i < cases.length; i++) {
    const name = `${CanvasDimensions.caseName(cases[i])}: ${what}`;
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

let gOriginals;
async function lifetimeOriginals() {
  if (!gOriginals) {
    gOriginals = await collectOriginals(LIFETIME_CASES);
  }
  return gOriginals;
}

/**
 * Opens a host of `origin` in `mode` that stays open across a key change, so
 * that closing it doesn't end the private session.
 */
async function openProbe(
  name,
  origin = "https://example.com",
  mode = "normal"
) {
  const host = await openHostAt(origin, mode);
  return { name, host, cases: withFields(LIFETIME_CASES, { mode }) };
}

async function measureProbe(probe, timing) {
  const cases = timing ? withFields(probe.cases, { timing }) : probe.cases;
  return checkCasesAt(
    probe.host.browsingContext,
    cases,
    await lifetimeOriginals(),
    probe.host.base
  );
}

/**
 * Runs the cases in each probe, does `action`, reloads every probe and runs
 * them again. The noise of the probes named in `changed` must differ, the
 * others' must stay the same.
 */
async function checkKeyChange(probes, action, changed, timing, what) {
  const before = [];
  for (const probe of probes) {
    before.push(await measureProbe(probe));
  }
  await action();
  for (let i = 0; i < probes.length; i++) {
    await reloadHost(probes[i].host);
    const after = await measureProbe(probes[i], timing);
    compareRuns(
      probes[i].cases,
      before[i],
      after,
      !changed.includes(probes[i].name),
      `${probes[i].name}, ${what}`
    );
  }
}

async function closeProbes(probes) {
  for (const probe of probes.reverse()) {
    await probe.host.close();
  }
}

add_setup(async function () {
  await lifetimeOriginals();
  registerCleanupFunction(() => Services.rfp.cleanAllRandomKeys());
});

for (const normalReset of [false, true]) {
  for (const privateReset of [false, true]) {
    add_task(async function test_daily_reset() {
      await pushCanvasConfig("randomization");
      await SpecialPowers.pushPrefEnv({
        set: [
          [
            "privacy.resistFingerprinting.randomization.daily_reset.enabled",
            normalReset,
          ],
          [
            "privacy.resistFingerprinting.randomization.daily_reset.private.enabled",
            privateReset,
          ],
        ],
      });
      const probes = [
        await openProbe("normal"),
        await openProbe("container", undefined, "container"),
        await openProbe("private", undefined, "private"),
      ];
      try {
        const changed = [];
        if (normalReset) {
          changed.push("normal", "container");
        }
        if (privateReset) {
          changed.push("private");
        }
        await checkKeyChange(
          probes,
          async () => Services.obs.notifyObservers(null, "idle-daily"),
          changed,
          "after-key-reset",
          `idle-daily with daily reset ${normalReset ? "on" : "off"} ` +
            `and private daily reset ${privateReset ? "on" : "off"}`
        );
      } finally {
        await closeProbes(probes);
        await SpecialPowers.popPrefEnv();
        await SpecialPowers.popPrefEnv();
      }
    });
  }
}

add_task(async function test_private_session_end() {
  await pushCanvasConfig("randomization");
  const normal = await openProbe("normal");
  let first = await openProbe("private", undefined, "private");
  let second = await openProbe("private", undefined, "private");
  try {
    const normalBefore = await measureProbe(normal);
    const a = await measureProbe(first);

    await second.host.close();
    second = null;
    await reloadHost(first.host);
    const b = await measureProbe(first, "after-reload");
    compareRuns(
      first.cases,
      a,
      b,
      true,
      "private window, before and after closing another private window"
    );

    const exited = TestUtils.topicObserved("last-pb-context-exited");
    await first.host.close();
    first = null;
    await exited;
    first = await openProbe("private", undefined, "private");
    const c = await measureProbe(first, "after-key-reset");
    compareRuns(
      first.cases,
      a,
      c,
      false,
      "private window, before and after the private session ended"
    );

    await reloadHost(normal.host);
    const normalAfter = await measureProbe(normal, "after-reload");
    compareRuns(
      normal.cases,
      normalBefore,
      normalAfter,
      true,
      "normal window, before and after the private session ended"
    );
  } finally {
    await second?.host.close();
    await first?.host.close();
    await normal.host.close();
    await SpecialPowers.popPrefEnv();
  }
});

function clearData(method, ...args) {
  return new Promise(resolve =>
    Services.clearData[method](...args, { onDataDeleted: resolve })
  );
}

const CLEAR_SCOPES = [
  {
    what: "deleteDataFromHost(example.com)",
    clear: () =>
      clearData("deleteDataFromHost", "example.com", true, FPP_STATE),
    changed: ["example.com", "example.com container", "example.com private"],
  },
  {
    what: "deleteDataFromSite(example.com)",
    clear: () =>
      clearData("deleteDataFromSite", "example.com", {}, true, FPP_STATE),
    changed: ["example.com", "example.com container", "example.com private"],
  },
  {
    what: "deleteDataFromPrincipal(https://example.com)",
    clear: () =>
      clearData(
        "deleteDataFromPrincipal",
        Services.scriptSecurityManager.createContentPrincipalFromOrigin(
          "https://example.com"
        ),
        true,
        FPP_STATE
      ),
    changed: ["example.com"],
  },
  {
    what: "deleteData(CLEAR_FINGERPRINTING_PROTECTION_STATE)",
    clear: () => clearData("deleteData", FPP_STATE),
    changed: [
      "example.com",
      "example.org",
      "example.com container",
      "example.com private",
    ],
  },
  {
    what: "deleteDataFromOriginAttributesPattern({ userContextId: 1 })",
    clear: () =>
      clearData("deleteDataFromOriginAttributesPattern", { userContextId: 1 }),
    changed: ["example.com container"],
  },
];

for (const scope of CLEAR_SCOPES) {
  add_task(async function test_clear_fingerprinting_protection_state() {
    await pushCanvasConfig("randomization");
    const probes = [
      await openProbe("example.com"),
      await openProbe("example.org", "https://example.org"),
      await openProbe("example.com container", undefined, "container"),
      await openProbe("example.com private", undefined, "private"),
    ];
    try {
      await checkKeyChange(
        probes,
        scope.clear,
        scope.changed,
        "after-clear-site-data",
        `before and after ${scope.what}`
      );
    } finally {
      await closeProbes(probes);
      await SpecialPowers.popPrefEnv();
    }
  });
}

add_task(function test_combined_flags_include_fingerprinting_state() {
  for (const flag of [
    "CLEAR_COOKIES_AND_SITE_DATA",
    "CLEAR_FORGET_ABOUT_SITE",
    "CLEAR_STATE_FOR_TRACKER_PURGING",
  ]) {
    is(
      Ci.nsIClearDataService[flag] & FPP_STATE,
      FPP_STATE,
      `${flag} includes CLEAR_FINGERPRINTING_PROTECTION_STATE`
    );
  }
});
