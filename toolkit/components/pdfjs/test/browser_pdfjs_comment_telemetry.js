/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const RELATIVE_DIR = "toolkit/components/pdfjs/test/";
const TESTROOT = "https://example.com/browser/" + RELATIVE_DIR;

const commentPref = "pdfjs.enableComment";
const highlightPref = "pdfjs.enableHighlight";

async function enableComment(browser) {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["pdfjs.annotationEditorMode", 0],
      ["pdfjs.defaultZoomValue", "page-fit"],
      [commentPref, true],
      [highlightPref, true],
    ],
  });

  await resetPdfJsTelemetry();

  await waitForPdfJSAllLayers(browser, TESTROOT + "file_pdfjs_test.pdf", [
    ["annotationEditorLayer", "annotationLayer", "textLayer", "canvasWrapper"],
  ]);
}

// Test telemetry for comment flow.

add_task(async function test_telemetry_no_comment() {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async function (browser) {
      await enableComment(browser);

      await clickOn(browser, "#editorCommentButton");
      await waitForSelector(browser, "#editorCommentsSidebar");

      await testTelemetryEventExtra(Glean.pdfjsComment.sidebar, [
        {
          comments_count: "0",
        },
      ]);

      await waitForPdfJSClose(browser);
      await SpecialPowers.popPrefEnv();
    }
  );
});

add_task(async function test_telemetry_one_comment() {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async function (browser) {
      await enableComment(browser);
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

      await clickOn(browser, "#editorCommentButton");
      await waitForSelector(browser, "#editorCommentsSidebar");

      await testTelemetryEventExtra(Glean.pdfjsComment.sidebar, [
        {
          comments_count: "1",
        },
      ]);

      await clickOn(browser, "#editorCommentsSidebarList li:first-child");
      await clickOn(browser, "button.commentPopupDelete");
      await assertTelemetryMetric(
        Glean.pdfjsComment.edit.deleted,
        1,
        "Should have a deleted comment"
      );

      await waitForPdfJSClose(browser);
      await SpecialPowers.popPrefEnv();
    }
  );
});
