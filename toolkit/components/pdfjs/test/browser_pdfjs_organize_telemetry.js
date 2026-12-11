/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const { PdfJsParent } = ChromeUtils.importESModule(
  "resource://pdf.js/PdfJsParent.sys.mjs"
);
const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

const RELATIVE_DIR = "toolkit/components/pdfjs/test/";
const TESTROOT = "https://example.com/browser/" + RELATIVE_DIR;

const sandbox = sinon.createSandbox();
registerCleanupFunction(() => sandbox.restore());

sandbox.stub(PdfJsParent.prototype, "_saveURL");

async function selectPage(browser, index) {
  await SpecialPowers.spawn(browser, [index], async function (idx) {
    const { ContentTaskUtils } = ChromeUtils.importESModule(
      "resource://testing-common/ContentTaskUtils.sys.mjs"
    );
    const { document } = content;
    await ContentTaskUtils.waitForCondition(
      () =>
        !!document.querySelectorAll(
          "#thumbnailsView .thumbnail input[type=checkbox]"
        )[idx],
      "Checkbox must be present"
    );
    const checkbox = document.querySelectorAll(
      "#thumbnailsView .thumbnail input[type=checkbox]"
    )[idx];
    if (!checkbox.checked) {
      checkbox.click();
    }
    await ContentTaskUtils.waitForCondition(
      () => checkbox.checked,
      "Checkbox must be checked"
    );
  });
}

async function organizerKey(browser, key, ctrlKey = false) {
  await SpecialPowers.spawn(browser, [key, ctrlKey], function (k, ctrl) {
    const container = content.document.querySelector("#thumbnailsView");
    container.dispatchEvent(
      new content.KeyboardEvent("keydown", {
        key: k,
        ctrlKey: ctrl,
        bubbles: true,
        cancelable: true,
      })
    );
  });
  await TestUtils.waitForTick();
}

async function organizerAction(browser, selector) {
  await SpecialPowers.spawn(browser, [selector], function (sel) {
    content.document.querySelector(sel).click();
  });
  await TestUtils.waitForTick();
}

async function openOrganizePdf(browser, extraPrefs = []) {
  await SpecialPowers.pushPrefEnv({
    set: [["pdfjs.enableSplitMerge", true], ...extraPrefs],
  });
  await resetPdfJsTelemetry();
  await waitForPdfJSAllLayers(
    browser,
    TESTROOT + "file_pdfjs_numbered_pages.pdf",
    [
      [
        "annotationEditorLayer",
        "annotationLayer",
        "textLayer",
        "canvasWrapper",
      ],
      [
        "annotationEditorLayer",
        "annotationLayer",
        "textLayer",
        "canvasWrapper",
      ],
    ]
  );
  await click(browser, "#viewsManagerToggleButton");
  await waitForSelector(
    browser,
    "#thumbnailsView .thumbnail input[type=checkbox]"
  );
}

// Test page organization telemetry. The actions are performed in an order that
// avoids any undo, keeping the state machine simple:
//   export_selected (2 pages) → copy (paste mode) → paste (3 pages)
//   → delete (2 pages) → save → cut (1 page)
add_task(async function test_page_organization_telemetry() {
  makePDFJSHandler();

  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async function (browser) {
      await openOrganizePdf(browser);

      const waitForPagesEdited = () =>
        BrowserTestUtils.waitForContentEvent(
          browser,
          "pagesedited",
          false,
          null,
          true
        );

      // Test export_selected: select page 0 and click the export button.
      await selectPage(browser, 0);
      const saveExtractedPromise = BrowserTestUtils.waitForContentEvent(
        browser,
        "saveextractedpages",
        false,
        null,
        true
      );
      await organizerAction(browser, "#viewsManagerStatusActionExport");
      await saveExtractedPromise;
      await assertTelemetryMetric(
        Glean.pdfjsOrganize.action.export_selected,
        1,
        "export_selected counter should be 1"
      );

      // Test copy: Ctrl+C on the thumbnail container with page 0 selected.
      await selectPage(browser, 0);
      let pagesEditedPromise = waitForPagesEdited();
      await organizerKey(browser, "c", true);
      await pagesEditedPromise;
      await assertTelemetryMetric(
        Glean.pdfjsOrganize.action.copy,
        1,
        "copy counter should be 1"
      );

      // Test paste: click the paste button that appeared after copy.
      await waitForSelector(browser, ".thumbnailPasteButton");
      pagesEditedPromise = waitForPagesEdited();
      await organizerAction(browser, ".thumbnailPasteButton");
      await pagesEditedPromise;
      await assertTelemetryMetric(
        Glean.pdfjsOrganize.action.paste,
        1,
        "paste counter should be 1"
      );

      // There are now 3 pages. Test delete: Delete key with page 0 selected.
      await selectPage(browser, 0);
      pagesEditedPromise = waitForPagesEdited();
      await organizerKey(browser, "Delete");
      await pagesEditedPromise;
      await assertTelemetryMetric(
        Glean.pdfjsOrganize.action.delete,
        1,
        "delete counter should be 1"
      );

      // Test save: the PDF now has structural changes (paste + delete) so
      // downloadOrSave takes the page-organization save path.
      await SpecialPowers.spawn(browser, [], function () {
        content.wrappedJSObject.PDFViewerApplication.downloadOrSave();
      });
      await assertTelemetryMetric(
        Glean.pdfjsOrganize.action.save,
        1,
        "save counter should be 1"
      );

      // There are now 2 pages. Test cut: Ctrl+X with page 0 selected.
      await selectPage(browser, 0);
      pagesEditedPromise = waitForPagesEdited();
      await organizerKey(browser, "x", true);
      await pagesEditedPromise;
      await assertTelemetryMetric(
        Glean.pdfjsOrganize.action.cut,
        1,
        "cut counter should be 1"
      );

      await waitForPdfJSClose(browser);
      await SpecialPowers.popPrefEnv();
    }
  );
});

add_task(async function test_page_organization_merge_telemetry() {
  makePDFJSHandler();

  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async function (browser) {
      await openOrganizePdf(browser, [["pdfjs.enableMerge", true]]);

      await SpecialPowers.spawn(browser, [], function () {
        const obj = Cu.cloneInto(
          {
            source: null,
            details: {
              type: "pageOrganization",
              data: { action: "merge" },
            },
          },
          content.wrappedJSObject
        );
        content.wrappedJSObject.PDFViewerApplication.eventBus.dispatch(
          "reporttelemetry",
          obj
        );
      });
      await assertTelemetryMetric(
        Glean.pdfjsOrganize.action.merge,
        1,
        "merge counter should be 1"
      );

      await waitForPdfJSClose(browser);
      await SpecialPowers.popPrefEnv();
    }
  );
});
