/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const RELATIVE_DIR = "toolkit/components/pdfjs/test/";
const TESTROOT = "http://example.com/browser/" + RELATIVE_DIR;

async function checkFormState(formsEnabled) {
  ok(
    content.document.querySelector("div#viewer"),
    "document content has viewer UI"
  );

  let formInput = content.document.querySelector("#viewerContainer input");

  if (formsEnabled) {
    ok(formInput, "Form input available");
  } else {
    ok(!formInput, "Form input not available");
  }
}

add_task(async function test_defaults() {
  // Ensure the default preference is set to the expected value.
  let defaultBranch = Services.prefs.getDefaultBranch("pdfjs.");
  let prefType = defaultBranch.getPrefType("annotationMode");
  let renderForms = Services.prefs.getIntPref("pdfjs.annotationMode") === 2;

  is(
    prefType,
    Ci.nsIPrefBranch.PREF_INT,
    "The form pref is defined by default"
  );

  ok(renderForms, "Forms are enabled");

  // Test that the forms state matches the pref.
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async function (browser) {
      await waitForPdfJSAnnotationLayer(
        browser,
        TESTROOT + "file_pdfjs_form.pdf"
      );

      await SpecialPowers.spawn(browser, [true], checkFormState);
      await waitForPdfJSClose(browser);
    }
  );
});

// Test disabling forms with pref.
add_task(async function test_disabling() {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async function (browser) {
      // First, make sure they are enabled.
      await SpecialPowers.pushPrefEnv({
        set: [["pdfjs.annotationMode", 2]],
      });
      await waitForPdfJSAnnotationLayer(
        browser,
        TESTROOT + "file_pdfjs_form.pdf"
      );
      await SpecialPowers.spawn(
        browser,
        [true /* formsEnabled */],
        checkFormState
      );
      // Now disable the forms.
      await SpecialPowers.pushPrefEnv({
        set: [["pdfjs.annotationMode", 1]],
      });
      await waitForPdfJSAnnotationLayer(
        browser,
        TESTROOT + "file_pdfjs_form.pdf"
      );
      await SpecialPowers.spawn(
        browser,
        [false /* formsEnabled */],
        checkFormState
      );
      await waitForPdfJSClose(browser);
      await SpecialPowers.popPrefEnv();
    }
  );
});

add_task(async function test_form_values_after_zoom() {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async browser => {
      await waitForPdfJSAnnotationLayer(
        browser,
        TESTROOT + "file_pdfjs_form_zoom.pdf#zoom=100"
      );
      try {
        await SpecialPowers.spawn(browser, [], async () => {
          const { document } = content;
          const field = selector =>
            document.querySelector(`.annotationLayer ${selector}`);
          const name = field("input[name=name]");
          name.focus();
          name.value = "John Doe";
          name.dispatchEvent(new content.Event("input", { bubbles: true }));
          field("input[name=subscribe]").click();
          field("input[name=contact]:not(:checked)").click();
          const color = field("select[name=color]");
          color.value = "Green";
          color.dispatchEvent(new content.Event("input", { bubbles: true }));

          function checkValues() {
            Assert.equal(
              field("input[name=name]").value,
              "John Doe",
              "Text is retained"
            );
            Assert.ok(
              field("input[name=subscribe]").checked,
              "Checkbox stays checked"
            );
            Assert.equal(
              document.querySelectorAll(
                ".annotationLayer input[name=contact]"
              )[1].checked,
              true,
              "Phone stays selected"
            );
            Assert.equal(
              field("select[name=color]").value,
              "Green",
              "Dropdown keeps its selection"
            );
          }
          checkValues();
          const viewer = content.wrappedJSObject.PDFViewerApplication.pdfViewer;
          for (const button of [
            "zoomInButton",
            "zoomOutButton",
            "zoomOutButton",
          ]) {
            const before = viewer.currentScale;
            const rendered = ContentTaskUtils.waitForEvent(
              document,
              "annotationlayerrendered",
              true,
              null,
              true
            );
            document.getElementById(button).click();
            await rendered;
            if (button === "zoomInButton") {
              Assert.greater(viewer.currentScale, before, "Zoom increased");
            } else {
              Assert.less(viewer.currentScale, before, "Zoom decreased");
            }
            checkValues();
          }
        });
      } finally {
        await waitForPdfJSClose(browser);
      }
    }
  );
});
