/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const PDF_URL =
  "https://example.com/browser/toolkit/components/pdfjs/test/file_pdfjs_test.pdf";
const INDICATOR =
  "button[data-l10n-id='pdfjs-show-comment-button']:not(.hidden)";
const POPUP = "#commentPopup .commentPopupText";
const FIRST = "feature";

add_setup(async function () {
  makePDFJSHandler();
  await SpecialPowers.pushPrefEnv({
    set: [
      ["pdfjs.annotationEditorMode", 0],
      ["pdfjs.defaultZoomValue", "page-fit"],
      ["pdfjs.enableComment", true],
      ["pdfjs.enableHighlight", true],
      ["dom.disable_beforeunload", true],
    ],
  });
});

async function withDocument(url, task) {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async browser => {
      await waitForPdfJSAllLayers(browser, url, [
        [
          "annotationEditorLayer",
          "annotationLayer",
          "textLayer",
          "canvasWrapper",
        ],
      ]);
      try {
        // Use the same editor layer for new and reopened annotations.
        await enableEditor(browser, "Highlight", 1);
        await task(browser);
      } finally {
        await waitForPdfJSClose(browser);
      }
    }
  );
}

async function saveComment(browser, message, previous = "") {
  const input = "#commentManagerTextInput";
  await waitForSelector(browser, input);
  await SpecialPowers.spawn(
    browser,
    [input, previous, message],
    (selector, expected, text) => {
      const field = content.document.querySelector(selector);
      Assert.equal(
        field.value,
        expected,
        "The dialog contains the expected text"
      );
      // Select and replace in content so a delayed shortcut cannot select new text.
      field.focus();
      field.select();
      content.document.execCommand("insertText", false, text);
      Assert.equal(field.value, text, "The full comment is ready to save");
    }
  );
  await clickOn(browser, "#commentManagerSaveButton");
  await waitForEditors(browser, "#commentManagerDialog[open]", 0);
}

async function positions(browser, selector) {
  return SpecialPowers.spawn(browser, [selector], sel =>
    Array.from(content.document.querySelectorAll(sel), el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height, id: el.id };
    }).filter(box => box.width && box.height)
  );
}

async function waitForIndicators(browser, count) {
  await TestUtils.waitForCondition(
    async () => (await positions(browser, INDICATOR)).length === count,
    "Expected " + count + " visible comment indicators"
  );
}

async function addComment(browser, passage, message) {
  const count = await countElements(browser, ".highlightEditor");
  const { x, y, width, height } = await getSpanBox(browser, passage);
  await clickAt(browser, x + width / 2, y + height / 2, 2);
  await waitForEditors(browser, ".highlightEditor", count + 1);
  await clickOn(browser, "button.comment");
  await saveComment(browser, message);
  await escape(browser);
  await waitForIndicators(browser, count + 1);
}

async function openComment(browser, box, expected) {
  await clickAt(browser, box.x + box.width / 2, box.y + box.height / 2);
  await waitForSelector(browser, POPUP);
  const text = await SpecialPowers.spawn(
    browser,
    [POPUP],
    sel => content.document.querySelector(sel).textContent
  );
  Assert.equal(text, expected, "The paragraph opens the expected comment");
}

async function editFirstComment(browser) {
  await addComment(browser, FIRST, "Original");
  const highlights = await positions(browser, ".highlightEditor");
  Assert.greater(highlights.length, 0, "The original highlight is visible");
  const [first] = await positions(browser, INDICATOR);
  await openComment(browser, first, "Original");
  await clickOn(browser, "#commentPopup .commentPopupEdit");
  await saveComment(browser, "Edited", "Original");
  await TestUtils.waitForCondition(
    async () => !(await positions(browser, POPUP)).length,
    "Comment popup closed"
  );
  Assert.deepEqual(
    await positions(browser, ".highlightEditor"),
    highlights,
    "Editing leaves the highlight in place"
  );
  await openComment(browser, first, "Edited");
  await escape(browser);
}

async function deleteComment(browser, box, message) {
  const highlights = await positions(browser, ".highlightEditor");
  Assert.greater(highlights.length, 0, "The original highlight is visible");
  const count = (await positions(browser, INDICATOR)).length;
  await openComment(browser, box, message);
  // Activate the visible Delete button without scrolling the floating popup.
  await click(browser, "#commentPopup .commentPopupDelete");
  await waitForEditors(browser, ".highlightEditor " + INDICATOR, count - 1);
  await waitForIndicators(browser, count - 1);
  await TestUtils.waitForCondition(
    async () => !(await positions(browser, POPUP)).length,
    "Comment popup closed"
  );
  Assert.deepEqual(
    await positions(browser, ".highlightEditor"),
    highlights,
    "Deleting a comment preserves all highlights"
  );
}

add_task(async function test_edit_paragraph_comment() {
  await withDocument(PDF_URL, editFirstComment);
});

add_task(async function test_delete_paragraph_comment() {
  await withDocument(PDF_URL, async browser => {
    await addComment(browser, FIRST, "Remove");
    const [first] = await positions(browser, INDICATOR);
    await deleteComment(browser, first, "Remove");
  });
});

add_task(async function test_save_paragraph_comments() {
  const picker = SpecialPowers.MockFilePicker;
  const dir = createTemporarySaveDirectory("ParagraphComments");
  const file = dir.clone();
  file.append("comments.pdf");
  picker.init();
  picker.returnValue = picker.returnOK;
  picker.displayDirectory = dir;
  picker.setFiles([file]);
  registerCleanupFunction(async () => {
    picker.cleanup();
    await cleanupDownloads();
    dir.remove(true);
  });

  let before;
  await withDocument(PDF_URL, async browser => {
    await editFirstComment(browser);
    await addComment(browser, "This document aims", "Keep");
    await addComment(browser, "Generally", "Remove");
    const icons = await positions(browser, INDICATOR);
    await deleteComment(browser, icons.sort((a, b) => a.y - b.y)[2], "Remove");
    before = await positions(browser, INDICATOR);
    Assert.equal(
      before.length,
      2,
      "Only the edited and untouched comments remain"
    );
    const list = await Downloads.getList(Downloads.PUBLIC);
    await click(browser, "#downloadButton");
    await TestUtils.waitForCondition(
      async () =>
        (await list.getAll()).some(
          d => d.target.path === file.path && d.succeeded
        ),
      "Saved annotated PDF"
    );
    await closeDownloadPanel();
  });

  await withDocument(Services.io.newFileURI(file).spec, async browser => {
    await waitForIndicators(browser, 2);
    const after = await positions(browser, INDICATOR);
    // The passages are vertically separated. Annotation DOM order can change on save.
    before.sort((a, b) => a.y - b.y);
    after.sort((a, b) => a.y - b.y);
    for (const [i, message] of ["Edited", "Keep"].entries()) {
      for (const prop of ["x", "y", "width", "height"]) {
        Assert.lessOrEqual(
          Math.abs(before[i][prop] - after[i][prop]),
          2,
          "Saved indicator preserves " + prop
        );
      }
      await openComment(browser, after[i], message);
      await escape(browser);
    }
  });
});
