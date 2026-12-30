/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * One case per sink family in each kind of frame (README.md, "Documents"),
 * with the top-level host page as the baseline.
 */

/* import-globals-from head_documents.js */

"use strict";

Services.scriptloader.loadSubScript(CANVAS_ROOT + "head_documents.js", this);

requestLongerTimeout(10);

// captureStream() needs the window of the canvas's document, which documents
// kept after their frame went away no longer have.
const WITHOUT_WINDOW_FAMILIES = ALL_FAMILIES.filter(f => f != "capture");

addDocumentTask("top-level");

addDocumentTask("same-origin-frame", {
  ...PINNING,
  openHost: frameHost([{ attributes: { src: CANVAS_HOST_PAGE } }]),
});

addDocumentTask("same-site-frame", {
  openHost: frameHost([{ attributes: { src: SAME_SITE_PAGE } }]),
});

addDocumentTask("cross-site-frame", {
  openHost: frameHost([{ attributes: { src: CROSS_SITE_PAGE } }]),
});

addDocumentTask("nested-cross-site-frame", {
  openHost: frameHost([
    { attributes: { src: CROSS_SITE_PAGE } },
    { attributes: { src: CANVAS_HOST_PAGE } },
  ]),
});

addDocumentTask("sandboxed-frame", {
  openHost: frameHost([
    { attributes: { src: CANVAS_HOST_PAGE, sandbox: "allow-scripts" } },
  ]),
});

addDocumentTask("sandboxed-same-origin-frame", {
  openHost: frameHost([
    {
      attributes: {
        src: CANVAS_HOST_PAGE,
        sandbox: "allow-scripts allow-same-origin",
      },
    },
  ]),
});

addDocumentTask("srcdoc-frame", {
  ...PINNING,
  openHost: frameHost([{ attributes: { srcdoc: EMPTY_HTML } }]),
});

addDocumentTask("initial-about-blank-frame", {
  runIn: parentScriptedRunIn("initial-about-blank-frame"),
});

addDocumentTask("about-blank-frame", {
  openHost: frameHost([{ attributes: { src: "about:blank" } }]),
});

addDocumentTask("data-frame", {
  openHost: frameHost([
    { attributes: { src: "data:text/html," + encodeURIComponent(EMPTY_HTML) } },
  ]),
});

addDocumentTask("blob-frame", {
  openHost: frameHost([
    {
      srcScript: `URL.createObjectURL(new Blob([${JSON.stringify(
        EMPTY_HTML
      )}], { type: "text/html" }))`,
    },
  ]),
});

addDocumentTask("javascript-url-frame", {
  openHost: frameHost([
    {
      attributes: {
        src: `javascript:'<!DOCTYPE html><body id="javascript-url"></body>'`,
      },
      bodyId: "javascript-url",
    },
  ]),
});

addDocumentTask("removed-frame", {
  families: WITHOUT_WINDOW_FAMILIES,
  runIn: parentScriptedRunIn("removed-frame"),
});

addDocumentTask("navigated-away", {
  families: WITHOUT_WINDOW_FAMILIES,
  runIn: parentScriptedRunIn("navigated-away"),
});
