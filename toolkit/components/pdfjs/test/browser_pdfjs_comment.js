/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const RELATIVE_DIR = "toolkit/components/pdfjs/test/";
const TESTROOT = "https://example.com/browser/" + RELATIVE_DIR;
const pdfUrl = TESTROOT + "file_pdfjs_test.pdf";

// Test the learn more URL when the pdf doesn't contain any comments.
add_task(async function test_learn_more_url() {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async function (browser) {
      await SpecialPowers.pushPrefEnv({
        set: [["pdfjs.enableComment", true]],
      });

      await waitForPdfJSAllLayers(browser, pdfUrl, [
        [
          "annotationEditorLayer",
          "annotationLayer",
          "textLayer",
          "canvasWrapper",
        ],
      ]);

      await clickOn(browser, "#editorCommentButton");
      await waitForSelector(browser, ".noComments a");

      const href = await SpecialPowers.spawn(
        browser,
        [],
        () => content.document.querySelector(".noComments a")?.href ?? ""
      );

      Assert.ok(
        href.includes("https://support.mozilla.org/"),
        "We've a SUMO link"
      );
      Assert.ok(!href.includes("%LOCALE%"), "%LOCALE% has been replaced");

      await SpecialPowers.popPrefEnv();

      await waitForPdfJSClose(browser);
    }
  );
});

async function getHighlightBounds(browser) {
  return SpecialPowers.spawn(browser, [], () => {
    const { x, y, width, height } = content.document
      .querySelector(".highlightEditor")
      .getBoundingClientRect();
    return { x, y, width, height };
  });
}

async function testHighlightComment({ existingHighlight }) {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["pdfjs.annotationEditorMode", 0],
      ["pdfjs.defaultZoomValue", "page-fit"],
      ["pdfjs.enableComment", true],
      ["pdfjs.enableHighlight", true],
    ],
  });
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async browser => {
      await waitForPdfJSAllLayers(browser, pdfUrl, [
        [
          "annotationEditorLayer",
          "annotationLayer",
          "textLayer",
          "canvasWrapper",
        ],
      ]);
      try {
        if (existingHighlight) {
          await enableEditor(browser, "Highlight", 1);
        }
        const { x, y, width, height } = await getSpanBox(
          browser,
          "In production"
        );
        await clickAt(browser, x + 0.75 * width, y + 0.5 * height, 2);

        if (!existingHighlight) {
          const button = "button[data-l10n-id='pdfjs-comment-floating-button']";
          await waitForSelector(browser, button);
          Assert.equal(
            await countElements(browser, ".highlightEditor"),
            0,
            "Selecting text alone creates no highlight"
          );
          await clickOn(browser, button);
        }
        await waitForEditors(browser, ".highlightEditor", 1);
        const bounds = await getHighlightBounds(browser);
        if (existingHighlight) {
          await clickOn(browser, "button.comment");
        }

        await waitForSelector(browser, "#commentManagerDialog");
        const input = "#commentManagerTextInput";
        const value = await SpecialPowers.spawn(
          browser,
          [input],
          selector => content.document.querySelector(selector).value
        );
        Assert.equal(value, "", "The new comment starts empty");
        const message = "Check this word";
        await clickOn(browser, input);
        await write(browser, message);
        await clickOn(browser, "#commentManagerSaveButton");

        const indicator =
          ".highlightEditor button[data-l10n-id='pdfjs-show-comment-button']";
        await waitForSelector(browser, indicator);
        Assert.equal(
          await countElements(browser, "#commentManagerDialog[open]"),
          0,
          "Saving closes the comment dialog"
        );
        Assert.equal(
          await countElements(browser, ".highlightEditor"),
          1,
          "Saving the comment leaves exactly one highlight"
        );
        Assert.deepEqual(
          await getHighlightBounds(browser),
          bounds,
          "The highlight stays on the selected word"
        );

        await clickOn(browser, indicator);
        const popup = "#commentPopup .commentPopupText";
        await waitForSelector(browser, popup);
        const text = await SpecialPowers.spawn(
          browser,
          [popup],
          selector => content.document.querySelector(selector).textContent
        );
        Assert.equal(text, message, "The highlight opens the saved comment");
      } finally {
        await waitForPdfJSClose(browser);
      }
    }
  );
  await SpecialPowers.popPrefEnv();
}

add_task(async function test_comment_from_selection() {
  await testHighlightComment({ existingHighlight: false });
});

add_task(async function test_comment_on_existing_highlight() {
  await testHighlightComment({ existingHighlight: true });
});
