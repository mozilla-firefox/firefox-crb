/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Shared harness for the canvas randomization tests; README.md describes the
 * matrix it implements.
 */

/* import-globals-from canvas_dimensions.js */
/* import-globals-from canvas_oracle.js */

"use strict";

const CANVAS_ROOT = getRootDirectory(gTestPath);
Services.scriptloader.loadSubScript(CANVAS_ROOT + "canvas_dimensions.js", this);
Services.scriptloader.loadSubScript(CANVAS_ROOT + "canvas_oracle.js", this);

const CANVAS_BASE = CANVAS_ROOT.replace(
  "chrome://mochitests/content",
  "https://example.com"
);
const CANVAS_HOST_PAGE = CANVAS_BASE + "file_canvas_host.html";

const TARGET_OVERRIDES = {
  none: "-AllTargets",
  efficient: "-AllTargets,+EfficientCanvasRandomization",
  randomization: "-AllTargets,+CanvasRandomization",
  both: "-AllTargets,+EfficientCanvasRandomization,+CanvasRandomization",
};

/**
 * Enables exactly the randomization targets of a config, through the
 * fingerprinting protection overrides, in normal and private windows. The
 * shipped defaults are tested separately (pushDefaultConfig).
 */
async function pushCanvasConfig(config) {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["privacy.resistFingerprinting", false],
      ["privacy.resistFingerprinting.pbmode", false],
      ["privacy.baselineFingerprintingProtection", false],
      ["privacy.fingerprintingProtection", true],
      ["privacy.fingerprintingProtection.pbmode", true],
      ["privacy.fingerprintingProtection.overrides", TARGET_OVERRIDES[config]],
    ],
  });
}

/**
 * The configurations Firefox ships: baseline protection everywhere
 * ("baseline"), fingerprinting protection in private windows ("private"), and
 * ETP Strict ("strict").
 */
// Each WebGPU instance loads the GPU driver again, and TSan aborts once it has
// tracked too many library loads, so the WebGPU cases are left out there as
// unsupported.
if (AppConstants.TSAN) {
  add_setup(async () => {
    await SpecialPowers.pushPrefEnv({ set: [["dom.webgpu.enabled", false]] });
  });
}

async function pushDefaultConfig(which) {
  const set = [
    ["privacy.resistFingerprinting", false],
    ["privacy.resistFingerprinting.pbmode", false],
  ];
  const clear = [
    ["privacy.baselineFingerprintingProtection"],
    ["privacy.fingerprintingProtection"],
    ["privacy.fingerprintingProtection.pbmode"],
    ["privacy.fingerprintingProtection.overrides"],
    ["privacy.baselineFingerprintingProtection.overrides"],
  ];
  if (which == "strict") {
    set.push(["browser.contentblocking.category", "strict"]);
  }
  // pushPrefEnv applies the actions in key order, and clearing must come first
  // so it doesn't undo what the ETP category set.
  await SpecialPowers.pushPrefEnv({ clear, set });
}

async function openWindowForMode(mode) {
  if (mode == "private") {
    return BrowserTestUtils.openNewBrowserWindow({ private: true });
  }
  return null;
}

/**
 * Opens the host page in a tab of the given mode and returns
 * { browser, close }. `url` defaults to the host page.
 */
async function openCanvasHost({
  mode = "normal",
  url = CANVAS_HOST_PAGE,
} = {}) {
  const win = await openWindowForMode(mode);
  const gb = (win || window).gBrowser;
  const options = mode == "container" ? { userContextId: 1 } : {};
  const tab = BrowserTestUtils.addTab(gb, url, options);
  gb.selectedTab = tab;
  await BrowserTestUtils.browserLoaded(tab.linkedBrowser, { wantLoad: url });
  return {
    browser: tab.linkedBrowser,
    browsingContext: tab.linkedBrowser.browsingContext,
    async close() {
      BrowserTestUtils.removeTab(tab);
      if (win) {
        await BrowserTestUtils.closeWindow(win);
      }
    },
  };
}

let gCanvasLibrarySource;
async function canvasLibrarySource() {
  if (!gCanvasLibrarySource) {
    gCanvasLibrarySource = await (
      await fetch(CANVAS_ROOT + "canvas_cases.js")
    ).text();
  }
  return gCanvasLibrarySource;
}

/**
 * canvas_cases.js to evaluate in a document that did not load it. The library
 * is strict code, so its var would stay local to the eval: this also exposes
 * CanvasCaseRunner on the window.
 */
async function canvasRunnerSource() {
  return (
    (await canvasLibrarySource()) +
    "\nwindow.CanvasCaseRunner = CanvasCaseRunner;"
  );
}

/**
 * Runs cases (all of one global kind) in a browsing context, injecting the
 * case library first if the document did not load it. Workers load from
 * `base`, the directory of the harness on the origin of the document. Returns
 * one result per case.
 */
async function runCasesIn(
  browsingContext,
  cases,
  { chunk = 40, base = CANVAS_BASE } = {}
) {
  const source = await canvasRunnerSource();
  const results = [];
  for (let i = 0; i < cases.length; i += chunk) {
    const slice = cases.slice(i, i + chunk);
    const json = await SpecialPowers.spawn(
      browsingContext,
      [JSON.stringify(slice), base, source],
      async (casesJSON, workerBase, librarySource) => {
        if (!content.wrappedJSObject.CanvasCaseRunner) {
          content.eval(librarySource);
        }
        const runner = content.wrappedJSObject.CanvasCaseRunner;
        return runner.runInGlobal(
          Cu.cloneInto(JSON.parse(casesJSON), content),
          workerBase
        );
      }
    );
    results.push(...JSON.parse(json));
  }
  return results;
}

// The parts of a case that decide what is drawn and read, but not the
// protection; cases with the same shape share one unprotected original.
function caseShape(c) {
  return [
    c.document,
    c.global,
    c.holder,
    c.context,
    c.options,
    c.sink,
    c.encoding,
    c.content,
  ].join("|");
}

function groupBy(items, keyFn) {
  const groups = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(item);
  }
  return groups;
}

/**
 * Collects the unprotected originals for the shapes of `cases`, in a host
 * with no randomization target enabled. `openHost(mode)` opens the host the
 * cases run in (the top-level host page by default) and returns { browsingContext, close }.
 */
async function collectOriginals(cases, { openHost, runIn = runCasesIn } = {}) {
  const shapes = new Map();
  for (const c of cases) {
    const key = caseShape(c);
    if (!shapes.has(key)) {
      shapes.set(key, {
        ...c,
        config: "none",
        mode: "normal",
        permission: "none",
      });
    }
  }
  await pushCanvasConfig("none");
  let host;
  const originals = new Map();
  try {
    host = openHost ? await openHost("normal") : await openCanvasHost();
    for (const [, group] of groupBy([...shapes.values()], c => c.global)) {
      const results = await runIn(host.browsingContext, group);
      group.forEach((c, i) => originals.set(caseShape(c), results[i]));
    }
  } finally {
    await host?.close();
    await SpecialPowers.popPrefEnv();
  }
  return originals;
}

/**
 * Runs cases with their config and mode, and checks each one against its
 * expected outcome. `openHost(mode)` and `runIn` let suites run the cases in
 * other documents; by default they run in the top-level host page.
 */
async function runAndCheckCases(cases, { openHost, runIn = runCasesIn } = {}) {
  const originals = await collectOriginals(cases, { openHost, runIn });
  const tally = { checked: 0, unsupported: 0 };
  for (const [, group] of groupBy(cases, c => `${c.config}|${c.mode}`)) {
    await pushCanvasConfig(group[0].config);
    let host;
    try {
      host = openHost
        ? await openHost(group[0].mode)
        : await openCanvasHost({ mode: group[0].mode });
      for (const [, byGlobal] of groupBy(group, c => c.global)) {
        const results = await runIn(host.browsingContext, byGlobal);
        for (let i = 0; i < byGlobal.length; i++) {
          const c = byGlobal[i];
          tally[await checkCase(c, results[i], originals.get(caseShape(c)))]++;
        }
      }
    } finally {
      await host?.close();
      await SpecialPowers.popPrefEnv();
    }
  }
  info(
    `Checked ${tally.checked} cases; ${tally.unsupported} not supported here`
  );
  return tally;
}

/**
 * Runs the collapsed sweep for one global (and optionally one context) and
 * checks every case.
 */
async function runCoreSweep({ global, context }) {
  const cases = [
    ...CanvasDimensions.sweepCases({
      globals: [global],
      contexts: context ? [context] : undefined,
    }),
  ];
  info(`${cases.length} cases for ${global}${context ? " / " + context : ""}`);
  await runAndCheckCases(cases);
}
