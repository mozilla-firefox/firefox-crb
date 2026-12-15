/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { MockRegistrar } = ChromeUtils.importESModule(
  "resource://testing-common/MockRegistrar.sys.mjs"
);
const { MockRegistry } = ChromeUtils.importESModule(
  "resource://testing-common/MockRegistry.sys.mjs"
);
const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);
const { updateAppInfo } = ChromeUtils.importESModule(
  "resource://testing-common/AppInfo.sys.mjs"
);
const { WindowsPushNotificationHelper } = ChromeUtils.importESModule(
  "resource://gre/modules/WindowsPushNotificationHelper.sys.mjs"
);
const { WindowsLaunchOnLogin } = ChromeUtils.importESModule(
  "resource://gre/modules/launchonlogin/WindowsLaunchOnLogin.sys.mjs"
);
const {
  PushNotificationHelperRegistry,
  buildRegistryValueName,
  withRegistryKey,
} = ChromeUtils.importESModule(
  "resource://gre/modules/PushNotificationHelperRegistry.sys.mjs"
);

const ROOT = Ci.nsIWindowsRegKey.ROOT_KEY_CURRENT_USER;
const TYPE_STRING = Ci.nsIWindowsRegKey.TYPE_STRING;
const TYPE_BINARY = Ci.nsIWindowsRegKey.TYPE_BINARY;
const RUN_KEY = "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run";
const APPROVED_KEY =
  "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";

let registry;
let valueName;

// Stands in for nsIProcess, so that start() and stop() record what they would
// have launched instead of running the helper.
const launches = [];
const fakeProcess = {
  QueryInterface: ChromeUtils.generateQI(["nsIProcess"]),
  init() {},
  runw(blocking, args) {
    launches.push(args);
  },
  runwAsync(args, count, observer) {
    launches.push(args);
    observer.observe(null, "process-finished", null);
  },
};

function takeLaunches() {
  return launches.splice(0);
}

function installDir() {
  return WindowsPushNotificationHelper.installDir;
}

function profileDir() {
  return WindowsPushNotificationHelper.profileDir;
}

function recordOtherProfile() {
  const name = buildRegistryValueName(installDir(), do_get_tempdir().path);
  withRegistryKey(key => key.writeIntValue(name, 1), { create: true });
  return name;
}

function forgetRecord(name) {
  withRegistryKey(key => key.removeValue(name));
}

function readValue(path, read) {
  const key = Cc["@mozilla.org/windows-registry-key;1"].createInstance(
    Ci.nsIWindowsRegKey
  );
  key.create(ROOT, path, key.ACCESS_ALL);
  try {
    return key.hasValue(valueName) ? read(key) : null;
  } finally {
    key.close();
  }
}

function runValue() {
  return readValue(RUN_KEY, key => key.readStringValue(valueName));
}

function approvedFlag() {
  return readValue(APPROVED_KEY, key =>
    key.readBinaryValue(valueName).charCodeAt(0)
  );
}

function setApproved(enabled) {
  registry.setValue(
    ROOT,
    APPROVED_KEY,
    valueName,
    String.fromCharCode(enabled ? 2 : 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
    TYPE_BINARY
  );
}

function expectedCommand() {
  const exe = Services.dirsvc.get("GreBinD", Ci.nsIFile);
  exe.append("notification-helper.exe");
  return WindowsLaunchOnLogin.quoteString(exe.path) + " --start";
}

async function withPolicies(policies, task) {
  const original = Object.getOwnPropertyDescriptor(Services, "policies");
  Object.defineProperty(Services, "policies", {
    value: policies,
    configurable: true,
  });
  try {
    await task();
  } finally {
    if (original) {
      Object.defineProperty(Services, "policies", original);
    } else {
      delete Services.policies;
    }
  }
}

add_setup(() => {
  updateAppInfo({ name: "Firefox" });
  do_get_profile();

  registry = new MockRegistry();
  registry.setValue(ROOT, RUN_KEY, "", "", TYPE_STRING);
  registry.setValue(ROOT, APPROVED_KEY, "", "", TYPE_STRING);
  registerCleanupFunction(() => registry.shutdown());

  const cid = MockRegistrar.register(
    "@mozilla.org/process/util;1",
    fakeProcess
  );
  registerCleanupFunction(() => MockRegistrar.unregister(cid));

  valueName = WindowsLaunchOnLogin.getPushNotificationHelperRegistryName();
});

add_task(function test_value_name_is_distinct_but_shares_the_prefix() {
  Assert.ok(
    valueName.startsWith(
      WindowsLaunchOnLogin.getLaunchOnLoginRegistryNamePrefix()
    ),
    "shares the prefix, so cleanup of missing executables covers it"
  );
  Assert.notEqual(
    valueName,
    WindowsLaunchOnLogin.getLaunchOnLoginRegistryName(),
    "does not collide with the Firefox launch on login value"
  );
});

add_task(async function test_adding_writes_the_run_value() {
  Assert.ok(await WindowsPushNotificationHelper.addStartupEntry(), "written");
  Assert.equal(
    runValue(),
    expectedCommand(),
    "the value runs the helper with --start"
  );
});

add_task(async function test_removing_deletes_the_run_value() {
  Assert.ok(await WindowsPushNotificationHelper.removeStartupEntry());
  Assert.equal(runValue(), null, "the value is gone");
});

add_task(async function test_start_launches_records_and_adds_the_entry() {
  WindowsPushNotificationHelper.start();

  Assert.deepEqual(
    takeLaunches(),
    [WindowsPushNotificationHelper.profileArgs],
    "the helper is launched for this profile"
  );
  Assert.ok(
    PushNotificationHelperRegistry.has(installDir(), profileDir()),
    "and recorded"
  );
  await TestUtils.waitForCondition(
    () => runValue() === expectedCommand(),
    "the entry is added"
  );

  PushNotificationHelperRegistry.remove(installDir(), profileDir());
  await WindowsPushNotificationHelper.removeStartupEntry();
});

add_task(async function test_stop_removes_the_entry_with_the_last_record() {
  PushNotificationHelperRegistry.add(installDir(), profileDir());
  await WindowsPushNotificationHelper.addStartupEntry();

  WindowsPushNotificationHelper.stop();

  Assert.deepEqual(
    takeLaunches(),
    [["--stop", ...WindowsPushNotificationHelper.profileArgs]],
    "the helper is asked to stop"
  );
  await TestUtils.waitForCondition(
    () => runValue() === null,
    "the entry is removed with the last record"
  );
});

add_task(
  async function test_stop_keeps_the_entry_while_another_record_remains() {
    const other = recordOtherProfile();
    PushNotificationHelperRegistry.add(installDir(), profileDir());
    await WindowsPushNotificationHelper.addStartupEntry();

    WindowsPushNotificationHelper.stop();
    await TestUtils.waitForTick();

    Assert.deepEqual(
      takeLaunches(),
      [["--stop", ...WindowsPushNotificationHelper.profileArgs]],
      "the helper is asked to stop"
    );
    Assert.equal(
      runValue(),
      expectedCommand(),
      "another profile's record keeps the entry"
    );
    Assert.ok(
      !(await WindowsPushNotificationHelper.removeStartupEntryIfUnused()),
      "nothing is removed while a record remains"
    );
    Assert.equal(runValue(), expectedCommand(), "the entry is still there");

    forgetRecord(other);
    Assert.ok(
      await WindowsPushNotificationHelper.removeStartupEntryIfUnused(),
      "the entry is removed once no record is left"
    );
    Assert.equal(runValue(), null, "the value is gone");
  }
);

add_task(async function test_stop_without_a_record_leaves_the_entry_alone() {
  registry.setValue(ROOT, RUN_KEY, valueName, "kept", TYPE_STRING);

  WindowsPushNotificationHelper.stop();
  await TestUtils.waitForTick();

  Assert.deepEqual(takeLaunches(), [], "no helper is asked to stop");
  Assert.equal(
    runValue(),
    "kept",
    "a profile that never had a helper is a no-op"
  );

  await WindowsPushNotificationHelper.removeStartupEntry();
});

add_task(
  async function test_stop_for_profile_removes_the_entry_with_the_last_record() {
    PushNotificationHelperRegistry.add(installDir(), profileDir());
    await WindowsPushNotificationHelper.addStartupEntry();

    await WindowsPushNotificationHelper.stopForProfile(profileDir());

    Assert.deepEqual(
      takeLaunches(),
      [["--stop", "--profile", profileDir()]],
      "the profile's helper is asked to stop"
    );
    Assert.ok(
      !PushNotificationHelperRegistry.has(installDir(), profileDir()),
      "the record is gone"
    );
    Assert.equal(runValue(), null, "and so is the entry");
  }
);

add_task(async function test_a_startup_apps_override_is_left_alone() {
  setApproved(false);

  Assert.ok(
    !(await WindowsPushNotificationHelper.addStartupEntry()),
    "nothing is written when the user turned the entry off"
  );
  Assert.equal(runValue(), null, "no value was created");

  registry.setValue(ROOT, RUN_KEY, valueName, "kept", TYPE_STRING);
  Assert.ok(!(await WindowsPushNotificationHelper.removeStartupEntry()));
  Assert.equal(runValue(), "kept", "the value is not removed either");
  Assert.equal(approvedFlag(), 3, "the override itself is untouched");

  setApproved(true);
  Assert.ok(
    await WindowsPushNotificationHelper.addStartupEntry(),
    "written again once the user turned the entry back on"
  );
  Assert.equal(runValue(), expectedCommand());

  await WindowsPushNotificationHelper.removeStartupEntry();
});

add_task(async function test_no_entry_when_policy_disables_launch_on_login() {
  await withPolicies(
    { isAllowed: feature => feature != "launchOnLogin" },
    async () => {
      Assert.ok(
        !(await WindowsPushNotificationHelper.addStartupEntry()),
        "nothing is written under DisableLaunchOnLogin"
      );
      Assert.equal(runValue(), null, "no value was created");

      registry.setValue(ROOT, RUN_KEY, valueName, "stale", TYPE_STRING);
      Assert.ok(
        !(await WindowsPushNotificationHelper.addStartupEntry()),
        "still nothing is written"
      );
      Assert.equal(
        runValue(),
        null,
        "an entry from before the policy was set is removed"
      );
    }
  );
});
