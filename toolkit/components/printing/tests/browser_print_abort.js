/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

function createFilePrintSettings(fileName) {
  let settings = Cc["@mozilla.org/gfx/printsettings-service;1"]
    .getService(Ci.nsIPrintSettingsService)
    .createNewPrintSettings();
  settings.printerName = DEFAULT_PRINTER_NAME;
  settings.outputFormat = Ci.nsIPrintSettings.kOutputFormatPDF;
  settings.outputDestination = Ci.nsIPrintSettings.kOutputDestinationFile;
  settings.toFileName = PathUtils.join(PathUtils.tempDir, fileName);
  registerCleanupFunction(() => IOUtils.remove(settings.toFileName));
  return settings;
}

function isAbortError(e) {
  return e.result == Cr.NS_ERROR_ABORT;
}

async function assertCanStillPrint(browser) {
  let pdf = await PrintHelper.printToPDF(browser);
  Assert.greater(pdf.length, 0, "Printing after aborting should work");
}

add_task(async function testAlreadyAborted() {
  await PrintHelper.withTestPage(async helper => {
    let settings = createFilePrintSettings("abort-already-aborted.pdf");
    await Assert.rejects(
      helper.sourceBrowser.browsingContext.print(settings, AbortSignal.abort()),
      isAbortError,
      "Printing with an aborted signal should fail"
    );
    ok(
      !(await IOUtils.exists(settings.toFileName)),
      "Nothing should have been written"
    );
    await assertCanStillPrint(helper.sourceBrowser);
  });
});

add_task(async function testAbortImmediately() {
  await PrintHelper.withTestPage(async helper => {
    let settings = createFilePrintSettings("abort-immediately.pdf");
    let controller = new AbortController();
    let printPromise = helper.sourceBrowser.browsingContext.print(
      settings,
      controller.signal
    );
    controller.abort();
    await Assert.rejects(
      printPromise,
      isAbortError,
      "Aborting right away should fail the print"
    );
    await assertCanStillPrint(helper.sourceBrowser);
  });
});

add_task(async function testAbortWhilePrinting() {
  await PrintHelper.withTestPage(async helper => {
    // A canvas whose print callback never completes stalls the print, and lets
    // us know it's been called through a BroadcastChannel.
    await SpecialPowers.spawn(helper.sourceBrowser, [], () => {
      let channelName = "browser_print_abort";
      let listener = new content.BroadcastChannel(channelName);
      listener.onmessage = () =>
        content.document.documentElement.setAttribute("data-printing", "");
      let canvas = content.document.createElement("canvas");
      canvas.id = "stall";
      canvas.mozPrintCallback = () =>
        new content.BroadcastChannel(channelName).postMessage("printing");
      content.document.body.appendChild(canvas);
    });
    let settings = createFilePrintSettings("abort-while-printing.pdf");
    let controller = new AbortController();
    let printPromise = helper.sourceBrowser.browsingContext.print(
      settings,
      controller.signal
    );
    await SpecialPowers.spawn(helper.sourceBrowser, [], () =>
      ContentTaskUtils.waitForCondition(
        () => content.document.documentElement.hasAttribute("data-printing"),
        "Waiting for the print to reach the canvas"
      )
    );
    controller.abort();
    await Assert.rejects(
      printPromise,
      isAbortError,
      "Aborting during the print should fail it"
    );
    await SpecialPowers.spawn(helper.sourceBrowser, [], () => {
      content.document.getElementById("stall").remove();
    });
    await assertCanStillPrint(helper.sourceBrowser);
  });
});
