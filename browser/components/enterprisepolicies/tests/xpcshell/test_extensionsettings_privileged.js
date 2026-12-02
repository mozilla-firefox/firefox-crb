/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */
"use strict";

const { AddonTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/AddonTestUtils.sys.mjs"
);
const { AddonManager } = ChromeUtils.importESModule(
  "resource://gre/modules/AddonManager.sys.mjs"
);

AddonTestUtils.init(this);
AddonTestUtils.overrideCertDB();
AddonTestUtils.appInfo = getAppInfo();

const PRIVILEGED_ID = "privileged@mozilla.org";
const UNPRIVILEGED_ID = "unprivileged@tests.mozilla.org";
AddonTestUtils.usePrivilegedSignatures = id => id === PRIVILEGED_ID;

function createXPI(id) {
  return AddonTestUtils.createTempWebExtensionFile({
    manifest: { browser_specific_settings: { gecko: { id } } },
  });
}

add_setup(async function () {
  await AddonTestUtils.promiseStartupManager();
});

add_task(async function test_privileged_addon_survives_blocked_wildcard() {
  await AddonTestUtils.promiseInstallFile(createXPI(PRIVILEGED_ID));
  await AddonTestUtils.promiseInstallFile(createXPI(UNPRIVILEGED_ID));

  const uninstalled = AddonTestUtils.promiseAddonEvent(
    "onUninstalled",
    addon => addon.id === UNPRIVILEGED_ID
  );
  await setupPolicyEngineWithJson({
    policies: {
      ExtensionSettings: { "*": { installation_mode: "blocked" } },
    },
  });
  await uninstalled;

  const addon = await AddonManager.getAddonByID(PRIVILEGED_ID);
  ok(addon?.isActive, "The privileged add-on is still installed and active");
});

add_task(async function test_privileged_addon_installs_with_blocked_wildcard() {
  await (await AddonManager.getAddonByID(PRIVILEGED_ID)).uninstall();

  await AddonTestUtils.promiseInstallFile(createXPI(PRIVILEGED_ID));

  const addon = await AddonManager.getAddonByID(PRIVILEGED_ID);
  ok(addon?.isActive, "The privileged add-on installed and is active");
});

add_task(async function test_privileged_addon_blocked_by_id() {
  const uninstalled = AddonTestUtils.promiseAddonEvent(
    "onUninstalled",
    addon => addon.id === PRIVILEGED_ID
  );
  await setupPolicyEngineWithJson({
    policies: {
      ExtensionSettings: {
        "*": { installation_mode: "blocked" },
        [PRIVILEGED_ID]: { installation_mode: "blocked" },
      },
    },
  });
  await uninstalled;

  await AddonTestUtils.promiseInstallFile(createXPI(PRIVILEGED_ID));
  const addon = await AddonManager.getAddonByID(PRIVILEGED_ID);
  ok(!addon?.isActive, "A per-id block still applies to a privileged add-on");
});

add_task(async function cleanup() {
  await (await AddonManager.getAddonByID(PRIVILEGED_ID))?.uninstall();
  await setupPolicyEngineWithJson({});
  await AddonTestUtils.promiseShutdownManager();
});
