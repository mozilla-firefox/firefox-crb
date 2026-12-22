/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const PDF_URL =
  "https://example.com/browser/toolkit/components/pdfjs/test/file_pdfjs_test.pdf";
const DRAWING = ".canvasWrapper svg.draw path:not([d=''])";

add_setup(async function () {
  makePDFJSHandler();
  await SpecialPowers.pushPrefEnv({ set: [["pdfjs.annotationEditorMode", 0]] });
  if (Cc["@mozilla.org/gfx/info;1"].getService(Ci.nsIGfxInfo).isHeadless) {
    await SpecialPowers.pushPrefEnv({
      set: [["widget.clipboard.use-cached-data.enabled", true]],
    });
  }
});

async function drawAndSelect(browser) {
  await enableEditor(browser, "Ink", 1);
  await waitForHitTestableContent(browser);
  const point = await SpecialPowers.spawn(browser, [], () => {
    const rect = content.document
      .querySelector(".annotationEditorLayer")
      .getBoundingClientRect();
    return { x: rect.left + 150, y: rect.top + 120 };
  });
  const { x, y } = point;
  const mouse = (type, dx, dy) =>
    BrowserTestUtils.synthesizeMouseAtPoint(
      x + dx,
      y + dy,
      { type, buttons: type === "mouseup" ? 0 : 1 },
      browser
    );
  await mouse("mousedown", 0, 0);
  try {
    await mouse("mousemove", 30, 35);
    await mouse("mousemove", 65, 5);
  } finally {
    await mouse("mouseup", 65, 5);
  }
  await escape(browser);
  await waitForEditors(browser, DRAWING, 1);
  await clickOn(browser, ".inkEditor");
  await waitForSelector(browser, ".inkEditor.selectedEditor");
  return { x: x + 160, y: y + 100, width: 1, height: 1 };
}

async function testClipboard(useMenu) {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async browser => {
      await waitForPdfJSAllLayers(browser, PDF_URL, [
        [
          "annotationEditorLayer",
          "annotationLayer",
          "textLayer",
          "canvasWrapper",
        ],
        ["annotationEditorLayer", "textLayer", "canvasWrapper"],
      ]);
      try {
        const blankArea = await drawAndSelect(browser);
        async function getDrawings() {
          return SpecialPowers.spawn(browser, [], () =>
            Array.from(
              content.document.querySelectorAll(".inkEditor"),
              editor => {
                const { x, y, width, height } = editor.getBoundingClientRect();
                return { x, y, width, height };
              }
            )
          );
        }
        const [original] = await getDrawings();
        Assert.ok(
          original.width > 0 && original.height > 0,
          "The original drawing has visible dimensions"
        );
        async function command(action, key) {
          info("Drawing clipboard action: " + action);
          if (!useMenu) {
            EventUtils.synthesizeKey(key, { accelKey: true });
            return;
          }
          const box =
            action === "paste"
              ? blankArea
              : await SpecialPowers.spawn(browser, [], () => {
                  const { x, y, width, height } = content.document
                    .querySelector(".inkEditor.selectedEditor")
                    .getBoundingClientRect();
                  return { x, y, width, height };
                });
          const id = "context-pdfjs-" + action;
          const items = await openContextMenuAndGetItems(browser, box, [id]);
          await clickOnItem(browser, items, id);
        }
        async function checkDrawings(count) {
          await waitForEditors(browser, DRAWING, count);
          const drawings = await getDrawings();
          Assert.equal(
            drawings.length,
            count,
            "Expected number of ink editors"
          );
          Assert.deepEqual(
            drawings[0],
            original,
            "The original drawing stays in place"
          );
          // Allow for rounding when PDF.js positions the pasted editor.
          if (count === 2) {
            for (const dimension of ["width", "height"]) {
              Assert.lessOrEqual(
                Math.abs(drawings[1][dimension] - original[dimension]),
                2,
                "Pasted drawing preserves " + dimension
              );
            }
          }
        }
        await command("copy", "c");
        await command("paste", "v");
        await checkDrawings(2);
        await command("cut", "x");
        await checkDrawings(1);
        await command("paste", "v");
        await checkDrawings(2);
      } finally {
        await waitForPdfJSClose(browser);
      }
    }
  );
}

add_task(async function test_drawing_keyboard() {
  await testClipboard(false);
});

add_task(async function test_drawing_context_menu() {
  await testClipboard(true);
});
