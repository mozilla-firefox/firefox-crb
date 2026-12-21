/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const PDF_URL =
  "https://example.com/browser/toolkit/components/pdfjs/test/file_pdfjs_numbered_pages.pdf";
const picker = SpecialPowers.MockFilePicker;
let saveDir;

add_setup(async function () {
  makePDFJSHandler();
  await SpecialPowers.pushPrefEnv({
    set: [
      ["pdfjs.enableSplitMerge", true],
      ["dom.disable_beforeunload", true],
    ],
  });
  saveDir = createTemporarySaveDirectory();
  picker.init();
  picker.returnValue = picker.returnOK;
  picker.displayDirectory = saveDir;
  registerCleanupFunction(async () => {
    picker.cleanup();
    await cleanupDownloads();
    saveDir.remove(true);
  });
});

async function withPDF(url, task) {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async browser => {
      await waitForPdfJS(browser, url);
      try {
        await task(browser);
      } finally {
        await waitForPdfJSClose(browser);
      }
    }
  );
}

async function dragPages(browser, selected, order) {
  await click(browser, "#viewsManagerToggleButton");
  await waitForSelector(
    browser,
    "#thumbnailsView .thumbnail .thumbnailImageContainer"
  );
  await SpecialPowers.spawn(
    browser,
    [selected, order],
    async (checked, expected) => {
      const { document } = content;
      const thumbnails = () =>
        Array.from(document.querySelectorAll("#thumbnailsView .thumbnail"));
      const original = thumbnails();
      const page = n => original[n - 1];
      const box = n => page(n).querySelector("input");
      const bounds = n =>
        page(n)
          .querySelector(".thumbnailImageContainer")
          .getBoundingClientRect();
      function hasBlue(value) {
        return Array.from(value.matchAll(/rgba?\((\d+), \d+, (\d+)/g)).some(
          ([, red, blue]) => Number(blue) > Number(red)
        );
      }
      function selectPages() {
        for (const n of checked) {
          if (!box(n).checked) {
            box(n).click();
          }
        }
        Assert.equal(
          document.querySelectorAll("#thumbnailsView input:checked").length,
          checked.length,
          "Only requested pages are selected"
        );
        for (const n of checked) {
          Assert.ok(box(n).checked, "Page " + n + " is selected");
        }
      }
      selectPages();
      if (checked.length === 1) {
        Assert.ok(
          hasBlue(content.getComputedStyle(box(1)).accentColor),
          "Blue checkbox accent"
        );
      }
      // Dragging an unchecked thumbnail should move only that page.
      const sources = checked.length ? checked : [1];
      const before = sources[0] === 2;
      const target = bounds(before ? 1 : 2);
      const rects = sources.map(bounds);
      const first = rects[0];
      const x = first.left + first.width / 2;
      const y = first.top + first.height / 2;
      // Keep the preview inside the sidebar when dropping before page one.
      const dropY = before
        ? target.top + target.height * 0.4
        : target.bottom + 15;
      const mouse = (type, pos) =>
        content.synthesizeMouseEvent(type, x, pos, {
          buttons: type === "mouseup" ? 0 : 1,
          inputSource: content.MouseEvent.MOZ_SOURCE_MOUSE,
          clickCount: 1,
        });
      mouse("mousedown", y);
      try {
        mouse("mousemove", y + 15);
        mouse("mousemove", dropY);
        await ContentTaskUtils.waitForCondition(
          () => document.querySelector(".dragMarker"),
          "Show the drop guide"
        );
        const marker = document.querySelector(".dragMarker");
        const style = content.getComputedStyle(marker);
        Assert.ok(
          hasBlue(style.borderTopColor) && parseFloat(style.borderTopWidth) > 0,
          "The guide has a blue border"
        );
        const top = marker.getBoundingClientRect().top;
        Assert.ok(
          before ? top < target.top : top > target.bottom,
          "Guide is on the drop side"
        );
        const placeholders = document.querySelectorAll(
          ".thumbnailImageContainer.placeholder"
        );
        Assert.equal(
          placeholders.length,
          sources.length,
          "One placeholder per dragged page"
        );
        for (const [i, el] of placeholders.entries()) {
          const rect = el.getBoundingClientRect();
          for (const prop of ["left", "top", "width", "height"]) {
            Assert.lessOrEqual(
              Math.abs(rect[prop] - rects[i][prop]),
              2,
              "Placeholder preserves " + prop
            );
          }
        }
        const preview = document.querySelector(".draggingThumbnail");
        Assert.ok(
          hasBlue(content.getComputedStyle(preview).boxShadow),
          "Drag preview is highlighted"
        );
        if (sources.length > 1) {
          Assert.equal(
            preview.dataset.multipleCount,
            "2",
            "Preview shows the group size"
          );
        }
      } finally {
        mouse("mouseup", dropY);
      }
      const pages = thumbnails();
      Assert.deepEqual(
        pages.map(el => original.indexOf(el) + 1),
        expected,
        "Pages moved in relative order"
      );
      Assert.ok(
        !document.querySelector(
          ".dragMarker, .thumbnailImageContainer.placeholder"
        ),
        "Drag feedback cleared"
      );
      if (sources.length > 1) {
        await ContentTaskUtils.waitForCondition(
          () => page(sources[0]).matches(":focus-within"),
          "First dragged page has focus"
        );
        selectPages();
      }
    }
  );
}

async function checkPages(browser, order) {
  await SpecialPowers.spawn(browser, [order], async expected => {
    const viewer = content.wrappedJSObject.PDFViewerApplication.pdfViewer;
    await ContentTaskUtils.waitForCondition(
      () => viewer.pagesCount === expected.length,
      "Expected page count"
    );
    for (const [i, number] of expected.entries()) {
      viewer.currentPageNumber = i + 1;
      const selector = '.page[data-page-number="' + (i + 1) + '"] .textLayer';
      await ContentTaskUtils.waitForCondition(
        () => content.document.querySelector(selector + " .endOfContent"),
        "Page rendered"
      );
      Assert.equal(
        content.document.querySelector(selector).textContent.trim(),
        String(number),
        "Content of page " + (i + 1)
      );
    }
  });
}

async function testDrag(selected, firstThree) {
  const order = [...firstThree, ...Array.from({ length: 14 }, (_, i) => i + 4)];
  let file;
  await withPDF(PDF_URL, async browser => {
    await dragPages(browser, selected, order);
    if (selected.length > 1) {
      await click(browser, "#viewsManagerStatusActionButton");
      await click(browser, "#viewsManagerStatusActionCopy");
      await click(
        browser,
        '.thumbnail[page-number="17"] > .thumbnailPasteButton[data-l10n-id="pdfjs-views-manager-paste-button-after"]'
      );
      order.push(...selected);
      await waitForSelector(
        browser,
        '.thumbnail[page-number="19"]',
        "Copied pages added",
        false
      );
    }
    await SpecialPowers.spawn(browser, [order.length], count => {
      const pages = content.document.querySelectorAll(
        "#thumbnailsView .thumbnail"
      );
      Assert.equal(pages.length, count, "Thumbnail count");
      pages.forEach((p, i) =>
        Assert.equal(
          p.getAttribute("page-number"),
          String(i + 1),
          "Consecutive page numbers"
        )
      );
    });
    if (selected.length > 1) {
      await checkPages(browser, order);
      file = saveDir.clone();
      file.append("pages-" + selected.join("-") + ".pdf");
      picker.setFiles([file]);
      const list = await Downloads.getList(Downloads.PUBLIC);
      await click(browser, "#downloadButton");
      await TestUtils.waitForCondition(
        async () =>
          (await list.getAll()).some(
            d => d.target.path === file.path && d.succeeded
          ),
        "Saved reordered PDF"
      );
      await closeDownloadPanel();
    }
  });
  if (file) {
    await withPDF(Services.io.newFileURI(file).spec, browser =>
      checkPages(browser, order)
    );
  }
}

add_task(async function dragUncheckedPage() {
  await testDrag([], [2, 1, 3]);
});
add_task(async function dragCheckedPage() {
  await testDrag([1], [2, 1, 3]);
});
add_task(async function dragConsecutivePages() {
  await testDrag([2, 3], [2, 3, 1]);
});
add_task(async function dragNonconsecutivePages() {
  await testDrag([1, 3], [2, 1, 3]);
});
