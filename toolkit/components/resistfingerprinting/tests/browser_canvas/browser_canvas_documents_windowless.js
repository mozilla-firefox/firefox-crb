/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * One case per sink family for canvases owned by documents without a window
 * (README.md, "Documents"), created by the top-level host page unless noted.
 */

/* import-globals-from head_documents.js */

"use strict";

Services.scriptloader.loadSubScript(CANVAS_ROOT + "head_documents.js", this);

requestLongerTimeout(5);

for (const kind of [
  "windowless-createHTMLDocument",
  "windowless-xhr-cors",
  "windowless-xslt",
]) {
  addDocumentTask(kind, { families: WINDOWLESS_FAMILIES });
}

for (const kind of [
  "windowless-createDocument",
  "windowless-DOMParser-html",
  "windowless-DOMParser-xml",
  "windowless-xhr-same-origin",
  "windowless-template",
  "windowless-new-Document",
]) {
  addDocumentTask(kind, PINNING);
}

addDocumentTask("windowless-from-frame", {
  ...PINNING,
  runIn: parentScriptedRunIn("windowless-from-frame"),
});
