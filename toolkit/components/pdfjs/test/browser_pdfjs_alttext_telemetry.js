/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const RELATIVE_DIR = "toolkit/components/pdfjs/test/";
const TESTROOT = "https://example.com/browser/" + RELATIVE_DIR;

const PDF_OPTIONS = {
  url: TESTROOT + "file_empty_test.pdf",
  prefs: [
    ["pdfjs.annotationEditorMode", 0],
    ["pdfjs.enableAltText", true],
    ["pdfjs.enableGuessAltText", true],
    ["pdfjs.enableNewAltTextWhenAddingImage", true],
    ["pdfjs.enableUpdatedAddImage", true],
    ["browser.ml.enable", true],
    ["pdfjs.enableAltTextModelDownload", true],
  ],
  layers: [PDF_EDITOR_LAYERS],
};

add_setup(function () {
  makePDFJSHandler();
  mockPdfJsFilePicker("moz.png");
});

async function clickLearnMore(browser, selector) {
  await SpecialPowers.spawn(browser, [selector], sel => {
    const link = content.document.querySelector(sel);
    link.href = "#";
    link.target = "";
  });
  await clickOn(browser, selector);
}

function setAltText(browser, value) {
  return SpecialPowers.spawn(browser, [value], text => {
    content.document.querySelector("#newAltTextDescriptionTextarea").value =
      text;
  });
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
  await withPdfJsTelemetryTab(PDF_OPTIONS, async browser => {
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
    await assertTelemetryEvents(Glean.pdfjsImageAltText.settingsDisplayed, [
      {},
    ]);

    await waitForSelector(browser, "#altTextSettingsDialog");

    const {
      settingsAiGenerationCheck,
      settingsEditAltTextCheck,
      modelDeleted,
      modelDownloadStart,
      modelDownloadComplete,
    } = Glean.pdfjsImageAltText;
    await clickOn(browser, "#createModelButton");
    await assertTelemetryEvents(settingsAiGenerationCheck, [
      { status: "false" },
    ]);
    await assertTelemetryEvents(modelDeleted, [{}]);

    await clickOn(browser, "#createModelButton");
    await assertTelemetryEvents(settingsAiGenerationCheck, [
      { status: "false" },
      { status: "true" },
    ]);
    await assertTelemetryEvents(modelDownloadStart, [{}]);
    await assertTelemetryEvents(modelDownloadComplete, [{}]);

    await clickOn(browser, "#showAltTextDialogButton");
    await assertTelemetryEvents(settingsEditAltTextCheck, [
      { status: "false" },
    ]);
    await clickOn(browser, "#showAltTextDialogButton");
    await assertTelemetryEvents(settingsEditAltTextCheck, [
      { status: "false" },
      { status: "true" },
    ]);

    await clickLearnMore(browser, "#altTextSettingsLearnMore");
    await assertTelemetryEvents(Glean.pdfjsImageAltText.info, [
      { topic: "ai_generation" },
    ]);

    await clickOn(browser, "#altTextSettingsCloseButton");
  });
});

add_task(async function test_telemetry_new_alt_text_dialog() {
  await withPdfJsTelemetryTab(PDF_OPTIONS, async browser => {
    await enableEditor(browser, "Stamp", 0);
    await assertTelemetryEvents(Glean.pdfjsImage.iconClick, [{}]);

    // We test the telemetry for the alt-text dialog.

    await clickOn(browser, `#editorStampAddImage`);
    await assertTelemetryEvents(Glean.pdfjsImage.addImageClick, [{}]);

    await assertTelemetryEvents(Glean.pdfjsImage.imageSelected, [
      { alt_text_modal: "true" },
    ]);

    const values = await waitForTelemetryMetric(
      Glean.pdfjsImageAltText.modelResult,
      "Should record the model result"
    );
    Assert.equal(values?.length, 1, "Should have 1 model result");
    const extra = values[0].extra;
    Assert.greater(Number(extra.time), 0, "time must be a positive number");
    Assert.greater(Number(extra.length), 0, "length must be a positive number");

    await waitForSelector(browser, "#newAltTextDialog");

    await clickLearnMore(browser, "#newAltTextLearnMore");
    await assertTelemetryEvents(Glean.pdfjsImageAltText.info, [
      { topic: "alt_text" },
    ]);

    await waitForGeneratedAltText(browser);

    await clickOn(browser, `#newAltTextSave`);
    await assertTelemetryEvents(Glean.pdfjsImage.imageAdded, [
      {
        alt_text_modal: "true",
        alt_text_type: "present",
      },
    ]);
    await assertTelemetryEvents(Glean.pdfjsImageAltText.save, [
      {
        alt_text_type: "present",
        flow: "image_add",
      },
    ]);
    await assertTelemetryEvents(
      Glean.pdfjsImageAltText.imageStatusLabelDisplayed,
      [
        {
          label: "added",
        },
      ]
    );

    await clickOn(browser, ".altText.new");
    await assertTelemetryEvents(
      Glean.pdfjsImageAltText.imageStatusLabelClicked,
      [
        {
          label: "added",
        },
      ]
    );

    await setAltText(browser, "Hello Pdf.js World");

    await clickOn(browser, "#newAltTextSave");
    await assertTelemetryEvents(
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
    await assertTelemetryEvents(Glean.pdfjsImageAltText.userEdit, [
      { total_words: 2, words_removed: 2, words_added: 4 },
    ]);

    // Edit again in order to delete the alt text.
    await clickOn(browser, ".altText.new");
    await setAltText(browser, "");

    await clickOn(browser, "#newAltTextSave");
    await assertTelemetryEvents(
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
    await assertTelemetryEvents(
      Glean.pdfjsImageAltText.imageStatusLabelDisplayed,
      [
        {
          label: "review",
        },
      ]
    );
    await assertTelemetryEvents(Glean.pdfjsImageAltText.dismiss, [
      {
        alt_text_type: "present",
        flow: "image_add",
      },
    ]);
  });
});

add_task(async function test_telemetry_new_alt_text_count() {
  await withPdfJsTelemetryTab(PDF_OPTIONS, async browser => {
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

    await assertTelemetryEvents(Glean.pdfjsImageAltText.aiGenerationCheck, [
      { status: "false" },
    ]);

    await clickOn(browser, "#newAltTextNotNow");

    // Delete the editor and create a new one but without AI.
    await clickOn(browser, ".deleteButton");

    for (const text of ["Hello", "", "World", "", ""]) {
      await clickOn(browser, "#editorStampAddImage");
      await waitForSelector(browser, "#newAltTextDescriptionTextarea");
      await setAltText(browser, text);
      await clickOn(browser, "#newAltTextSave");
    }

    await clickOn(browser, "#printButton");

    await waitForPreviewVisible();
    await closePreview();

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
  });
});
