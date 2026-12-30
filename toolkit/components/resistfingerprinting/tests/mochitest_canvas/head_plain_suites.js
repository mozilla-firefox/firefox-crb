/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Helpers for the config, keys and lifecycle suites as plain mochitests, on
 * top of head_plain.js: representative cases per sink family (as in
 * ../browser_canvas/canvas_suites.js), hosts in frames and popups, running
 * cases of any global, and per-site granular overrides.
 */

/* import-globals-from head_plain.js */
/* import-globals-from ../browser_canvas/canvas_dimensions.js */
/* import-globals-from ../browser_canvas/canvas_oracle.js */

"use strict";

const CANVAS_PATH = new URL(CANVAS_BASE).pathname;

function canvasBaseFor(origin) {
  return origin + CANVAS_PATH;
}

const FAMILY_SINKS = {
  encode: { window: "toDataURL", worker: "convertToBlob" },
  "2d-readback": { sink: "getImageData-full" },
  "webgl-readback": { sink: "readPixels-full", context: "webgl2" },
  launder: { sink: "drawImage-getImageData" },
  webgpu: { sink: "webgpu-copyExternalImageToTexture" },
  videoframe: { sink: "videoframe-copyTo" },
  capture: { sink: "captureStream-ImageCapture" },
  "point-in-path": { sink: "isPointInPath-Path2D" },
};

/**
 * The case reading a canvas through the representative sink of `family` in
 * `global`, or null if that family cannot run there. `fields` overrides any
 * case field.
 */
function representativeCase(family, global, fields = {}) {
  const inWindow = global == "window";
  const def = FAMILY_SINKS[family];
  const sink = def.sink || (inWindow ? def.window : def.worker);
  const c = {
    config: "randomization",
    mode: "normal",
    document: "top-level",
    global,
    holder: inWindow ? "element-attached" : "offscreen",
    context: def.context || "2d",
    options: "default",
    sink,
    encoding: CanvasDimensions.encodingsFor(sink, ["png"])[0],
    content: "complex",
    permission: "none",
    subject: "own-script",
    timing: "after-load",
    ...fields,
  };
  c.validity = CanvasDimensions.combine(
    CanvasDimensions.holderValidity(c.holder, c.global),
    CanvasDimensions.contextValidity(c.context, c.global),
    CanvasDimensions.sinkValidity(c.sink, c.context, c.holder, c.global)
  );
  return c.validity == "no" ? null : c;
}

function representativeCases(families, globals, fields = {}) {
  const cases = [];
  for (const global of globals) {
    for (const family of families) {
      const c = representativeCase(family, global, fields);
      if (c && supportedOnThisPlatform(c)) {
        cases.push(c);
      }
    }
  }
  return cases;
}

function withFields(cases, fields) {
  return cases.map(c => ({ ...c, ...fields }));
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

// Runs cases of any globals with `runGroup(casesOfOneGlobal)`, in order.
async function runGrouped(cases, runGroup) {
  const results = new Array(cases.length);
  const indexed = cases.map((c, i) => ({ c, i }));
  for (const [, group] of groupBy(indexed, e => e.c.global)) {
    const groupResults = await runGroup(group.map(e => e.c));
    groupResults.forEach((r, k) => (results[group[k].i] = r));
  }
  return results;
}

/**
 * A host is a document of the host page, created after the current prefs
 * were pushed, with run(cases), reload() and close().
 */
async function openFrameHost() {
  const frame = await openFrame();
  return {
    frame,
    base: CANVAS_BASE,
    run: cases => runGrouped(cases, group => runCasesInFrame(frame, group)),
    async reload() {
      const loaded = new Promise(resolve =>
        frame.addEventListener("load", resolve, { once: true })
      );
      frame.contentWindow.location.reload();
      await loaded;
    },
    close() {
      frame.remove();
    },
  };
}

// Waits until `target` shows a document of `url` that was not marked stale.
async function waitForHostPage(target, url) {
  for (let i = 0; i < 300; i++) {
    try {
      const ready = await SpecialPowers.spawn(
        target,
        [url],
        u =>
          content.location.href == u &&
          content.document.readyState == "complete" &&
          !content.document.documentElement.hasAttribute("stale") &&
          !!content.wrappedJSObject.CanvasCaseRunner
      );
      if (ready) {
        return;
      }
    } catch (e) {}
    await SpecialPowers.promiseTimeout(100);
  }
  throw new Error("The host page did not load " + url);
}

// A host running cases through SpecialPowers.spawn in `target`, a window or
// frame that may be cross-origin.
async function spawnedHost(target, base, close) {
  const url = base + "file_canvas_host.html";
  await waitForHostPage(target, url);
  return {
    base,
    run: cases =>
      runGrouped(cases, async group => {
        const json = await SpecialPowers.spawn(
          target,
          [JSON.stringify(group), base],
          (casesJSON, b) =>
            content.wrappedJSObject.CanvasCaseRunner.runInGlobal(
              Cu.cloneInto(JSON.parse(casesJSON), content),
              b
            )
        );
        return JSON.parse(json);
      }),
    async reload() {
      await SpecialPowers.spawn(target, [], () => {
        content.document.documentElement.setAttribute("stale", "");
        content.location.reload();
      });
      await waitForHostPage(target, url);
    },
    close,
  };
}

/**
 * Opens the host page of `origin` as a top-level document in a popup, so its
 * first party is `origin`.
 */
async function openPopupHost(origin) {
  const base = canvasBaseFor(origin);
  const popup = window.open(base + "file_canvas_host.html", "_blank");
  ok(popup, "The popup opened");
  return spawnedHost(popup, base, () => popup.close());
}

/**
 * Opens the host page of `origin` in a frame. Unlike a same-origin frame, a
 * cross-origin one doesn't inherit the fingerprinting overrides of the test
 * page, and gets those of its own load.
 */
async function openFrameHostAt(origin) {
  const base = canvasBaseFor(origin);
  const frame = document.createElement("iframe");
  frame.src = base + "file_canvas_host.html";
  document.body.appendChild(frame);
  return spawnedHost(frame, base, () => frame.remove());
}

/**
 * Collects the unprotected originals of the shapes of `cases` in a frame host
 * with no target enabled.
 */
async function collectPlainOriginals(cases, { runIn } = {}) {
  const shapes = new Map();
  for (const c of cases) {
    if (!shapes.has(caseShape(c))) {
      shapes.set(caseShape(c), {
        ...c,
        config: "none",
        mode: "normal",
        permission: "none",
      });
    }
  }
  const shapeCases = [...shapes.values()];
  await pushCanvasConfig("none");
  let host;
  let results;
  try {
    host = await openFrameHost();
    results = runIn
      ? await runIn(host, shapeCases)
      : await host.run(shapeCases);
  } finally {
    host?.close();
    await SpecialPowers.popPrefEnv();
  }
  const originals = new Map();
  shapeCases.forEach((c, i) => originals.set(caseShape(c), results[i]));
  return originals;
}

function supportedCases(cases, originals) {
  return cases.filter(c => {
    const original = originals.get(caseShape(c));
    if (original.unsupported) {
      info(
        `Leaving out ${CanvasDimensions.caseName(c)}: ${original.unsupported}`
      );
      return false;
    }
    return true;
  });
}

async function checkResults(cases, results, originals) {
  for (let i = 0; i < cases.length; i++) {
    await checkCase(cases[i], results[i], originals.get(caseShape(cases[i])));
  }
}

/**
 * Opens a host with `openHost` (a frame by default) under the current prefs,
 * runs `cases` in it with `runIn(host, cases)` (host.run by default), checks
 * each against its expected outcome and returns the results.
 */
async function checkInNewHost(
  cases,
  originals,
  { openHost = openFrameHost, runIn } = {}
) {
  const host = await openHost();
  try {
    const results = runIn ? await runIn(host, cases) : await host.run(cases);
    await checkResults(cases, results, originals);
    return results;
  } finally {
    host.close();
  }
}

/**
 * Sets privacy.fingerprintingProtection.granularOverrides for the first party
 * `domain` (the test's own site by default), and waits until the
 * fingerprinting protection service applied it. Undo with
 * clearGranularOverride.
 */
async function setGranularOverride(overrides, domain = location.hostname) {
  await SpecialPowers.pushPrefEnv({
    set: [["privacy.fingerprintingProtection.remoteOverrides.testing", true]],
  });
  await updateGranularOverridePref(
    JSON.stringify([{ firstPartyDomain: domain, overrides }])
  );
}

async function clearGranularOverride() {
  await updateGranularOverridePref(null);
  await SpecialPowers.popPrefEnv();
}

function updateGranularOverridePref(value) {
  return SpecialPowers.spawnChrome([value], v => {
    const pref = "privacy.fingerprintingProtection.granularOverrides";
    const topic = "fpp-test:set-overrides-finishes";
    return new Promise(resolve => {
      const observer = () => {
        Services.obs.removeObserver(observer, topic);
        resolve();
      };
      Services.obs.addObserver(observer, topic);
      if (v === null) {
        Services.prefs.clearUserPref(pref);
      } else {
        Services.prefs.setStringPref(pref, v);
      }
    });
  });
}

/**
 * The shipped configurations: baseline protection ("baseline"), and
 * fingerprinting protection with its default targets ("fpp", what private
 * windows and ETP Strict enable).
 */
async function pushShippedDefaults(which) {
  const clear = [
    ["privacy.baselineFingerprintingProtection"],
    ["privacy.fingerprintingProtection.pbmode"],
    ["privacy.fingerprintingProtection.overrides"],
    ["privacy.baselineFingerprintingProtection.overrides"],
  ];
  const set = [
    ["privacy.resistFingerprinting", false],
    ["privacy.resistFingerprinting.pbmode", false],
  ];
  if (which == "fpp") {
    set.push(["privacy.fingerprintingProtection", true]);
  } else {
    clear.push(["privacy.fingerprintingProtection"]);
  }
  await SpecialPowers.pushPrefEnv({ clear, set });
}
