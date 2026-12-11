/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const RELATIVE_DIR = "toolkit/components/pdfjs/test/";
const TESTROOT = "https://example.com/browser/" + RELATIVE_DIR;

const PDF_OPTIONS = {
  url: TESTROOT + "file_pdfjs_test.pdf",
  prefs: [
    ["pdfjs.annotationEditorMode", 0],
    ["pdfjs.defaultZoomValue", "page-fit"],
    ["pdfjs.enableComment", true],
    ["pdfjs.enableHighlight", true],
  ],
  layers: [PDF_EDITOR_LAYERS],
};

async function checkCommentSidebar(browser, count) {
  await clickOn(browser, "#editorCommentButton");
  await waitForSelector(browser, "#editorCommentsSidebar");
  await assertTelemetryEvents(Glean.pdfjsComment.sidebar, [
    { comments_count: String(count) },
  ]);
}

// Test telemetry for comment flow.

add_task(async function test_telemetry_no_comment() {
  await withPdfJsTelemetryTab(PDF_OPTIONS, async browser => {
    await checkCommentSidebar(browser, 0);
  });
});

add_task(async function test_telemetry_one_comment() {
  await withPdfJsTelemetryTab(PDF_OPTIONS, async browser => {
    await enableEditor(browser, "Highlight", 1);

    const spanBox = await getSpanBox(browser, "In production");
    await clickAt(
      browser,
      spanBox.x + 0.75 * spanBox.width,
      spanBox.y + 0.5 * spanBox.height,
      2
    );
    await waitForEditors(browser, ".highlightEditor", 1);
    await clickOn(browser, "button.comment");
    await waitForSelector(browser, "#commentManagerDialog");

    await clickOn(browser, "#commentManagerTextInput");
    await write(browser, "Hello Pdf.js World");

    await clickOn(browser, "#commentManagerSaveButton");
    await assertTelemetryMetric(
      Glean.pdfjsComment.edit.edited,
      1,
      "Should have a comment"
    );

    await checkCommentSidebar(browser, 1);

    await clickOn(browser, "#editorCommentsSidebarList li:first-child");
    await clickOn(browser, "button.commentPopupDelete");
    await assertTelemetryMetric(
      Glean.pdfjsComment.edit.deleted,
      1,
      "Should have a deleted comment"
    );
  });
});
