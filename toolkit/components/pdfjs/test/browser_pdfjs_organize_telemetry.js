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

const PDF_OPTIONS = {
  url: TESTROOT + "file_pdfjs_numbered_pages.pdf",
  prefs: [["pdfjs.enableSplitMerge", true]],
  layers: [PDF_EDITOR_LAYERS, PDF_EDITOR_LAYERS],
};

add_setup(function () {
  makePDFJSHandler();
  const save = sinon.stub(PdfJsParent.prototype, "_saveURL");
  registerCleanupFunction(() => save.restore());
});

async function selectPage(browser, index) {
  await SpecialPowers.spawn(browser, [index], async function (idx) {
    const { ContentTaskUtils } = ChromeUtils.importESModule(
      "resource://testing-common/ContentTaskUtils.sys.mjs"
    );
    const { document } = content;
    const checkbox = await ContentTaskUtils.waitForCondition(
      () =>
        document.querySelectorAll(
          "#thumbnailsView .thumbnail input[type=checkbox]"
        )[idx],
      "Checkbox must be present"
    );
    if (!checkbox.checked) {
      checkbox.click();
    }
    await ContentTaskUtils.waitForCondition(
      () => checkbox.checked,
      "Checkbox must be checked"
    );
  });
}

function organizerKey(browser, key, ctrlKey = false) {
  return SpecialPowers.spawn(browser, [key, ctrlKey], function (k, ctrl) {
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
}

// Test page organization telemetry. The actions are performed in an order that
// avoids any undo, keeping the state machine simple:
//   export_selected (2 pages) → copy (paste mode) → paste (3 pages)
//   → delete (2 pages) → save → cut (1 page)
add_task(async function test_page_organization_telemetry() {
  await withPdfJsTelemetryTab(PDF_OPTIONS, async browser => {
    await click(browser, "#viewsManagerToggleButton");

    async function checkAction(action, perform, event = "pagesedited") {
      await Promise.all([
        BrowserTestUtils.waitForContentEvent(browser, event, false, null, true),
        perform(),
      ]);
      await assertTelemetryMetric(
        Glean.pdfjsOrganize.action[action],
        1,
        `Should count the ${action} action`
      );
    }

    // Test export_selected: select page 0 and click the export button.
    await selectPage(browser, 0);
    await click(browser, "#viewsManagerStatusActionButton");
    await checkAction(
      "export_selected",
      () => click(browser, "#viewsManagerStatusActionExport"),
      "saveextractedpages"
    );

    // Test copy: Ctrl+C on the thumbnail container with page 0 selected.
    await selectPage(browser, 0);
    await checkAction("copy", () => organizerKey(browser, "c", true));

    // Test paste: click the paste button that appeared after copy.
    await checkAction("paste", () => click(browser, ".thumbnailPasteButton"));

    // There are now 3 pages. Test delete: Delete key with page 0 selected.
    await selectPage(browser, 0);
    await checkAction("delete", () => organizerKey(browser, "Delete"));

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
    await checkAction("cut", () => organizerKey(browser, "x", true));
  });
});

add_task(async function test_page_organization_merge_telemetry() {
  await withPdfJsTelemetryTab(PDF_OPTIONS, async browser => {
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
  });
});
