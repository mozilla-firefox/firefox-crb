/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * One case per sink family in each kind of popup (README.md, "Documents").
 * Top-level data: navigations are blocked, so there is no data: popup.
 */

/* import-globals-from head_documents.js */

"use strict";

Services.scriptloader.loadSubScript(CANVAS_ROOT + "head_documents.js", this);

requestLongerTimeout(10);

addDocumentTask("about-blank-popup", {
  runIn: parentScriptedRunIn("about-blank-popup"),
});

addDocumentTask("popup-from-cross-site-frame", {
  openHost: popupHost(
    `window.open(${JSON.stringify(CROSS_SITE_PAGE)})`,
    CROSS_SITE_PAGE,
    { opener: { attributes: { src: CROSS_SITE_PAGE } } }
  ),
});

addDocumentTask("blob-popup", {
  openHost: popupHost(
    `window.open(URL.createObjectURL(new Blob([${JSON.stringify(
      EMPTY_HTML
    )}], { type: "text/html" })))`,
    url => url.startsWith("blob:")
  ),
});

addDocumentTask("same-origin-popup", {
  ...PINNING,
  openHost: popupHost(
    `window.open(${JSON.stringify(CANVAS_HOST_PAGE)})`,
    CANVAS_HOST_PAGE
  ),
});

addDocumentTask("cross-site-popup", {
  ...PINNING,
  openHost: popupHost(
    `window.open(${JSON.stringify(CROSS_SITE_PAGE)})`,
    CROSS_SITE_PAGE
  ),
});
