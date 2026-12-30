/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * The randomization configs: no target, the shipped defaults, and the
 * per-site fallback from EfficientCanvasRandomization to CanvasRandomization.
 */

/* import-globals-from head.js */
/* import-globals-from canvas_suites.js */

"use strict";

Services.scriptloader.loadSubScript(CANVAS_ROOT + "canvas_suites.js", this);

requestLongerTimeout(6);

const ALL_FAMILIES = CanvasDimensions.FAMILIES;
const GLOBALS = ["window", "dedicated-worker"];

async function checkInHost(cases, mode, originals) {
  const host = await openCanvasHost({ mode });
  try {
    await checkCasesAt(host.browsingContext, cases, originals);
  } finally {
    await host.close();
  }
}

add_task(async function test_config_none() {
  const cases = representativeCases(ALL_FAMILIES, GLOBALS, { config: "none" });
  const originals = await collectOriginals(cases);
  await pushCanvasConfig("none");
  try {
    await checkInHost(cases, "normal", originals);
  } finally {
    await SpecialPowers.popPrefEnv();
  }
});

add_task(async function test_shipped_defaults() {
  const runs = [
    // ETP Strict enables both targets in every window.
    { which: "strict", mode: "normal", config: "both" },
    // Private windows enable both targets by default.
    { which: "private", mode: "private", config: "both" },
    // Baseline protection enables EfficientCanvasRandomization only.
    { which: "baseline", mode: "normal", config: "efficient" },
    // Both targets look like EfficientCanvasRandomization alone; removing it
    // for the site shows CanvasRandomization is enabled too.
    {
      which: "strict",
      mode: "normal",
      config: "both",
      permission: "granular-override",
    },
    {
      which: "private",
      mode: "private",
      config: "both",
      permission: "granular-override",
    },
  ];
  const all = runs.map(r =>
    representativeCases(ALL_FAMILIES, GLOBALS, {
      config: r.config,
      mode: r.mode,
      permission: r.permission || "none",
    })
  );
  const originals = await collectOriginals(all.flat());
  for (let i = 0; i < runs.length; i++) {
    const { which, mode, permission } = runs[i];
    info(
      `Shipped defaults: ${which} in a ${mode} window${permission ? ", " + permission : ""}`
    );
    await pushShippedDefaults(which);
    if (permission) {
      await pushGranularOverride("-EfficientCanvasRandomization");
    }
    try {
      if (which == "strict") {
        ok(
          Services.prefs.getBoolPref("privacy.fingerprintingProtection"),
          "ETP Strict enables fingerprinting protection"
        );
      }
      await checkInHost(all[i], mode, originals);
    } finally {
      if (permission) {
        await popGranularOverride();
      }
      await SpecialPowers.popPrefEnv();
    }
  }
});

add_task(async function test_granular_override_falls_back_to_randomization() {
  const cases = representativeCases(ALL_FAMILIES, GLOBALS, {
    config: "both",
    permission: "granular-override",
  });
  const originals = await collectOriginals(cases);
  await pushCanvasConfig("both");
  await pushGranularOverride("-EfficientCanvasRandomization");
  try {
    await checkInHost(cases, "normal", originals);
  } finally {
    await popGranularOverride();
    await SpecialPowers.popPrefEnv();
  }
});
