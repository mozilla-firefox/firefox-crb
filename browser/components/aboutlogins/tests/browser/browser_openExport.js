/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Test the export logins file picker appears.
 */

let { MockFilePicker } = SpecialPowers;
// Same URL as AboutLoginsParent, so a stub here replaces what it calls.
const { LoginExport } = ChromeUtils.importESModule(
  "resource://gre/modules/LoginExport.sys.mjs"
);

add_setup(async function () {
  const exampleLogin = LoginTestUtils.testData.formLogin({
    origin: "https://www.example.com",
    formActionOrigin: "https://www.example.com",
    username: "username",
    password: "password",
    timePasswordChanged: new Date("2025-02-05").getTime(),
  });
  await Services.logins.addLoginAsync(exampleLogin);
  Services.fog.testResetFOG();

  MockFilePicker.init();
  MockFilePicker.useAnyFile();
  MockFilePicker.returnValue = MockFilePicker.returnOK;

  await SpecialPowers.pushPrefEnv({
    set: [["toolkit.osKeyStore.unofficialBuildOnlyLogin", ""]],
  });

  registerCleanupFunction(() => {
    MockFilePicker.cleanup();
    LoginTestUtils.clearData();
  });
});

function waitForFilePicker() {
  return new Promise(resolve => {
    MockFilePicker.showCallback = () => {
      MockFilePicker.showCallback = null;
      Assert.ok(true, "Saw the file picker");
      resolve();
    };
  });
}

add_task(async function test_open_export() {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "about:logins" },
    async function (browser) {
      await BrowserTestUtils.synthesizeMouseAtCenter(
        "menu-button",
        {},
        browser
      );

      await SpecialPowers.spawn(browser, [], async () => {
        let menuButton = content.document.querySelector("menu-button");
        return ContentTaskUtils.waitForCondition(function waitForMenu() {
          return !menuButton.shadowRoot.querySelector(".menu").hidden;
        }, "waiting for menu to open");
      });

      function getExportMenuItem() {
        let menuButton = window.document.querySelector("menu-button");
        let exportButton =
          menuButton.shadowRoot.querySelector(".menuitem-export");
        return exportButton;
      }

      await BrowserTestUtils.synthesizeMouseAtCenter(
        getExportMenuItem,
        {},
        browser
      );

      await Services.fog.testFlushAllChildren();
      Assert.equal(
        Glean.pwmgr.mgmtMenuItemUsedExport.testGetValue().length,
        1,
        "One export event"
      );

      info("Clicking confirm button");
      let osReAuthPromise = null;

      if (
        OSKeyStore.canReauth() &&
        !OSKeyStoreTestUtils.canTestOSKeyStoreLogin()
      ) {
        todo(
          OSKeyStoreTestUtils.canTestOSKeyStoreLogin(),
          "Cannot test OS key store login in this build."
        );
        return;
      }

      if (OSKeyStore.canReauth()) {
        osReAuthPromise = OSKeyStoreTestUtils.waitForOSKeyStoreLogin(true);
      }
      let filePicker = waitForFilePicker();
      await BrowserTestUtils.synthesizeMouseAtCenter(
        () => {
          let confirmExportDialog = window.document.querySelector(
            "confirmation-dialog"
          );
          return confirmExportDialog.shadowRoot.querySelector(
            ".confirm-button"
          );
        },
        {},
        browser
      );

      if (osReAuthPromise) {
        Assert.ok(osReAuthPromise, "Waiting for OS re-auth promise");
        await osReAuthPromise;
      }

      info("waiting for Export file picker to get opened");
      await filePicker;
      Assert.ok(true, "Export file picker opened");

      info("Waiting for the export to complete");
      await TestUtils.waitForCondition(() => {
        return (
          Glean.pwmgr.reauthenticateOsAuth.testGetValue()?.length == 1 &&
          Glean.pwmgr.mgmtMenuItemUsedExportComplete.testGetValue()?.length == 1
        );
      }, "Waiting for the export to complete.");
      Assert.equal(
        Glean.pwmgr.reauthenticateOsAuth.testGetValue()[0].extra.value,
        osReAuthPromise ? "success" : "success_unsupported_platform",
        "Reauthenticate event reports expected success reason"
      );
    }
  );
});

add_task(async function test_export_with_primary_password() {
  // With OS auth on, an unlocked Primary Password is re-checked with the OS
  // prompt instead, so swap head.js's OS auth stub for one returning false.
  let headStub = LoginHelper.getOSAuthEnabled.restore?.sinon
    ? LoginHelper.getOSAuthEnabled
    : null;
  let headStubResult = headStub?.();
  let headStubRemoved = false;
  let sandbox = sinon.createSandbox();
  let csvFile = null;

  try {
    if (headStub) {
      headStub.restore();
      headStubRemoved = true;
    }
    sandbox.stub(LoginHelper, "getOSAuthEnabled").returns(false);
    // AboutLoginsParent doesn't wait for the export, so capture its promise.
    let exportCalled = Promise.withResolvers();
    let exportStub = sandbox
      .stub(LoginExport, "exportAsCSV")
      .callsFake(function (...args) {
        let written = exportStub.wrappedMethod.apply(this, args);
        exportCalled.resolve({ written });
        return written;
      });
    csvFile = await MockFilePicker.useAnyFile();
    await LoginTestUtils.primaryPassword.enable(true);
    Services.fog.testResetFOG();

    await BrowserTestUtils.withNewTab(
      { gBrowser, url: "about:logins" },
      async function (browser) {
        await BrowserTestUtils.synthesizeMouseAtCenter(
          "menu-button",
          {},
          browser
        );
        await SpecialPowers.spawn(browser, [], async () => {
          let menu = content.document
            .querySelector("menu-button")
            .shadowRoot.querySelector(".menu");
          await ContentTaskUtils.waitForMutationCondition(
            menu,
            { attributeFilter: ["hidden"] },
            () => !menu.hidden
          );
        });
        await BrowserTestUtils.synthesizeMouseAtCenter(
          () =>
            window.document
              .querySelector("menu-button")
              .shadowRoot.querySelector(".menuitem-export"),
          {},
          browser
        );

        let mpDialogHandled = waitForMPDialog("authenticate");
        let filePicker = waitForFilePicker();
        info("Clicking confirm button");
        await BrowserTestUtils.synthesizeMouseAtCenter(
          () =>
            window.document
              .querySelector("confirmation-dialog")
              .shadowRoot.querySelector(".confirm-button"),
          {},
          browser
        );

        info("Waiting for the Primary Password prompt");
        await mpDialogHandled;
        info("Waiting for the export file picker");
        await filePicker;

        info("Waiting for the CSV export to finish writing");
        let { written } = await exportCalled.promise;
        await written;
        Assert.equal(
          exportStub.firstCall.args[0],
          csvFile.path,
          "Logins are exported to the picked file"
        );
        let csv = await IOUtils.readUTF8(csvFile.path);
        Assert.ok(
          csv.includes('"https://www.example.com","username","password"'),
          "Exported CSV contains the saved login"
        );

        let exportPrompts = (
          Glean.pwmgr.primaryPasswordPrompt.testGetValue() ?? []
        )
          .map(event => event.extra)
          .filter(extra => extra.trigger == "export_logins");
        Assert.deepEqual(
          exportPrompts,
          [{ source: "reauth", trigger: "export_logins", result: "success" }],
          "Export asked for the Primary Password once and it was accepted"
        );
      }
    );
  } finally {
    // Run every step even if an earlier one throws.
    let cleanupSteps = [
      () => sandbox.restore(),
      () => {
        if (!headStubRemoved) {
          return;
        }
        if (LoginHelper.getOSAuthEnabled.restore?.sinon) {
          Assert.ok(
            false,
            "Cleanup: getOSAuthEnabled is still stubbed, so head.js's stub was not restored"
          );
          return;
        }
        sinon.stub(LoginHelper, "getOSAuthEnabled").returns(headStubResult);
      },
      () => LoginTestUtils.primaryPassword.disable(),
      () => csvFile && IOUtils.remove(csvFile.path, { ignoreAbsent: true }),
      async () => {
        await Services.fog.testFlushAllChildren();
        Services.fog.testResetFOG();
      },
    ];
    for (let step of cleanupSteps) {
      try {
        await step();
      } catch (e) {
        Assert.ok(false, `Cleanup step failed: ${e}`);
      }
    }
  }
});
