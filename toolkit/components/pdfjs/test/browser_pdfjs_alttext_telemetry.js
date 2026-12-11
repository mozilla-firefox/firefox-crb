/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const RELATIVE_DIR = "toolkit/components/pdfjs/test/";
const TESTROOT = "https://example.com/browser/" + RELATIVE_DIR;

Services.scriptloader.loadSubScript(
  "chrome://mochitests/content/browser/toolkit/content/tests/browser/common/mockTransfer.js",
  this
);

const MockFilePicker = SpecialPowers.MockFilePicker;
const file = new FileUtils.File(getTestFilePath("moz.png"));
const altTextPref = "pdfjs.enableAltText";
const guessAltTextPref = "pdfjs.enableGuessAltText";
const newFlowPref = "pdfjs.enableUpdatedAddImage";
const browserMLPref = "browser.ml.enable";
const altTextModelDownloadPref = "pdfjs.enableAltTextModelDownload";

add_setup(async function () {
  MockFilePicker.init();
  MockFilePicker.setFiles([file]);
  MockFilePicker.returnValue = MockFilePicker.returnOK;
  registerCleanupFunction(function () {
    MockFilePicker.cleanup();
  });
});

async function openAltTextPdf(browser) {
  makePDFJSHandler();
  await SpecialPowers.pushPrefEnv({
    set: [
      ["pdfjs.annotationEditorMode", 0],
      [altTextPref, true],
      [guessAltTextPref, true],
      [newFlowPref, true],
      [browserMLPref, true],
      [altTextModelDownloadPref, true],
    ],
  });

  await resetPdfJsTelemetry();

  // check that PDF is opened with internal viewer
  await waitForPdfJSAllLayers(browser, TESTROOT + "file_empty_test.pdf", [
    ["annotationEditorLayer", "annotationLayer", "textLayer", "canvasWrapper"],
  ]);
}

async function waitForGeneratedAltText(browser) {
  await SpecialPowers.spawn(browser, [], async () => {
    const { ContentTaskUtils } = ChromeUtils.importESModule(
      "resource://testing-common/ContentTaskUtils.sys.mjs"
    );
    await ContentTaskUtils.waitForCondition(
      () =>
        !!content.document.querySelector("#newAltTextDescriptionTextarea")
          ?.value,
      "The generated alt text is displayed"
    );
  });
}

// Test telemetry for new alt-text flow.

add_task(async function test_telemetry_new_alt_text_settings() {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async function (browser) {
      await openAltTextPdf(browser);

      await assertTelemetryMetric(
        Glean.pdfjsImage.altTextEdit.ai_generation,
        true,
        "Should have ai_generation enabled"
      );

      await assertTelemetryMetric(
        Glean.pdfjsImage.altTextEdit.ask_to_edit,
        true,
        "Should have ask_to_edit enabled"
      );

      // We test the telemetry for the settings dialog.
      await clickOn(browser, "#secondaryToolbarToggle");

      await clickOn(browser, "#imageAltTextSettings");
      await testTelemetryEventExtra(Glean.pdfjsImageAltText.settingsDisplayed, [
        {},
      ]);

      await waitForSelector(browser, "#altTextSettingsDialog");

      for (const [id, record] of [
        [
          "createModelButton",
          Glean.pdfjsImageAltText.settingsAiGenerationCheck,
        ],
        [
          "showAltTextDialogButton",
          Glean.pdfjsImageAltText.settingsEditAltTextCheck,
        ],
      ]) {
        await clickOn(browser, `#${id}`);
        await testTelemetryEventExtra(record, [{ status: "false" }]);
        await clickOn(browser, `#${id}`);
        await testTelemetryEventExtra(record, [
          { status: "false" },
          { status: "true" },
        ]);
      }

      await SpecialPowers.spawn(browser, [], async () => {
        const a = content.document.querySelector("#altTextSettingsLearnMore");
        a.href = "#";
        a.target = "";
      });
      await clickOn(browser, `#altTextSettingsLearnMore`);
      await testTelemetryEventExtra(Glean.pdfjsImageAltText.info, [
        { topic: "ai_generation" },
      ]);

      await resetPdfJsTelemetry();
      await clickOn(browser, "#createModelButton");
      await testTelemetryEventExtra(Glean.pdfjsImageAltText.modelDeleted, [{}]);

      await clickOn(browser, "#createModelButton");
      await testTelemetryEventExtra(
        Glean.pdfjsImageAltText.modelDownloadStart,
        [{}]
      );
      await testTelemetryEventExtra(
        Glean.pdfjsImageAltText.modelDownloadComplete,
        [{}]
      );

      await clickOn(browser, "#altTextSettingsCloseButton");

      await waitForPdfJSClose(browser);
      await SpecialPowers.popPrefEnv();
    }
  );
});

add_task(async function test_telemetry_new_alt_text_dialog() {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async function (browser) {
      await openAltTextPdf(browser);

      await enableEditor(browser, "Stamp", 0);
      await testTelemetryEventExtra(Glean.pdfjsImage.iconClick, [{}]);

      // We test the telemetry for the alt-text dialog.

      await clickOn(browser, `#editorStampAddImage`);
      await testTelemetryEventExtra(Glean.pdfjsImage.addImageClick, [{}]);

      await testTelemetryEventExtra(Glean.pdfjsImage.imageSelected, [
        { alt_text_modal: "true" },
      ]);

      const values = await waitForTelemetryMetric(
        Glean.pdfjsImageAltText.modelResult,
        "Should record the model result"
      );
      Assert.equal(values.length, 1, "Should have 1 model result");
      const extra = values[0].extra;
      Assert.greater(Number(extra.time), 0, "time must be a positive number");
      Assert.ok(!!extra.length, "length must be a positive number");

      await waitForSelector(browser, "#newAltTextDialog");

      await SpecialPowers.spawn(browser, [], async () => {
        const a = content.document.querySelector("#newAltTextLearnMore");
        a.href = "#";
        a.target = "";
      });
      await clickOn(browser, `#newAltTextLearnMore`);
      await testTelemetryEventExtra(Glean.pdfjsImageAltText.info, [
        { topic: "alt_text" },
      ]);

      await waitForGeneratedAltText(browser);

      await clickOn(browser, `#newAltTextSave`);
      await testTelemetryEventExtra(Glean.pdfjsImage.imageAdded, [
        {
          alt_text_modal: "true",
          alt_text_type: "present",
        },
      ]);
      await testTelemetryEventExtra(Glean.pdfjsImageAltText.save, [
        {
          alt_text_type: "present",
          flow: "image_add",
        },
      ]);
      await testTelemetryEventExtra(
        Glean.pdfjsImageAltText.imageStatusLabelDisplayed,
        [
          {
            label: "added",
          },
        ]
      );

      await clickOn(browser, ".altText.new");
      await testTelemetryEventExtra(
        Glean.pdfjsImageAltText.imageStatusLabelClicked,
        [
          {
            label: "added",
          },
        ]
      );

      await SpecialPowers.spawn(browser, [], async () => {
        const textarea = content.document.querySelector(
          "#newAltTextDescriptionTextarea"
        );
        textarea.value = "Hello Pdf.js World";
      });

      await clickOn(browser, "#newAltTextSave");
      await testTelemetryEventExtra(
        Glean.pdfjsImageAltText.imageStatusLabelDisplayed,
        [
          {
            label: "added",
          },
          {
            label: "added",
          },
        ]
      );
      await testTelemetryEventExtra(Glean.pdfjsImageAltText.userEdit, [
        { total_words: 2, words_removed: 2, words_added: 4 },
      ]);

      // Edit again in order to delete the alt text.
      await clickOn(browser, ".altText.new");
      await SpecialPowers.spawn(browser, [], async () => {
        const textarea = content.document.querySelector(
          "#newAltTextDescriptionTextarea"
        );
        textarea.value = "";
      });

      await clickOn(browser, "#newAltTextSave");
      await testTelemetryEventExtra(
        Glean.pdfjsImageAltText.imageStatusLabelDisplayed,
        [
          { label: "added" },
          { label: "added" },
          {
            label: "missing",
          },
        ]
      );

      // Remove the image.
      await clickOn(browser, ".deleteButton");

      await clickOn(browser, `#editorStampAddImage`);

      await waitForGeneratedAltText(browser);
      await resetPdfJsTelemetry();

      await clickOn(browser, "#newAltTextNotNow");
      await testTelemetryEventExtra(
        Glean.pdfjsImageAltText.imageStatusLabelDisplayed,
        [
          {
            label: "review",
          },
        ]
      );
      await testTelemetryEventExtra(Glean.pdfjsImageAltText.dismiss, [
        {
          alt_text_type: "present",
          flow: "image_add",
        },
      ]);

      await waitForPdfJSClose(browser);
      await SpecialPowers.popPrefEnv();
    }
  );
});

add_task(async function test_telemetry_new_alt_text_count() {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:blank" },
    async function (browser) {
      await openAltTextPdf(browser);

      await enableEditor(browser, "Stamp", 0);
      await clickOn(browser, `#editorStampAddImage`);

      await waitForGeneratedAltText(browser);
      await resetPdfJsTelemetry();

      await clickOn(browser, "#newAltTextCreateAutomaticallyButton");

      await assertTelemetryMetric(
        Glean.pdfjsImage.altTextEdit.ai_generation,
        false,
        "Should have ai_generation disabled"
      );

      await testTelemetryEventExtra(Glean.pdfjsImageAltText.aiGenerationCheck, [
        { status: "false" },
      ]);

      await clickOn(browser, "#newAltTextNotNow");

      // Delete the editor and create a new one but without AI.
      await clickOn(browser, ".deleteButton");
      await resetPdfJsTelemetry();

      for (const string of ["Hello", "", "World", "", ""]) {
        info("Adding image with alt text: " + (string || "(empty)"));
        await clickOn(browser, `#editorStampAddImage`);
        await waitForSelector(browser, "#newAltTextDescriptionTextarea");
        await SpecialPowers.spawn(browser, [string], async text => {
          content.document.querySelector(
            "#newAltTextDescriptionTextarea"
          ).value = text;
        });
        await clickOn(browser, `#newAltTextSave`);
      }

      await clickOn(browser, "#printButton");

      await waitForPreviewVisible();
      await hitKey(browser, "VK_ESCAPE");

      await assertTelemetryMetric(
        Glean.pdfjsImage.added.with_alt_text,
        2,
        "Should have 2 images with alt text"
      );

      await assertTelemetryMetric(
        Glean.pdfjsImage.added.with_no_alt_text,
        3,
        "Should have 3 images without alt text"
      );

      await waitForPdfJSClose(browser);
      await SpecialPowers.popPrefEnv();
    }
  );
});
