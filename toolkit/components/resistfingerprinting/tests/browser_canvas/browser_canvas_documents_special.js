/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * One case per sink family in top-level documents set up in unusual ways
 * (README.md, "Documents").
 */

/* import-globals-from head_documents.js */

"use strict";

Services.scriptloader.loadSubScript(CANVAS_ROOT + "head_documents.js", this);

requestLongerTimeout(5);

addDocumentTask("csp-sandboxed-top-level", {
  openHost: mode =>
    openCanvasHost({
      mode,
      url: CANVAS_BASE + "file_canvas_documents_csp_sandbox.html",
    }),
});

addDocumentTask("document-open", {
  async openHost(mode) {
    const host = await openCanvasHost({ mode });
    await SpecialPowers.spawn(host.browsingContext, [EMPTY_HTML], html => {
      content.wrappedJSObject.eval(
        `document.open(); document.write(${JSON.stringify(
          html
        )}); document.close();`
      );
    });
    return host;
  },
});
