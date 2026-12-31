/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Performance coverage for the Smart Window intent classifier. The smartbar
// pins search on New Tab and chat in the sidebar without running it (bug
// 2106954), so this calls the classifier directly.
//
// Both models getIntentModelInfoForLocale() can pick are measured; the en-fr
// one serves users whose home region is FR.
//
// Parsed by the mozperftest static parser (vendored esprima, ES2017): no
// optional chaining, nullish coalescing, or object spread.

const { IntentClassifier } = ChromeUtils.importESModule(
  "resource://testing-common/IntentClassifier.sys.mjs"
);
const { MLPerfTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/MLPerfTestUtils.sys.mjs"
);
const { Region } = ChromeUtils.importESModule(
  "resource://gre/modules/Region.sys.mjs"
);

MLPerfTestUtils.init(this);

const INTENT_LATENCY = "intent-latency";

// Chat-leaning and not on the forced-chat allowlist, so the model decides.
const PROMPTS = [
  "how do i convince my landlord to fix the boiler",
  "help me plan a surprise birthday party for my grandmother",
];
let promptIndex = 0;

const MODELS = [
  { name: "default", region: "US", featureId: "smart-intent" },
  { name: "en-fr", region: "FR", featureId: "smart-intent-en-fr" },
];

const perfMetadata = {
  owner: "GenAI Team",
  name: "browser_smartwindow_intent_perf.js",
  description:
    "User-perceived latency and inference memory for the Smart Window intent classifier, driven through the production smartbar flow",
  options: {
    default: {
      perfherder: true,
      perfherder_metrics: [
        {
          name: "SMART-INTENT-default-intent-latency-first-use",
          unit: "ms",
          shouldAlert: false,
        },
        {
          name: "SMART-INTENT-default-intent-latency-cold",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-default-intent-latency-warm",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-default-engine-creation-time-first-use",
          unit: "ms",
          shouldAlert: false,
        },
        {
          name: "SMART-INTENT-default-engine-creation-time-cold",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-default-engine-run-time-first-use",
          unit: "ms",
          shouldAlert: false,
        },
        {
          name: "SMART-INTENT-default-engine-run-time-cold",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-default-engine-run-time-warm",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-default-memory-before-run-first-use",
          unit: "MiB",
          shouldAlert: false,
        },
        {
          name: "SMART-INTENT-default-memory-before-run-cold",
          unit: "MiB",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-default-memory-before-run-warm",
          unit: "MiB",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-default-memory-after-run-first-use",
          unit: "MiB",
          shouldAlert: false,
        },
        {
          name: "SMART-INTENT-default-memory-after-run-cold",
          unit: "MiB",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-default-memory-after-run-warm",
          unit: "MiB",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-default-peak-memory",
          unit: "MiB",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-en-fr-intent-latency-first-use",
          unit: "ms",
          shouldAlert: false,
        },
        {
          name: "SMART-INTENT-en-fr-intent-latency-cold",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-en-fr-intent-latency-warm",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-en-fr-engine-creation-time-first-use",
          unit: "ms",
          shouldAlert: false,
        },
        {
          name: "SMART-INTENT-en-fr-engine-creation-time-cold",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-en-fr-engine-run-time-first-use",
          unit: "ms",
          shouldAlert: false,
        },
        {
          name: "SMART-INTENT-en-fr-engine-run-time-cold",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-en-fr-engine-run-time-warm",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-en-fr-memory-before-run-first-use",
          unit: "MiB",
          shouldAlert: false,
        },
        {
          name: "SMART-INTENT-en-fr-memory-before-run-cold",
          unit: "MiB",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-en-fr-memory-before-run-warm",
          unit: "MiB",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-en-fr-memory-after-run-first-use",
          unit: "MiB",
          shouldAlert: false,
        },
        {
          name: "SMART-INTENT-en-fr-memory-after-run-cold",
          unit: "MiB",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-en-fr-memory-after-run-warm",
          unit: "MiB",
          shouldAlert: true,
        },
        {
          name: "SMART-INTENT-en-fr-peak-memory",
          unit: "MiB",
          shouldAlert: true,
        },
      ],
      verbose: true,
      ml_services: true,
      manifest: "perftest.toml",
      manifest_flavor: "browser-chrome",
      try_platform: ["linux", "mac", "win"],
    },
  },
};

requestLongerTimeout(30);

/**
 * Classifies a chat prompt.
 *
 * @returns {Promise<Record<string, number>>} The feature measurements.
 */
async function classifyOnce() {
  const prompt = PROMPTS[promptIndex++ % PROMPTS.length];
  const start = performance.now();
  const intent = await IntentClassifier.getPromptIntent(prompt);
  const latency = performance.now() - start;

  Assert.equal(intent, "chat", "The intent classifier detected a chat prompt");

  const measurements = {};
  measurements[INTENT_LATENCY] = latency;
  return measurements;
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.smartwindow.firstrun.modelChoice", "0"]],
  });

  const originalRegion = Region.home;
  registerCleanupFunction(() => {
    Region._setHomeRegion(originalRegion, false);
  });
});

add_task(async function test_smartwindow_intent_perf() {
  for (const model of MODELS) {
    Region._setHomeRegion(model.region, false);

    await MLPerfTestUtils.runPerfScenario({
      metricPrefix: `SMART-INTENT-${model.name}`,
      scenario: classifyOnce,
      engines: [{ featureId: model.featureId }],
      coldIterations: 5,
      warmIterations: 5,
      memoryIterations: 3,
    });
  }
});
