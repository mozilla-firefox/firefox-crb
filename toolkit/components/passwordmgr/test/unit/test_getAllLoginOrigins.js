/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 *
 * Tests that the origins of the saved logins can be fetched without
 * decrypting the logins, so with a locked primary password nothing prompts.
 */

"use strict";

const { MockRegistrar } = ChromeUtils.importESModule(
  "resource://testing-common/MockRegistrar.sys.mjs"
);
const { LoginManagerRustStorage } = ChromeUtils.importESModule(
  "resource://gre/modules/storage-rust.sys.mjs"
);

const { LoginManagerStorage_json } = ChromeUtils.importESModule(
  "resource://gre/modules/storage-json.sys.mjs"
);

const ORIGINS = ["https://example.com", "https://example.org"];

const mockPrompter = {
  // The password to fill in, or null to dismiss the dialog instead.
  passwordToTry: null,
  numPrompts: 0,

  // Deliberately not an arrow function: `this` would not be the prompter when
  // called across the XPCOM boundary.
  promptPassword(dialogTitle, text, password) {
    this.numPrompts++;
    if (this.passwordToTry == null) {
      return false;
    }
    password.value = this.passwordToTry;
    return true;
  },

  QueryInterface: ChromeUtils.generateQI(["nsIPrompt"]),
};

const mockWindowWatcher = {
  getNewPrompter: () => mockPrompter,
  QueryInterface: ChromeUtils.generateQI(["nsIWindowWatcher"]),
};

function testLogins() {
  return [
    TestData.formLogin({ origin: ORIGINS[0], username: "a" }),
    TestData.formLogin({ origin: ORIGINS[0], username: "b" }),
    TestData.formLogin({ origin: ORIGINS[1] }),
  ];
}

function internalToken() {
  return Cc["@mozilla.org/security/internalkeytoken;1"].createInstance(
    Ci.nsIPKCS11Token
  );
}

async function lockToken() {
  await internalToken().logout();
  mockPrompter.numPrompts = 0;
}

async function unlockToken() {
  mockPrompter.passwordToTry = LoginTestUtils.primaryPassword.primaryPassword;
  await internalToken().login();
  mockPrompter.passwordToTry = null;
}

add_setup(async function () {
  let cid = MockRegistrar.register(
    "@mozilla.org/embedcomp/window-watcher;1",
    mockWindowWatcher
  );
  await LoginTestUtils.primaryPassword.enable(/* stayLoggedIn */ true);

  registerCleanupFunction(async () => {
    await LoginTestUtils.primaryPassword.disable();
    MockRegistrar.unregister(cid);
  });
});

add_task(async function test_login_manager() {
  await Services.logins.addLogins(testLogins());
  await lockToken();

  let origins = await new Promise(resolve =>
    Services.logins.getAllLoginOriginsWithCallback({
      onOriginSearchComplete: resolve,
      QueryInterface: ChromeUtils.generateQI(["nsILoginSearchCallback"]),
    })
  );

  Assert.deepEqual(origins.sort(), ORIGINS, "Each origin is returned once");
  Assert.equal(mockPrompter.numPrompts, 0, "The user wasn't prompted");
  Assert.ok(!Services.logins.isLoggedIn, "The token is still locked");

  await unlockToken();
  await Services.logins.removeAllUserFacingLoginsAsync();
});

add_task(async function test_rust_storage() {
  const rustStore = new LoginManagerRustStorage();
  await rustStore.initialize();
  await rustStore.addLoginsWithResultsAsync(testLogins());
  await lockToken();

  let origins = await rustStore.getAllLoginOrigins();

  Assert.deepEqual(origins.sort(), ORIGINS, "Each origin is returned once");
  Assert.equal(mockPrompter.numPrompts, 0, "The user wasn't prompted");

  await unlockToken();
  await rustStore.removeAllLoginsAsync();
});

add_task(async function test_json_storage() {
  const jsonStore = new LoginManagerStorage_json();
  jsonStore._store = {
    ensureDataReady() {},
    data: {
      logins: [
        { hostname: ORIGINS[0] },
        { hostname: ORIGINS[0] },
        { hostname: ORIGINS[1] },
        { hostname: "https://example.net", deleted: true },
      ],
    },
  };
  await lockToken();

  let origins = await jsonStore.getAllLoginOrigins();

  Assert.deepEqual(
    origins.sort(),
    ORIGINS,
    "Each origin is returned once, without deleted logins"
  );
  Assert.equal(mockPrompter.numPrompts, 0, "The user wasn't prompted");

  await unlockToken();
});
