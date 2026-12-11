/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const RELATIVE_DIR = "toolkit/components/pdfjs/test/";
const TESTROOT = "https://example.com/browser/" + RELATIVE_DIR;

const PDF_OPTIONS = {
  url: TESTROOT + "file_empty_test.pdf",
  prefs: [
    ["pdfjs.annotationEditorMode", 0],
    ["pdfjs.enableSignatureEditor", true],
  ],
  layers: [PDF_EDITOR_LAYERS],
};

add_setup(function () {
  requestLongerTimeout(2);
  mockPdfJsFilePicker("moz.png");
});

async function enableSignature(browser) {
  await SpecialPowers.spawn(browser, [], () => {
    content.addEventListener(
      "storedSignaturesChanged",
      e => {
        e.stopImmediatePropagation();
        e.preventDefault();
        e.stopPropagation();
      },
      { capture: true }
    );
  });
  await enableEditor(browser, "Signature", 0);
}

async function openSignatureDialog(browser) {
  await clickOn(browser, "#editorSignatureAddSignature");
  await waitForSelector(browser, "#addSignatureDialog");
}

async function typeSignature(browser, text) {
  await openSignatureDialog(browser);
  await clickOn(browser, "#addSignatureTypeInput");
  await write(browser, text);
}

async function drawSignature(browser) {
  await clickOn(browser, "#addSignatureDrawButton");
  await clickOn(browser, "#addSignatureDraw");
  await waitForSelector(browser, '#addSignatureDraw > path:not([d=""])');
}

async function importSignature(browser) {
  await clickOn(browser, "#addSignatureImageButton");
  await clickOn(browser, "#addSignatureImageBrowse");
  await waitForSelector(browser, '#addSignatureImage > path:not([d=""])');
}

registerCleanupFunction(async function () {
  const request = indexedDB.deleteDatabase("pdfjs");
  const { promise, resolve, reject } = Promise.withResolvers();
  request.onsuccess = resolve;
  request.onerror = reject;

  try {
    await promise;
  } catch {
    is(false, "The DB must be deleted");
  }
});

// Test telemetry for signature flow.

add_task(async function test_telemetry_clear_signature() {
  await withPdfJsTelemetryTab(PDF_OPTIONS, async browser => {
    await enableSignature(browser);

    await Services.fog.testFlushAllChildren();
    Assert.equal(
      Glean.pdfjs.editing.signature.testGetValue() ?? 0,
      0,
      "Should have no signature"
    );

    await typeSignature(browser, "Test");

    await assertTelemetryMetric(
      Glean.pdfjs.editing.signature,
      1,
      "Should have a signature added"
    );

    await clickOn(browser, "#clearSignatureButton");

    await assertTelemetryMetric(
      Glean.pdfjsSignature.clear.type,
      1,
      "A typed signature should be cleared"
    );

    // Test the draw panel.

    await drawSignature(browser);

    await clickOn(browser, "#clearSignatureButton");

    await assertTelemetryMetric(
      Glean.pdfjsSignature.clear.draw,
      1,
      "A drawn signature should be cleared"
    );

    // Test the image panel.

    await importSignature(browser);

    await clickOn(browser, "#clearSignatureButton");

    await assertTelemetryMetric(
      Glean.pdfjsSignature.clear.image,
      1,
      "An image signature should be cleared"
    );

    await clickOn(browser, "#addSignatureCancelButton");
  });
});

add_task(async function test_telemetry_create_and_delete() {
  await withPdfJsTelemetryTab(PDF_OPTIONS, async browser => {
    await enableSignature(browser);

    // Test adding a typed signature.

    await typeSignature(browser, "Test abc");

    await clickOn(browser, "#addSignatureAddButton");
    const created = [
      {
        type: "type",
        saved: "true",
        saved_count: "1",
        description_changed: "false",
      },
    ];
    await assertTelemetryEvents(Glean.pdfjsSignature.created, created);

    const savedSignature = {
      has_been_saved: "true",
      has_description: "true",
    };
    await assertTelemetryEvents(Glean.pdfjsSignature.inserted, [
      savedSignature,
    ]);

    await clickOn(browser, "button.toolbarAddSignatureButton");
    await assertTelemetryEvents(Glean.pdfjsSignature.inserted, [
      savedSignature,
      savedSignature,
    ]);

    // Test adding a drawn signature.

    await openSignatureDialog(browser);
    await drawSignature(browser);
    await clickOn(browser, "#addSignatureDescription > input");
    await write(browser, "Changed description");

    await clickOn(browser, "#addSignatureAddButton");

    created.push({
      type: "draw",
      saved: "true",
      saved_count: "2",
      description_changed: "true",
    });
    await assertTelemetryEvents(Glean.pdfjsSignature.created, created);

    // Test adding a signature from an image.

    await openSignatureDialog(browser);
    await importSignature(browser);
    await waitForSelector(
      browser,
      `#addSignatureSaveContainer:not([disabled="true"])`
    );
    await clickOn(browser, "#addSignatureSaveCheckbox");

    await clickOn(browser, "#addSignatureAddButton");
    created.push({
      type: "image",
      saved: "false",
      saved_count: "2",
      description_changed: "false",
    });
    await assertTelemetryEvents(Glean.pdfjsSignature.created, created);

    // Test deleting a saved signature.

    await clickOn(
      browser,
      ".toolbarAddSignatureButtonContainer > button.deleteButton"
    );
    await assertTelemetryEvents(Glean.pdfjsSignature.deleteSaved, [
      {
        saved_count: "1",
      },
    ]);
  });
});

add_task(async function test_telemetry_print() {
  await withPdfJsTelemetryTab(PDF_OPTIONS, async browser => {
    await enableSignature(browser);

    await typeSignature(browser, "Test abc");
    await clickOn(browser, "#addSignatureAddButton");
    await waitForSelector(browser, ".signatureEditor .editDescription");

    await clickOn(browser, "#printButton");

    await waitForPreviewVisible();
    await closePreview();

    await assertTelemetryEvents(Glean.pdfjsSignature.added, [
      {
        has_alt_text: "1",
        has_no_alt_text: "0",
      },
    ]);
  });
});

add_task(async function test_telemetry_edit_description() {
  await withPdfJsTelemetryTab(PDF_OPTIONS, async browser => {
    await enableSignature(browser);

    await typeSignature(browser, "Test abc");
    await clickOn(browser, "#addSignatureAddButton");

    await clickOn(browser, "button.editDescription");
    await waitForSelector(browser, "#editSignatureDescriptionDialog");

    await clickOn(browser, "#editSignatureCancelButton");

    await assertTelemetryMetric(
      Glean.pdfjsSignature.editDescription.unsaved,
      1,
      "Should have an unsaved description"
    );

    await clickOn(browser, "button.editDescription");
    await waitForSelector(browser, "#editSignatureDescriptionDialog");
    await clickOn(browser, "#editSignatureDescription");
    await write(browser, "Changed description");

    await clickOn(browser, "#editSignatureUpdateButton");

    await assertTelemetryMetric(
      Glean.pdfjsSignature.editDescription.saved,
      1,
      "Should have a saved description"
    );
  });
});
