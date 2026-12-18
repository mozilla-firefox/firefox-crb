/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/*
 * Tests the "Open" and "Always open in Firefox" buttons that the Downloads
 * panel shows on the most recent PDF download.
 */

ChromeUtils.defineESModuleGetters(this, {
  ShellService: "moz-src:///browser/components/shell/ShellService.sys.mjs",
  sinon: "resource://testing-common/Sinon.sys.mjs",
});

const gHandlerSvc = Cc["@mozilla.org/uriloader/handler-service;1"].getService(
  Ci.nsIHandlerService
);
const gMimeSvc = Cc["@mozilla.org/mime;1"].getService(Ci.nsIMIMEService);

let gDownloadDir;
let gSandbox;
let gCanSetAsDefault = true;
let gIsDefaultStub;
let gSetDefaultStub;

function getPdfMimeInfo() {
  return gMimeSvc.getFromTypeAndExtension("application/pdf", "pdf");
}

function setPdfPreferredAction(preferredAction, helperApp = null) {
  let mimeInfo = getPdfMimeInfo();
  mimeInfo.preferredAction = preferredAction;
  mimeInfo.preferredApplicationHandler = helperApp;
  mimeInfo.alwaysAskBeforeHandling = false;
  gHandlerSvc.store(mimeInfo);
}

/**
 * Sets PDFs to open in another (fake) app, the way they would with a third
 * party viewer. Unlike useSystemDefault, this doesn't depend on whether
 * Firefox is the OS default PDF viewer on the test machine, which PDF.js
 * checks when it opens the file.
 *
 * @returns {Promise<nsIFile>} The fake app's executable.
 */
async function setPdfHelperApp() {
  let executable = await createDownloadedFile(
    PathUtils.join(gDownloadDir, "fake-pdf-viewer"),
    ""
  );
  let helperApp = Cc[
    "@mozilla.org/uriloader/local-handler-app;1"
  ].createInstance(Ci.nsILocalHandlerApp);
  helperApp.name = "Fake PDF viewer";
  helperApp.executable = executable;
  setPdfPreferredAction(Ci.nsIHandlerInfo.useHelperApp, helperApp);
  return executable;
}

/**
 * Sets a custom app on a download, the way DownloadLegacyTransfer does when
 * the PDF preferred action is useHelperApp at download time.
 *
 * @param {string} name
 * @param {nsIFile} executable
 */
function setLauncherPath(name, executable) {
  getItem(name)._shell.download.launcherPath = executable.path;
}

/**
 * Clicks a PDF button and waits for the PDF to open in a new tab and the
 * panel to close.
 *
 * @param {string} name
 * @param {Element} button
 * @param {object} [options]
 * @param {boolean} [options.useKeyboard]
 * @returns {Promise<MozTabbrowserTab>}
 */
async function clickAndWaitForTab(name, button, { useKeyboard = false } = {}) {
  let fileURI = Services.io.newFileURI(
    new FileUtils.File(PathUtils.join(gDownloadDir, name))
  );
  let tabPromise = BrowserTestUtils.waitForNewTab(
    gBrowser,
    fileURI.spec,
    false,
    true
  );
  let hidden = BrowserTestUtils.waitForPopupEvent(
    DownloadsPanel.panel,
    "hidden"
  );
  if (useKeyboard) {
    button.focus();
    EventUtils.synthesizeKey("KEY_Enter");
  } else {
    EventUtils.synthesizeMouseAtCenter(button, {});
  }
  let tab = await tabPromise;
  await hidden;
  return tab;
}

function checkOpenedInternally(openDownloadSpy) {
  ok(openDownloadSpy.calledOnce, "The download was opened once");
  Assert.deepEqual(
    openDownloadSpy.firstCall.args[1],
    { openWhere: "tab", handleInternally: true },
    "The download was opened in Firefox"
  );
}

/**
 * Adds finished (by default) downloads to the public list, oldest first.
 *
 * @param {Array<{ name: string, state?: number, contentType?: string }>} items
 */
async function addDownloads(items) {
  let downloads = [];
  for (let {
    name,
    state = DownloadsCommon.DOWNLOAD_FINISHED,
    contentType = "application/pdf",
  } of items) {
    let target = await createDownloadedFile(
      PathUtils.join(gDownloadDir, name),
      DATA_PDF
    );
    downloads.push({ state, contentType, target });
  }
  await task_addDownloads(downloads);
}

function getItem(name) {
  return DownloadsView.richListBox.itemChildren.find(
    element => PathUtils.filename(element._shell.download.target.path) == name
  );
}

function getButtons(name) {
  let container = getItem(name).querySelector(".downloadPdfDefaultButtons");
  let [open, alwaysOpen] = container?.children ?? [];
  return { open, alwaysOpen };
}

function visibleButtons(name) {
  let { open, alwaysOpen } = getButtons(name);
  return {
    open: !!open && BrowserTestUtils.isVisible(open),
    alwaysOpen: !!alwaysOpen && BrowserTestUtils.isVisible(alwaysOpen),
  };
}

function checkButtons(name, expected, message) {
  Assert.deepEqual(visibleButtons(name), expected, `${name}: ${message}`);
}

async function hidePanel() {
  if (DownloadsPanel.panel.state == "closed") {
    return;
  }
  let hidden = BrowserTestUtils.waitForPopupEvent(
    DownloadsPanel.panel,
    "hidden"
  );
  DownloadsPanel.hidePanel();
  await hidden;
}

async function resetState() {
  await hidePanel();
  await task_resetState();
  gCanSetAsDefault = true;
  gIsDefaultStub.returns(false);
  gSandbox.resetHistory();
  setPdfPreferredAction(Ci.nsIHandlerInfo.useSystemDefault);
}

const NONE = { open: false, alwaysOpen: false };
const BOTH = { open: true, alwaysOpen: true };

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.download.pdfDefaultButtons.enabled", true]],
  });
  gDownloadDir = await setDownloadDir();

  let mimeInfo = getPdfMimeInfo();
  let hadHandler = gHandlerSvc.exists(mimeInfo);
  let { preferredAction, alwaysAskBeforeHandling } = mimeInfo;

  gSandbox = sinon.createSandbox();
  gSandbox
    .stub(ShellService, "canSetAsDefaultPDFHandler")
    .get(() => gCanSetAsDefault);
  gIsDefaultStub = gSandbox.stub(ShellService, "isDefaultHandlerFor");
  gSetDefaultStub = gSandbox
    .stub(ShellService, "setAsDefaultPDFHandler")
    .resolves(true);

  registerCleanupFunction(async () => {
    gSandbox.restore();
    await hidePanel();
    await task_resetState();
    Services.prefs.clearUserPref("browser.download.dir");
    Services.prefs.clearUserPref("browser.download.folderList");
    let pdfInfo = getPdfMimeInfo();
    if (hadHandler) {
      pdfInfo.preferredAction = preferredAction;
      pdfInfo.alwaysAskBeforeHandling = alwaysAskBeforeHandling;
      gHandlerSvc.store(pdfInfo);
    } else {
      gHandlerSvc.remove(pdfInfo);
    }
  });
});

add_task(async function test_buttons_on_newest_pdf_only() {
  await resetState();
  await addDownloads([
    { name: "older.pdf" },
    { name: "newer.pdf" },
    { name: "notes.txt", contentType: "text/plain" },
  ]);
  await task_openPanel();

  checkButtons("newer.pdf", BOTH, "newest PDF shows both buttons");
  checkButtons("older.pdf", NONE, "older PDF shows no buttons");
  checkButtons("notes.txt", NONE, "non-PDF download shows no buttons");

  let { open, alwaysOpen } = getButtons("newer.pdf");
  is(
    document.l10n.getAttributes(open).id,
    "downloads-pdf-open-in-firefox",
    "Open button has its string"
  );
  is(
    document.l10n.getAttributes(alwaysOpen).id,
    "downloads-pdf-always-open-in-firefox",
    "Always open button has its string"
  );
  is(alwaysOpen.type, "primary", "Always open is the primary button");
});

add_task(async function test_open_hidden_when_handled_internally() {
  await resetState();
  setPdfPreferredAction(Ci.nsIHandlerInfo.handleInternally);
  await addDownloads([{ name: "internal.pdf" }]);
  await task_openPanel();

  checkButtons(
    "internal.pdf",
    { open: false, alwaysOpen: true },
    "only Always open is shown when PDFs already open in Firefox"
  );
});

add_task(async function test_hidden_when_not_offered() {
  await resetState();
  await addDownloads([{ name: "gated.pdf" }]);

  let cases = [
    {
      desc: "feature pref off",
      async setup() {
        await SpecialPowers.pushPrefEnv({
          set: [["browser.download.pdfDefaultButtons.enabled", false]],
        });
      },
      async cleanup() {
        await SpecialPowers.popPrefEnv();
      },
    },
    {
      desc: "pdfjs.disabled",
      async setup() {
        await SpecialPowers.pushPrefEnv({ set: [["pdfjs.disabled", true]] });
      },
      async cleanup() {
        await SpecialPowers.popPrefEnv();
      },
    },
    {
      desc: "Firefox is already the default PDF handler",
      async setup() {
        gIsDefaultStub.withArgs(".pdf").returns(true);
      },
      async cleanup() {
        gIsDefaultStub.withArgs(".pdf").returns(false);
      },
    },
    {
      desc: "platform can't set the default PDF handler",
      async setup() {
        gCanSetAsDefault = false;
      },
      async cleanup() {
        gCanSetAsDefault = true;
      },
    },
  ];

  for (let { desc, setup, cleanup } of cases) {
    info(desc);
    await setup();
    await task_openPanel();
    checkButtons("gated.pdf", NONE, desc);
    await hidePanel();
    await cleanup();
  }

  await task_openPanel();
  checkButtons("gated.pdf", BOTH, "buttons show again once offered");
});

add_task(async function test_unfinished_pdfs() {
  await resetState();
  await addDownloads([
    { name: "done.pdf" },
    { name: "failed.pdf", state: DownloadsCommon.DOWNLOAD_FAILED },
    { name: "paused.pdf", state: DownloadsCommon.DOWNLOAD_PAUSED },
  ]);
  await task_openPanel();

  checkButtons("done.pdf", BOTH, "newest finished PDF shows the buttons");
  checkButtons("failed.pdf", NONE, "failed PDF shows no buttons");
  checkButtons("paused.pdf", NONE, "paused PDF shows no buttons");
});

add_task(async function test_buttons_move_when_newer_pdf_finishes() {
  await resetState();
  startServer();
  let { promise: canFinish, resolve: finishResponse } = Promise.withResolvers();
  const FIRST = "%PDF-1.0\n";
  const REST = "%%EOF\n";
  gHttpServer.registerPathHandler("/slow.pdf", (_request, response) => {
    response.processAsync();
    response.setHeader("Content-Type", "application/pdf", false);
    response.setHeader(
      "Content-Length",
      "" + (FIRST.length + REST.length),
      false
    );
    response.write(FIRST);
    canFinish.then(() => {
      response.write(REST);
      response.finish();
    });
  });

  await addDownloads([{ name: "first.pdf" }]);
  await task_openPanel();
  checkButtons("first.pdf", BOTH, "only PDF shows the buttons");

  let download = await Downloads.createDownload({
    source: httpUrl("slow.pdf"),
    target: PathUtils.join(gDownloadDir, "slow.pdf"),
  });
  let publicList = await Downloads.getList(Downloads.PUBLIC);
  await publicList.add(download);
  download.start().catch(console.error);
  await TestUtils.waitForCondition(
    () => getItem("slow.pdf"),
    "In-progress download is in the panel"
  );
  checkButtons("slow.pdf", NONE, "in-progress PDF shows no buttons");
  checkButtons("first.pdf", BOTH, "finished PDF keeps the buttons");

  finishResponse();
  await download.whenSucceeded();
  await TestUtils.waitForCondition(
    () => visibleButtons("slow.pdf").alwaysOpen,
    "Buttons move to the PDF that just finished"
  );
  checkButtons("slow.pdf", BOTH, "newly finished PDF shows the buttons");
  checkButtons("first.pdf", NONE, "older PDF no longer shows the buttons");
});

async function testOpenButton({ useKeyboard }) {
  await resetState();
  let openDownloadSpy = gSandbox.spy(DownloadsCommon, "openDownload");
  let launchFileStub = gSandbox.stub(DownloadIntegration, "launchFile");
  let executable = await setPdfHelperApp();
  await addDownloads([{ name: "open.pdf" }]);
  await task_openPanel();
  setLauncherPath("open.pdf", executable);

  let { download } = getItem("open.pdf")._shell;
  let { open } = getButtons("open.pdf");
  let tab = await clickAndWaitForTab("open.pdf", open, { useKeyboard });

  ok(true, "Open opened the PDF in a tab and closed the panel");
  checkOpenedInternally(openDownloadSpy);
  ok(launchFileStub.notCalled, "The download's custom app wasn't launched");
  is(
    download.launcherPath,
    executable.path,
    "Open keeps the download's custom app"
  );
  is(
    getPdfMimeInfo().preferredAction,
    Ci.nsIHandlerInfo.useHelperApp,
    "Open doesn't change the PDF preferred action"
  );
  ok(gSetDefaultStub.notCalled, "Open doesn't set the OS default");

  openDownloadSpy.restore();
  launchFileStub.restore();
  BrowserTestUtils.removeTab(tab);
}

add_task(async function test_open_button_click() {
  await testOpenButton({ useKeyboard: false });
});

add_task(async function test_open_button_keyboard() {
  await testOpenButton({ useKeyboard: true });
});

async function testAlwaysOpenButton({ withLauncherPath }) {
  await resetState();
  let openDownloadSpy = gSandbox.spy(DownloadsCommon, "openDownload");
  let launchFileStub = gSandbox.stub(DownloadIntegration, "launchFile");
  let executable = withLauncherPath && (await setPdfHelperApp());
  await addDownloads([{ name: "always.pdf" }]);
  await task_openPanel();
  if (withLauncherPath) {
    setLauncherPath("always.pdf", executable);
  }

  let { download } = getItem("always.pdf")._shell;
  let { alwaysOpen } = getButtons("always.pdf");
  let tab = await clickAndWaitForTab("always.pdf", alwaysOpen);

  checkOpenedInternally(openDownloadSpy);
  ok(launchFileStub.notCalled, "No other app was launched");
  is(download.launcherPath, null, "The download's custom app is cleared");
  is(
    getPdfMimeInfo().preferredAction,
    Ci.nsIHandlerInfo.handleInternally,
    "PDFs are now set to open in Firefox"
  );
  ok(
    gSetDefaultStub.calledOnceWith(false, false),
    "Firefox asked to become the OS default PDF handler"
  );

  openDownloadSpy.restore();
  launchFileStub.restore();
  BrowserTestUtils.removeTab(tab);
}

add_task(async function test_always_open_button() {
  await testAlwaysOpenButton({ withLauncherPath: false });
});

add_task(async function test_always_open_button_with_launcher_path() {
  await testAlwaysOpenButton({ withLauncherPath: true });
});

add_task(async function test_no_buttons_in_library() {
  await resetState();
  await addDownloads([{ name: "library.pdf" }]);

  let win = await openLibrary("Downloads");
  let box = win.document.getElementById("downloadsListBox");
  await TestUtils.waitForCondition(
    () => box.itemChildren.length,
    "Library lists the download"
  );
  ok(
    !win.document.querySelector(".downloadPdfDefaultButtons"),
    "The Library view has no PDF default buttons"
  );
  await BrowserTestUtils.closeWindow(win);
});
