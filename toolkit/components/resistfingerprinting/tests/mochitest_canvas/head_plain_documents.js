/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Runs the document, permission and exemption cases of the browser-chrome
 * suites (browser_canvas/README.md) as plain mochitests, on top of
 * head_plain.js and browser_canvas/head_documents.js. Each configuration runs
 * in documents created, inside a new host frame, after its prefs are set.
 */

/* import-globals-from ../browser_canvas/canvas_dimensions.js */
/* import-globals-from ../browser_canvas/canvas_oracle.js */
/* import-globals-from ../browser_canvas/head_documents.js */
/* import-globals-from head_plain.js */

"use strict";

const CANVAS_HOST_PAGE = CANVAS_BASE + "file_canvas_host.html";

let gCanvasLibrarySource;
async function canvasLibrarySource() {
  if (!gCanvasLibrarySource) {
    gCanvasLibrarySource = await (
      await fetch(CANVAS_BASE + "canvas_cases.js")
    ).text();
  }
  return gCanvasLibrarySource;
}

/**
 * Runs cases (all of one global kind) in `target`, a frame element, window or
 * BrowsingContext of any origin, injecting the case library if the document
 * did not load it. Workers are loaded from `base`.
 */
async function runCasesIn(target, cases, base = CANVAS_BASE) {
  const source = (await canvasLibrarySource()) + EXPOSE_RUNNER;
  const json = await SpecialPowers.spawn(
    target,
    [JSON.stringify(cases), base, source],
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
  return JSON.parse(json);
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
 * Runs cases of any globals, one global at a time, and returns the results in
 * the order of `cases`.
 */
async function runMixedCases(runIn, target, cases) {
  const results = new Array(cases.length);
  const indexed = cases.map((c, i) => ({ c, i }));
  for (const [, group] of groupBy(indexed, e => e.c.global)) {
    const groupResults = await runIn(
      target,
      group.map(e => e.c)
    );
    group.forEach((e, k) => (results[e.i] = groupResults[k]));
  }
  return results;
}

/**
 * A host for the cases of one configuration: `openHost()` returns
 * { target, close } once the document the cases run in is ready.
 */
function hostFrameOnly() {
  return async () => {
    const frame = await openFrame();
    return { target: frame, close: () => frame.remove() };
  };
}

/**
 * A host nesting one frame per entry of `frames` (insertFrame options) in
 * the host frame, each in the previous one; the innermost is the target.
 */
function framesInHost(frames) {
  return async () => {
    const frame = await openFrame();
    let target = frame;
    for (const options of frames) {
      target = await insertFrame(target, options);
    }
    return { target, close: () => frame.remove() };
  };
}

/**
 * Waits until the window `win`, of any origin, shows a loaded document whose
 * URL starts with `wantURL`. A wait in a document that gets replaced fails,
 * and is tried again in the next one.
 */
async function waitForLoadedWindow(win, wantURL) {
  let error;
  for (let i = 0; i < 1000; i++) {
    try {
      await SpecialPowers.spawn(win, [wantURL], want =>
        ContentTaskUtils.waitForCondition(
          () =>
            content.location.href.startsWith(want) &&
            content.document.readyState == "complete",
          "the window loaded " + want
        )
      );
      return;
    } catch (e) {
      error = e;
      await new Promise(resolve => SimpleTest.executeSoon(resolve));
    }
  }
  throw new Error(`The window did not load ${wantURL}: ${error}`);
}

function topLevelIds() {
  return new Set(
    [...SpecialPowers.getGroupTopLevelWindows(window)].map(w =>
      SpecialPowers.getBrowsingContextID(w)
    )
  );
}

/**
 * A host where the document at `opener` (insertFrame options for a frame of
 * the host frame, or the host frame itself) evaluates `openScript`, and whose
 * target is the popup that opens and loads a URL starting with `wantURL`.
 */
function popupFromHost(openScript, wantURL, { opener } = {}) {
  return async () => {
    const frame = await openFrame();
    const openerTarget = opener ? await insertFrame(frame, opener) : frame;
    const before = topLevelIds();
    await SpecialPowers.spawn(openerTarget, [openScript], script => {
      content.document.notifyUserGestureActivation();
      content.wrappedJSObject.eval(script);
    });
    let popup;
    await SimpleTest.promiseWaitForCondition(
      () =>
        (popup = [...SpecialPowers.getGroupTopLevelWindows(window)].find(
          w => !before.has(SpecialPowers.getBrowsingContextID(w))
        )),
      "the popup opened"
    );
    ok(popup, "the popup opened");
    await waitForLoadedWindow(popup, wantURL);
    return {
      target: popup,
      async close() {
        popup.close();
        frame.remove();
      },
    };
  };
}

/**
 * Collects the unprotected originals of `cases` (with no target enabled) and
 * leaves out the cases whose API is not available here. Returns
 * { cases, originals }.
 */
async function collectPlainOriginals(cases, { openHost, runIn = runCasesIn }) {
  cases = cases.filter(supportedOnThisPlatform);
  const shapes = new Map();
  for (const c of cases) {
    if (!shapes.has(caseShape(c))) {
      shapes.set(caseShape(c), {
        ...c,
        config: "none",
        permission: "none",
        timing: "after-load",
      });
    }
  }
  const shapeCases = [...shapes.values()];
  await pushCanvasConfig("none");
  let host;
  let results;
  try {
    host = await openHost();
    results = await runMixedCases(runIn, host.target, shapeCases);
  } finally {
    await host?.close();
    await SpecialPowers.popPrefEnv();
  }
  const originals = new Map();
  shapeCases.forEach((c, i) => {
    if (results[i].unsupported) {
      info(`Leaving out ${caseShape(c)}: ${results[i].unsupported}`);
    }
    originals.set(caseShape(c), results[i]);
  });
  return {
    cases: cases.filter(c => !originals.get(caseShape(c)).unsupported),
    originals,
  };
}

async function checkPlainResults(cases, results, originals) {
  for (let i = 0; i < cases.length; i++) {
    await checkCase(cases[i], results[i], originals.get(caseShape(cases[i])));
  }
}

/**
 * Runs cases with their configuration, in a host opened after the
 * configuration is set, and checks them against their expected outcome.
 */
async function runPlainCases(allCases, { openHost, runIn = runCasesIn }) {
  const { cases, originals } = await collectPlainOriginals(allCases, {
    openHost,
    runIn,
  });
  if (!cases.length) {
    ok(true, "Nothing to test here");
    return;
  }
  for (const [config, group] of groupBy(cases, c => c.config)) {
    await pushCanvasConfig(config);
    let host;
    try {
      host = await openHost();
      const results = await runMixedCases(runIn, host.target, group);
      await checkPlainResults(group, results, originals);
    } finally {
      await host?.close();
      await SpecialPowers.popPrefEnv();
    }
  }
}

/**
 * Like addDocumentTask, for the plain mochitest hosts above. The cases left
 * out on this platform (supportedOnThisPlatform) are not run.
 */
function addPlainDocumentTask(
  document,
  { families, configs, openHost = hostFrameOnly(), runIn = runCasesIn } = {}
) {
  const task = async () => {
    const cases = documentCases(document, { families, configs });
    info(`${cases.length} cases in ${document}`);
    await runPlainCases(cases, { openHost, runIn });
  };
  Object.defineProperty(task, "name", { value: `test_${document}` });
  add_task(task);
}

/**
 * The representative case of `family` in `global` (a window or a dedicated
 * worker), like canvas_suites.js's representativeCase.
 */
function representativeCase(family, global, fields = {}) {
  const inWindow = global == "window";
  let { sink, context } = FAMILY_CASES[family];
  if (!inWindow && family == "encode") {
    sink = "convertToBlob";
  }
  const holder =
    inWindow && CanvasDimensions.SINKS[sink].holders != "offscreen"
      ? "element-attached"
      : "offscreen";
  const c = {
    config: "randomization",
    mode: "normal",
    document: "top-level",
    global,
    holder,
    context,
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
  return c;
}

/**
 * The origin of the top-level document, whose canvas permission is the one
 * that counts.
 */
function topLevelOrigin() {
  return SpecialPowers.spawnChrome(
    [],
    () => browsingContext.top.currentWindowGlobal.documentPrincipal.origin
  );
}

/**
 * Runs `task(...args)` as a SpecialPowers.spawn task in the top-level
 * document loaded from `url`, found among all tabs. For documents this page
 * cannot reach, such as a cross-origin isolated popup, which is opened in a
 * browsing context group of its own.
 */
function spawnInTopLevelByURL(url, args, task) {
  return SpecialPowers.spawnChrome(
    [url, args, String(task)],
    async (wantURL, taskArgs, taskSource) => {
      const { setTimeout } = ChromeUtils.importESModule(
        "resource://gre/modules/Timer.sys.mjs"
      );
      let bc;
      for (let i = 0; !bc && i < 300; i++) {
        for (const win of Services.wm.getEnumerator(null)) {
          for (const browser of win.document.querySelectorAll("browser")) {
            const top = browser.browsingContext;
            if (
              top?.currentURI?.spec == wantURL &&
              top.currentWindowGlobal &&
              !top.currentWindowGlobal.isInitialDocument
            ) {
              bc = top;
            }
          }
        }
        if (!bc) {
          // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      }
      if (!bc) {
        throw new Error("No top-level document loaded " + wantURL);
      }
      return bc.currentWindowGlobal
        .getActor("SpecialPowers")
        .sendQuery("Spawn", {
          task: taskSource,
          args: taskArgs,
          caller: { filename: "head_plain_documents.js", lineNumber: 1 },
          taskId: -1,
          imports: {},
        });
    }
  );
}

/**
 * Closes the top-level document loaded from `url`, as spawnInTopLevelByURL
 * finds it, and waits until it is gone.
 */
async function closeTopLevelByURL(url) {
  await spawnInTopLevelByURL(url, [], () => content.close());
  const closed = await SpecialPowers.spawnChrome([url], async wantURL => {
    const { setTimeout } = ChromeUtils.importESModule(
      "resource://gre/modules/Timer.sys.mjs"
    );
    const isOpen = () =>
      [...Services.wm.getEnumerator(null)].some(win =>
        [...win.document.querySelectorAll("browser")].some(
          browser => browser.browsingContext?.currentURI?.spec == wantURL
        )
      );
    for (let i = 0; isOpen() && i < 100; i++) {
      // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return !isOpen();
  });
  ok(closed, `the window of ${url} closed`);
}
