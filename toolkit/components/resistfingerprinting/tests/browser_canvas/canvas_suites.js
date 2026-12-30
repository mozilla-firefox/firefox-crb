/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Helpers shared by the config, keys and permissions suites, on top of
 * head.js: representative cases per sink family, running cases in hosts of
 * any origin, and switching fingerprinting overrides for a site.
 */

/* import-globals-from head.js */

"use strict";

const { RemoteSettings } = ChromeUtils.importESModule(
  "resource://services-settings/remote-settings.sys.mjs"
);

const CANVAS_PATH = CANVAS_ROOT.replace("chrome://mochitests/content", "");
const OVERRIDES_COLLECTION = "fingerprinting-protection-overrides";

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
 * case field (config, mode, permission, holder...).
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
      if (c) {
        cases.push(c);
      }
    }
  }
  return cases;
}

/**
 * Like runCasesIn, for cases of any globals, with workers loaded from `base`
 * (the directory of the harness on the origin of the document). Returns the
 * results in the order of `cases`.
 */
async function runCasesAt(browsingContext, cases, base = CANVAS_BASE) {
  const source = await canvasLibrarySource();
  const results = new Array(cases.length);
  const indexed = cases.map((c, i) => ({ c, i }));
  for (const [, group] of groupBy(indexed, e => e.c.global)) {
    const json = await SpecialPowers.spawn(
      browsingContext,
      [JSON.stringify(group.map(e => e.c)), base, source],
      async (casesJSON, b, librarySource) => {
        if (!content.wrappedJSObject.CanvasCaseRunner) {
          content.eval(librarySource);
        }
        return content.wrappedJSObject.CanvasCaseRunner.runInGlobal(
          Cu.cloneInto(JSON.parse(casesJSON), content),
          b
        );
      }
    );
    JSON.parse(json).forEach((r, k) => (results[group[k].i] = r));
  }
  return results;
}

/**
 * Runs cases in a browsing context and checks each against its expected
 * outcome. Returns the results.
 */
async function checkCasesAt(browsingContext, cases, originals, base) {
  const results = await runCasesAt(browsingContext, cases, base);
  for (let i = 0; i < cases.length; i++) {
    await checkCase(cases[i], results[i], originals.get(caseShape(cases[i])));
  }
  return results;
}

/**
 * Opens the host page of `origin` in a tab of `mode`; the result also has
 * the `base` its workers load from.
 */
async function openHostAt(origin = "https://example.com", mode = "normal") {
  const base = canvasBaseFor(origin);
  const host = await openCanvasHost({
    mode,
    url: base + "file_canvas_host.html",
  });
  host.base = base;
  return host;
}

async function reloadHost(host) {
  const loaded = BrowserTestUtils.browserLoaded(host.browser);
  host.browser.reload();
  await loaded;
  host.browsingContext = host.browser.browsingContext;
}

/**
 * Adds a frame loading the host page of `origin` to a host and returns the
 * frame's browsing context and base.
 */
async function addHostFrame(host, origin) {
  const base = canvasBaseFor(origin);
  await SpecialPowers.spawn(
    host.browsingContext,
    [base + "file_canvas_host.html"],
    async url => {
      const frame = content.document.createElement("iframe");
      const loaded = new Promise(resolve =>
        frame.addEventListener("load", resolve, { once: true })
      );
      frame.src = url;
      content.document.body.appendChild(frame);
      await loaded;
    }
  );
  return { browsingContext: host.browsingContext.children[0], base };
}

/**
 * pushDefaultConfig, with the fingerprinting prefs cleared before the
 * content blocking category is set: pushPrefEnv applies its actions in key
 * order, and clearing them afterwards undoes what ETP Strict sets.
 */
async function pushShippedDefaults(which) {
  const clear = [
    ["privacy.baselineFingerprintingProtection"],
    ["privacy.fingerprintingProtection"],
    ["privacy.fingerprintingProtection.pbmode"],
    ["privacy.fingerprintingProtection.overrides"],
    ["privacy.baselineFingerprintingProtection.overrides"],
  ];
  const set = [
    ["privacy.resistFingerprinting", false],
    ["privacy.resistFingerprinting.pbmode", false],
  ];
  if (which == "strict") {
    set.push(["browser.contentblocking.category", "strict"]);
  }
  await SpecialPowers.pushPrefEnv({ clear, set });
}

function overridesUpdated() {
  return TestUtils.topicObserved("fpp-test:set-overrides-finishes");
}

async function pushOverridesTesting() {
  await SpecialPowers.pushPrefEnv({
    set: [["privacy.fingerprintingProtection.remoteOverrides.testing", true]],
  });
}

/**
 * Sets a granular override (privacy.fingerprintingProtection.granularOverrides)
 * for the first party `domain`. Undo with popPrefEnv twice.
 */
async function pushGranularOverride(overrides, domain = "example.com") {
  await pushOverridesTesting();
  const updated = overridesUpdated();
  await SpecialPowers.pushPrefEnv({
    set: [
      [
        "privacy.fingerprintingProtection.granularOverrides",
        JSON.stringify([{ firstPartyDomain: domain, overrides }]),
      ],
    ],
  });
  await updated;
}

async function popGranularOverride() {
  const updated = overridesUpdated();
  await SpecialPowers.popPrefEnv();
  await updated;
  await SpecialPowers.popPrefEnv();
}

async function syncRemoteOverrides(entries) {
  const client = RemoteSettings(OVERRIDES_COLLECTION);
  const updated = overridesUpdated();
  await client.db.clear();
  await client.db.importChanges({}, Date.now(), entries);
  await client.emit("sync", {});
  await updated;
}

/**
 * Delivers an override for the first party `domain` through the
 * fingerprinting-protection-overrides Remote Settings collection.
 */
async function pushRemoteOverride(overrides, domain = "example.com") {
  await pushOverridesTesting();
  await syncRemoteOverrides([
    {
      id: "canvas-test",
      last_modified: Date.now(),
      firstPartyDomain: domain,
      overrides,
    },
  ]);
}

async function popRemoteOverride() {
  await syncRemoteOverrides([]);
  await SpecialPowers.popPrefEnv();
}
