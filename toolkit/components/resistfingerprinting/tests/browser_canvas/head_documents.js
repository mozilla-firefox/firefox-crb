/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Shared helpers for the document suites (browser_canvas_documents_*.js):
 * one representative case per sink family, run in each kind of document.
 */

/* import-globals-from head.js */
/* import-globals-from canvas_dimensions.js */

"use strict";

const SAME_SITE_BASE = CANVAS_BASE.replace(
  "https://example.com",
  "https://test1.example.com"
);
const CROSS_SITE_BASE = CANVAS_BASE.replace(
  "https://example.com",
  "https://example.org"
);
const SAME_SITE_PAGE = SAME_SITE_BASE + "file_canvas_host.html";
const CROSS_SITE_PAGE = CROSS_SITE_BASE + "file_canvas_host.html";
const EMPTY_HTML = "<!DOCTYPE html><body></body>";

const FAMILY_CASES = {
  encode: { sink: "toDataURL", context: "2d", encoding: "png" },
  "2d-readback": { sink: "getImageData-full", context: "2d" },
  "webgl-readback": { sink: "readPixels-full", context: "webgl2" },
  launder: { sink: "drawImage-getImageData", context: "2d" },
  webgpu: { sink: "webgpu-copyExternalImageToTexture", context: "2d" },
  videoframe: { sink: "videoframe-copyTo", context: "2d" },
  capture: {
    sink: "captureStream-ImageCapture",
    context: "2d",
    encoding: "jpeg",
  },
  "point-in-path": { sink: "isPointInPath-Path2D", context: "2d" },
};
const ALL_FAMILIES = Object.keys(FAMILY_CASES);
const WINDOWLESS_FAMILIES = ["encode", "2d-readback", "webgl-readback"];
const PINNING = { configs: ["randomization"], families: ["2d-readback"] };

// The library is strict code, so evaluating it declares nothing in the
// global; this also exposes the runner as a global.
const EXPOSE_RUNNER = "\nwindow.CanvasCaseRunner = CanvasCaseRunner;";

/**
 * A runIn for runAndCheckCases: runCasesIn, after injecting the library into
 * documents that did not load it.
 */
async function injectingRunIn(browsingContext, cases) {
  const source = (await canvasLibrarySource()) + EXPOSE_RUNNER;
  await SpecialPowers.spawn(browsingContext, [source], librarySource => {
    if (!content.wrappedJSObject.CanvasCaseRunner) {
      content.eval(librarySource);
    }
  });
  return runCasesIn(browsingContext, cases);
}

/**
 * The representative cases of `families` for one document kind, in a window,
 * for each of `configs`.
 */
function documentCases(
  document,
  { families = ALL_FAMILIES, configs = ["efficient", "randomization"] } = {}
) {
  ok(
    CanvasDimensions.DOCUMENTS.includes(document),
    `${document} is a document kind`
  );
  const cases = [];
  for (const config of configs) {
    for (const family of families) {
      const { sink, context, encoding = "none" } = FAMILY_CASES[family];
      is(CanvasDimensions.SINKS[sink].family, family, `${sink} is ${family}`);
      const holder =
        CanvasDimensions.SINKS[sink].holders == "offscreen"
          ? "offscreen"
          : "element-attached";
      const global = "window";
      const options = "default";
      cases.push({
        config,
        mode: "normal",
        document,
        global,
        holder,
        context,
        options,
        sink,
        encoding,
        content: "complex",
        permission: "none",
        subject: "own-script",
        timing: "after-load",
        validity: CanvasDimensions.combine(
          CanvasDimensions.holderValidity(holder, global),
          CanvasDimensions.contextValidity(context, global),
          CanvasDimensions.sinkValidity(sink, context, holder, global)
        ),
      });
    }
  }
  return cases;
}

/**
 * Adds a task running the cases of one document kind. `openHost` and `runIn`
 * are passed to runAndCheckCases.
 */
function addDocumentTask(
  document,
  { families, configs, openHost, runIn = injectingRunIn } = {}
) {
  const task = async () => {
    const cases = documentCases(document, { families, configs });
    info(`${cases.length} cases in ${document}`);
    await runAndCheckCases(cases, { openHost, runIn });
  };
  Object.defineProperty(task, "name", { value: `test_${document}` });
  add_task(task);
}

/**
 * Inserts an iframe into the document of `parent` and returns its
 * BrowsingContext once it loaded. `srcScript` is evaluated in the parent
 * document to compute the src, `bodyId` is the id of the body of the
 * expected document, for frames whose load event is not enough to tell.
 */
async function insertFrame(parent, { attributes = {}, srcScript, bodyId }) {
  return SpecialPowers.spawn(
    parent,
    [attributes, srcScript, bodyId],
    async (attrs, script, id) => {
      const frame = content.document.createElement("iframe");
      for (const [name, value] of Object.entries(attrs)) {
        frame.setAttribute(name, value);
      }
      if (script) {
        frame.src = content.wrappedJSObject.eval(script);
      }
      const loaded = new Promise(resolve =>
        frame.addEventListener("load", resolve, { once: true })
      );
      content.document.body.appendChild(frame);
      await loaded;
      if (id) {
        await ContentTaskUtils.waitForCondition(
          () => frame.contentDocument?.body?.id == id,
          `frame shows the document with body ${id}`
        );
      }
      return frame.browsingContext;
    }
  );
}

/**
 * An openHost for runAndCheckCases that opens the host page at `url` and
 * then nests one iframe per entry of `frames` (insertFrame options), each in
 * the previous one, and returns the innermost one.
 */
function frameHost(frames, { url = CANVAS_HOST_PAGE } = {}) {
  return async mode => {
    const host = await openCanvasHost({ mode, url });
    let browsingContext = host.browsingContext;
    for (const frame of frames) {
      browsingContext = await insertFrame(browsingContext, frame);
    }
    return { browser: host.browser, browsingContext, close: host.close };
  };
}

/**
 * An openHost that opens the host page, then has the document at `opener`
 * (optional insertFrame options for a frame of the host page) evaluate
 * `openScript`, and returns the popup that opens as a new tab, `wantLoad`
 * as in BrowserTestUtils.waitForNewTab.
 */
function popupHost(openScript, wantLoad, { opener } = {}) {
  return async mode => {
    const host = await openCanvasHost({ mode });
    const { gBrowser } = Services.wm.getMostRecentWindow("navigator:browser");
    const openerContext = opener
      ? await insertFrame(host.browsingContext, opener)
      : host.browsingContext;
    const newTab = BrowserTestUtils.waitForNewTab(gBrowser, wantLoad, true);
    await SpecialPowers.spawn(openerContext, [openScript], script => {
      content.document.notifyUserGestureActivation();
      content.wrappedJSObject.eval(script);
    });
    const tab = await newTab;
    return {
      browser: tab.linkedBrowser,
      browsingContext: tab.linkedBrowser.browsingContext,
      async close() {
        BrowserTestUtils.removeTab(tab);
        await host.close();
      },
    };
  };
}

// Injected into the host page. Returns a CanvasCaseRunner whose holders are
// created in `doc`, a document that may have no window any more, by
// evaluating the library with a window whose document is `doc`.
function canvasRunnerForDocument(doc, librarySource) {
  const proxy = new Proxy(window, {
    get(target, prop) {
      if (prop == "document") {
        return doc;
      }
      const value = Reflect.get(target, prop);
      return typeof value == "function" ? value.bind(target) : value;
    },
  });
  // eslint-disable-next-line no-new-func
  return new Function("window", librarySource + "\nreturn CanvasCaseRunner;")(
    proxy
  );
}

// Injected into the host page: runs cases in a document the page creates,
// for the kinds that cannot be reached as a BrowsingContext of their own.
// Returns the results as JSON.
async function canvasDocumentsRun(kind, casesJSON, base, librarySource) {
  const exposing =
    librarySource + "\nwindow.CanvasCaseRunner = CanvasCaseRunner;";
  const cases = JSON.parse(casesJSON);
  const page = base + "file_canvas_host.html";
  const loadFrame = async (frame, src) => {
    const loaded = new Promise(resolve =>
      frame.addEventListener("load", resolve, { once: true })
    );
    frame.src = src;
    if (!frame.isConnected) {
      document.body.appendChild(frame);
    }
    await loaded;
    return frame;
  };
  const frame = document.createElement("iframe");
  try {
    switch (kind) {
      case "initial-about-blank-frame": {
        document.body.appendChild(frame);
        const win = frame.contentWindow;
        win.eval(exposing);
        return await win.CanvasCaseRunner.runInGlobal(cases, base);
      }
      case "about-blank-popup": {
        const popup = window.open("");
        try {
          popup.eval(exposing);
          return await popup.CanvasCaseRunner.runInGlobal(cases, base);
        } finally {
          popup.close();
        }
      }
      case "windowless-from-frame": {
        await loadFrame(frame, page);
        const doc = frame.contentWindow.eval(
          'document.implementation.createHTMLDocument("")'
        );
        return JSON.stringify(
          // eslint-disable-next-line no-undef
          await CanvasCaseRunner.runCases(cases, { base, windowless: doc })
        );
      }
      case "removed-frame":
      case "navigated-away": {
        await loadFrame(frame, page);
        const doc = frame.contentDocument;
        if (kind == "removed-frame") {
          frame.remove();
        } else {
          await loadFrame(frame, page + "?navigated");
        }
        const runner = canvasRunnerForDocument(doc, librarySource);
        return JSON.stringify(await runner.runCases(cases, { base }));
      }
      default:
        throw new Error("Unknown document " + kind);
    }
  } finally {
    frame.remove();
  }
}

/**
 * A runIn for runAndCheckCases that runs the cases from the host page in a
 * document of `kind` that the page creates (see canvasDocumentsRun).
 */
function parentScriptedRunIn(kind) {
  return async (browsingContext, cases) => {
    const source = await canvasLibrarySource();
    const helpers = `${canvasRunnerForDocument}\n${canvasDocumentsRun}`;
    const json = await SpecialPowers.spawn(
      browsingContext,
      [kind, JSON.stringify(cases), CANVAS_BASE, source, helpers],
      async (k, casesJSON, base, librarySource, helperSource) => {
        const win = content.wrappedJSObject;
        if (!win.CanvasCaseRunner) {
          content.eval(
            librarySource + "\nwindow.CanvasCaseRunner = CanvasCaseRunner;"
          );
        }
        if (!win.canvasDocumentsRun) {
          content.eval(helperSource);
        }
        return win.canvasDocumentsRun(k, casesJSON, base, librarySource);
      }
    );
    return JSON.parse(json);
  };
}
