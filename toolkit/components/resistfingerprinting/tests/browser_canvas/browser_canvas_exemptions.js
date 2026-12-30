/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Script origins (README.md, "Script origin"): a canvas drawn by its page and
 * read by another script, in the 2d readback and encode families; and the
 * documents that are exempt, or whose APIs are exposed differently (file:,
 * insecure http:, cross-origin isolated, extension page, privileged page,
 * PDF.js). Content scripts are also covered by the mochitest
 * toolkit/components/extensions/test/mochitest/test_ext_canvas_resistFingerprinting.html.
 */

/* import-globals-from head_extra_cases.js */
/* global browser, CanvasExtraCases */

"use strict";

Services.scriptloader.loadSubScript(CANVAS_ROOT + "head_extra_cases.js", this);

requestLongerTimeout(5);

const SAME_SITE_HOST = CANVAS_BASE.replace("https://", "https://test1.");

function subjectCases(subject) {
  return crossCases(
    ["efficient", "randomization"],
    [{ sink: "getImageData-full" }, { sink: "toDataURL" }].map(f => ({
      ...f,
      subject,
    }))
  );
}

/**
 * A runIn that draws each case's canvas in the page and has `reader(bc,
 * caseJSON, id, c)` read it from another script; the reader returns a result
 * like CanvasCaseRunner.runCase.
 */
function readByOtherScript(reader) {
  return async (browsingContext, cases) => {
    await injectExtraLibraries(browsingContext);
    const results = [];
    for (const [i, c] of cases.entries()) {
      const id = "canvas-subject-" + i;
      const caseJSON = JSON.stringify(c);
      const failure = await SpecialPowers.spawn(
        browsingContext,
        [caseJSON, id, CANVAS_BASE],
        (json, canvasId, base) =>
          content.wrappedJSObject.CanvasExtraCases.prepareCanvas(
            json,
            canvasId,
            base
          )
      );
      if (failure) {
        results.push(JSON.parse(failure));
        continue;
      }
      try {
        results.push(await reader(browsingContext, caseJSON, id, c));
      } finally {
        await SpecialPowers.spawn(browsingContext, [id], canvasId =>
          content.wrappedJSObject.CanvasExtraCases.removeCanvas(canvasId)
        );
      }
    }
    return results;
  };
}

async function openHostWithFrame(mode, frameURL, domain) {
  const host = await openCanvasHost({ mode });
  await SpecialPowers.spawn(host.browsingContext, [frameURL], async url => {
    const frame = content.document.createElement("iframe");
    const loaded = new Promise(resolve =>
      frame.addEventListener("load", resolve, { once: true })
    );
    frame.src = url;
    content.document.body.appendChild(frame);
    await loaded;
  });
  const frame = host.browsingContext.children[0];
  if (domain) {
    for (const bc of [host.browsingContext, frame]) {
      await SpecialPowers.spawn(bc, [domain], d => {
        content.eval(`document.domain = ${JSON.stringify(d)};`);
      });
    }
  }
  return host;
}

const readFromFrame = async (browsingContext, caseJSON, id) => {
  const frame = browsingContext.children[0];
  await injectExtraLibraries(frame);
  return JSON.parse(
    await SpecialPowers.spawn(frame, [caseJSON, id], (json, canvasId) =>
      content.wrappedJSObject.CanvasExtraCases.readFromParent(json, canvasId)
    )
  );
};

add_task(async function test_same_origin_document() {
  await runAndCheckCases(subjectCases("same-origin-document"), {
    openHost: mode => openHostWithFrame(mode, CANVAS_HOST_PAGE),
    runIn: readByOtherScript(readFromFrame),
  });
});

add_task(async function test_document_domain() {
  await SpecialPowers.pushPrefEnv({
    set: [["dom.origin_agent_cluster.default", false]],
  });
  try {
    await runAndCheckCases(subjectCases("document-domain"), {
      openHost: mode =>
        openHostWithFrame(
          mode,
          SAME_SITE_HOST + "file_canvas_host.html",
          "example.com"
        ),
      runIn: readByOtherScript(readFromFrame),
    });
  } finally {
    await SpecialPowers.popPrefEnv();
  }
});

add_task(async function test_extension_content_script() {
  const extra = await extraLibrarySource();
  function listener() {
    window.addEventListener("canvas-extra-read", e => {
      const { caseJSON, id } = JSON.parse(e.detail);
      browser.test.sendMessage(
        "canvas-read",
        CanvasExtraCases.readById(caseJSON, id, document)
      );
    });
    browser.test.sendMessage("content-script-ready");
  }
  const extension = ExtensionTestUtils.loadExtension({
    manifest: {
      content_scripts: [
        {
          matches: ["https://example.com/*/file_canvas_host.html"],
          js: ["content.js"],
          run_at: "document_end",
        },
      ],
    },
    files: { "content.js": `${extra}\n(${listener})();` },
  });
  await extension.startup();
  try {
    await runAndCheckCases(subjectCases("extension-content-script"), {
      async openHost(mode) {
        const host = await openCanvasHost({ mode });
        await extension.awaitMessage("content-script-ready");
        return host;
      },
      runIn: readByOtherScript(async (browsingContext, caseJSON, id) => {
        const read = extension.awaitMessage("canvas-read");
        await SpecialPowers.spawn(
          browsingContext,
          [JSON.stringify({ caseJSON, id })],
          detail =>
            content.wrappedJSObject.CanvasExtraCases.dispatch(
              "canvas-extra-read",
              detail
            )
        );
        return JSON.parse(await read);
      }),
    });
  } finally {
    await extension.unload();
  }
});

add_task(async function test_privileged() {
  await runAndCheckCases(subjectCases("privileged"), {
    runIn: readByOtherScript(async (browsingContext, caseJSON, id) => {
      // The spawned function runs with the system principal and reaches the
      // page's canvas through Xrays.
      const outcome = await SpecialPowers.spawn(
        browsingContext,
        [caseJSON, id],
        (json, canvasId) => {
          const c = JSON.parse(json);
          const canvas = content.document.getElementById(canvasId);
          ok(Cu.isXrayWrapper(canvas), "the canvas is read through an Xray");
          const readOnce = () => {
            if (c.sink == "toDataURL") {
              return { type: "encoded", data: canvas.toDataURL() };
            }
            const { width, height } = canvas;
            const data = canvas
              .getContext("2d")
              .getImageData(0, 0, width, height).data;
            return {
              type: "pixels",
              layout: "rgba",
              width,
              height,
              bytes: Array.from(data),
            };
          };
          try {
            return { results: [readOnce(), readOnce()] };
          } catch (e) {
            return { error: `${e.name}: ${e.message}` };
          }
        }
      );
      for (const r of outcome.results || []) {
        if (r.bytes) {
          r.data = btoa(String.fromCharCode(...r.bytes));
          delete r.bytes;
        }
      }
      return outcome;
    }),
  });
});

function documentCase(doc) {
  return [makeCase({ document: doc, config: "randomization" })];
}

add_task(async function test_file_url() {
  const dir = getChromeDir(getResolvedURI(gTestPath));
  dir.append("file_canvas_host.html");
  // The loaded URL is the target of the objdir symlink, not this one.
  const url = Services.io.newFileURI(dir).spec;
  await runAndCheckCases(documentCase("file-url"), {
    async openHost() {
      const tab = await BrowserTestUtils.openNewForegroundTab({
        gBrowser,
        url,
        waitForLoad: false,
      });
      const browser = tab.linkedBrowser;
      await TestUtils.waitForCondition(
        () => browser.currentURI.scheme == "file",
        `waiting for ${url}`
      );
      await SpecialPowers.spawn(browser, [], () =>
        ContentTaskUtils.waitForCondition(
          () =>
            content.document.readyState == "complete" &&
            !!content.wrappedJSObject.CanvasCaseRunner,
          "the file: page loaded the case library"
        )
      );
      return {
        browser,
        browsingContext: browser.browsingContext,
        close: () => BrowserTestUtils.removeTab(tab),
      };
    },
  });
});

add_task(async function test_insecure_http() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["dom.security.https_first", false],
      ["dom.security.https_first_pbm", false],
      ["dom.security.https_only_mode", false],
    ],
  });
  try {
    const url = CANVAS_HOST_PAGE.replace(/^https:/, "http:");
    await runAndCheckCases(documentCase("insecure-http"), {
      async openHost(mode) {
        const host = await openCanvasHost({ mode, url });
        const exposed = await SpecialPowers.spawn(
          host.browsingContext,
          [],
          () => {
            const win = content.wrappedJSObject;
            return {
              secure: win.isSecureContext,
              gpu: "gpu" in win.navigator,
              videoFrame: typeof win.VideoFrame == "function",
            };
          }
        );
        ok(!exposed.secure, "an http: page is not a secure context");
        ok(!exposed.gpu, "WebGPU is not exposed to an http: page");
        info(`VideoFrame exposed to an http: page: ${exposed.videoFrame}`);
        return host;
      },
    });
  } finally {
    await SpecialPowers.popPrefEnv();
  }
});

add_task(async function test_cross_origin_isolated() {
  const url = CANVAS_BASE + "file_canvas_cross_origin_isolated.html";
  await runAndCheckCases(documentCase("cross-origin-isolated"), {
    async openHost(mode) {
      const host = await openCanvasHost({ mode, url });
      const isolated = await SpecialPowers.spawn(
        host.browsingContext,
        [],
        () => content.wrappedJSObject.crossOriginIsolated
      );
      ok(isolated, "the page is cross-origin isolated");
      return host;
    },
  });
});

add_task(async function test_extension_page() {
  const extension = ExtensionTestUtils.loadExtension({
    files: {
      "page.html":
        '<!DOCTYPE html><meta charset="utf-8">' +
        '<script src="canvas_cases.js"></script><body></body>',
      "canvas_cases.js": await canvasLibrarySource(),
    },
  });
  await extension.startup();
  try {
    const url = `moz-extension://${extension.uuid}/page.html`;
    await runAndCheckCases(documentCase("extension-page"), {
      openHost: mode => openCanvasHost({ mode, url }),
    });
  } finally {
    await extension.unload();
  }
});

add_task(async function test_privileged_page() {
  const url = CANVAS_ROOT + "file_canvas_host.html";
  await runAndCheckCases(documentCase("privileged-page"), {
    async openHost(mode) {
      const host = await openCanvasHost({ mode, url });
      const system = await SpecialPowers.spawn(
        host.browsingContext,
        [],
        () => content.document.nodePrincipal.isSystemPrincipal
      );
      ok(system, "the page has the system principal");
      return host;
    },
  });
});

add_task(async function test_pdfjs() {
  const url =
    CANVAS_BASE.replace("/tests/browser_canvas/", "/tests/browser/") +
    "file_pdf.pdf";
  const library = await canvasLibrarySource();
  await runAndCheckCases(documentCase("pdfjs"), {
    async openHost(mode) {
      const host = await openCanvasHost({ mode, url });
      const scheme = await SpecialPowers.spawn(host.browsingContext, [], () =>
        content.document.nodePrincipal.schemeIs("resource")
      );
      ok(scheme, "the PDF.js viewer has a resource: principal");
      return {
        ...host,
        async close() {
          await SpecialPowers.spawn(host.browsingContext, [], () =>
            content.wrappedJSObject.PDFViewerApplication.testingClose()
          );
          await host.close();
        },
      };
    },
    // The viewer's CSP forbids eval, so the cases run in a sandbox with the
    // viewer's principal, as browser_rfp_canvasplaceholder_pdfjs.js does.
    async runIn(browsingContext, cases) {
      const json = await SpecialPowers.spawn(
        browsingContext,
        [library, JSON.stringify(cases), CANVAS_BASE],
        (source, casesJSON, base) => {
          const sb = Cu.Sandbox(content, { sandboxPrototype: content });
          sb.casesJSON = casesJSON;
          sb.base = base;
          return Cu.evalInSandbox(
            `${source}\nCanvasCaseRunner.runInGlobal(JSON.parse(casesJSON), base);`,
            sb
          );
        }
      );
      return JSON.parse(json);
    },
  });
});
