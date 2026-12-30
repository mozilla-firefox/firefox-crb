/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Helpers for the exemption, lifecycle and pinning suites, on top of head.js:
 * building cases around the sweep's defaults and running them with
 * canvas_extra_cases.js.
 */

/* import-globals-from head.js */

"use strict";

/**
 * A window case with the sweep's defaults (attached element, 2d, complex
 * content, after load, own script), overridden by `fields`.
 */
function makeCase(fields) {
  const c = {
    config: "randomization",
    mode: "normal",
    document: "top-level",
    global: "window",
    holder: "element-attached",
    context: "2d",
    options: "default",
    sink: "getImageData-full",
    content: "complex",
    permission: "none",
    subject: "own-script",
    timing: "after-load",
    validity: "yes",
    ...fields,
  };
  if (!c.encoding) {
    c.encoding = CanvasDimensions.isEncoded(c.sink) ? "png" : "none";
  }
  return c;
}

/**
 * Every combination of `configs` and `variants` (lists of case fields).
 */
function crossCases(configs, variants) {
  return configs.flatMap(config =>
    variants.map(fields => makeCase({ config, ...fields }))
  );
}

let gExtraSource;
async function extraLibrarySource() {
  if (!gExtraSource) {
    gExtraSource = await (
      await fetch(CANVAS_ROOT + "canvas_extra_cases.js")
    ).text();
  }
  return gExtraSource;
}

/**
 * Injects canvas_cases.js and canvas_extra_cases.js into a browsing context
 * that did not load them.
 */
async function injectExtraLibraries(browsingContext) {
  const library = await canvasLibrarySource();
  const extra = await extraLibrarySource();
  await SpecialPowers.spawn(
    browsingContext,
    [library, extra],
    (librarySource, extraSource) => {
      if (!content.wrappedJSObject.CanvasCaseRunner) {
        content.eval(librarySource);
      }
      if (!content.wrappedJSObject.CanvasExtraCases) {
        content.eval(extraSource);
      }
    }
  );
}

/**
 * A runIn for runAndCheckCases running window cases with
 * CanvasExtraCases.runCases.
 */
async function runExtraCasesIn(browsingContext, cases, { chunk = 10 } = {}) {
  await injectExtraLibraries(browsingContext);
  const results = [];
  for (let i = 0; i < cases.length; i += chunk) {
    const json = await SpecialPowers.spawn(
      browsingContext,
      [JSON.stringify(cases.slice(i, i + chunk)), CANVAS_BASE],
      (casesJSON, base) =>
        content.wrappedJSObject.CanvasExtraCases.runCases(casesJSON, base)
    );
    results.push(...JSON.parse(json));
  }
  return results;
}
