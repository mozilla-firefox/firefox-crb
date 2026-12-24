/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */
"use strict";

const { AsyncShutdown } = ChromeUtils.importESModule(
  "resource://gre/modules/AsyncShutdown.sys.mjs"
);
const { BasePromiseWorker } = ChromeUtils.importESModule(
  "resource://gre/modules/PromiseWorker.sys.mjs"
);
const { ClientID } = ChromeUtils.importESModule(
  "resource://gre/modules/ClientID.sys.mjs"
);
const { FileUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/FileUtils.sys.mjs"
);
const { ExperimentAPI, NimbusFeatures } = ChromeUtils.importESModule(
  "resource://nimbus/ExperimentAPI.sys.mjs"
);
const { NimbusTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/NimbusTestUtils.sys.mjs"
);
const { SearchTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/SearchTestUtils.sys.mjs"
);
const { setTimeout } = ChromeUtils.importESModule(
  "resource://gre/modules/Timer.sys.mjs"
);
const { TelemetryUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/TelemetryUtils.sys.mjs"
);
const { Policy, UninstallPing } = ChromeUtils.importESModule(
  "moz-src:///browser/installer/windows/UninstallPing.sys.mjs"
);

NimbusTestUtils.init(this);
SearchTestUtils.init(this);

const UPLOAD_ENABLED_PREF = "datareporting.healthreport.uploadEnabled";
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const gFakeInstallPathHash = "0123456789ABCDEF";
let gFakeVendorDirectory;
let gFakeGetUninstallPingPath;

add_setup(async function setup() {
  do_get_profile();
  await SearchTestUtils.initXPCShellAddonManager();

  let fakeVendorDirectoryNSFile = new FileUtils.File(
    PathUtils.join(PathUtils.profileDir, "uninstall-ping-test")
  );
  fakeVendorDirectoryNSFile.createUnique(
    Ci.nsIFile.DIRECTORY_TYPE,
    FileUtils.PERMS_DIRECTORY
  );
  gFakeVendorDirectory = fakeVendorDirectoryNSFile.path;

  gFakeGetUninstallPingPath = id => ({
    directory: fakeVendorDirectoryNSFile.clone(),
    file: `uninstall_ping_${gFakeInstallPathHash}_${id}.json`,
  });

  let originalGetUninstallPingPath = Policy.getUninstallPingPath;
  Policy.getUninstallPingPath = gFakeGetUninstallPingPath;

  registerCleanupFunction(async () => {
    Policy.getUninstallPingPath = originalGetUninstallPingPath;
    await IOUtils.remove(gFakeVendorDirectory, { recursive: true });
  });
});

function ping_path(id) {
  let { directory: pingFile, file } = gFakeGetUninstallPingPath(id);
  pingFile.append(file);
  return pingFile.path;
}

async function getSavedPings() {
  let pings = [];
  for (let path of await IOUtils.getChildren(gFakeVendorDirectory)) {
    if (PathUtils.filename(path).startsWith("uninstall_ping_")) {
      pings.push(await IOUtils.readJSON(path));
    }
  }
  return pings;
}

add_task(async function test_store_ping() {
  // Remove shouldn't throw on an empty dir.
  await UninstallPing.remove();

  await UninstallPing.save(await UninstallPing.assemble());
  let pings = await getSavedPings();
  Assert.equal(pings.length, 1, "One ping was saved");
  let ping1Path = ping_path(pings[0].id);
  Assert.ok(await IOUtils.exists(ping1Path), "File name contains the ping id");

  // Write another file that shouldn't match the pattern
  let otherFilePath = PathUtils.join(gFakeVendorDirectory, "other_file.json");
  await IOUtils.writeUTF8(otherFilePath, "");

  // Write another ping, should remove the earlier one
  await UninstallPing.save(await UninstallPing.assemble());
  pings = await getSavedPings();
  Assert.equal(pings.length, 1, "Saving again replaces the earlier ping");
  let ping2Path = ping_path(pings[0].id);
  Assert.notEqual(ping1Path, ping2Path, "The new ping has a new id");
  Assert.ok(!(await IOUtils.exists(ping1Path)));
  Assert.ok(await IOUtils.exists(ping2Path));
  Assert.ok(await IOUtils.exists(otherFilePath));

  // Write an additional file manually so there are multiple matching pings to remove
  let ping3Path = ping_path("yada-yada");
  await IOUtils.writeUTF8(ping3Path, "");

  await UninstallPing.remove();

  // Check our pings are removed but other file isn't
  Assert.ok(!(await IOUtils.exists(ping2Path)));
  Assert.ok(!(await IOUtils.exists(ping3Path)));
  Assert.ok(await IOUtils.exists(otherFilePath));

  // Remove again, confirming that the remove doesn't cause an error if nothing to remove
  await UninstallPing.remove();

  await UninstallPing.save(await UninstallPing.assemble());
  let ping4Path = ping_path((await getSavedPings())[0].id);

  // Use a worker to keep the ping file open, so a delete should fail.
  let worker = new BasePromiseWorker(
    "resource://test/file_UninstallPing.worker.js"
  );
  await worker.post("open", [ping4Path]);

  // Check that there is no error if the file can't be removed.
  await UninstallPing.remove();
  Assert.ok(await IOUtils.exists(ping4Path));

  // Close the file, so it should be possible to remove now.
  await worker.post("close");
  await UninstallPing.remove();
  Assert.ok(!(await IOUtils.exists(ping4Path)));
});

add_task(async function test_ping_contents() {
  let ping = await UninstallPing.assemble();

  Assert.equal(ping.type, "uninstall");
  Assert.equal(ping.version, 4);
  Assert.ok(UUID_REGEX.test(ping.id), "id is a UUID");
  Assert.ok(
    !Number.isNaN(Date.parse(ping.creationDate)),
    "creationDate is a date"
  );
  Assert.equal(ping.clientId, await ClientID.getClientID());
  Assert.equal(ping.profileGroupId, await ClientID.getProfileGroupID());

  for (let field of [
    "architecture",
    "buildId",
    "channel",
    "name",
    "platformVersion",
    "version",
    "vendor",
    "xpcomAbi",
  ]) {
    Assert.ok(field in ping.application, `application.${field} is present`);
  }
  Assert.equal(ping.application.name, Services.appinfo.name);

  Assert.equal(typeof ping.payload.otherInstalls, "number");
  Assert.lessOrEqual(
    ping.payload.otherInstalls,
    UninstallPing.MAX_OTHER_INSTALLS
  );

  let env = ping.environment;
  for (let field of [
    "applicationId",
    "applicationName",
    "architecture",
    "buildId",
    "version",
    "vendor",
    "platformVersion",
    "xpcomAbi",
  ]) {
    Assert.ok(field in env.build, `environment.build.${field} is present`);
  }
  Assert.ok(Array.isArray(env.partner.partnerNames));
  Assert.equal(env.system.os.name, Services.sysinfo.getProperty("name"));
  Assert.equal(typeof env.system.cpu.cores, "number");
  Assert.ok("isDefaultBrowser" in env.settings);
  Assert.equal(env.settings.locale, Services.locale.appLocale);
  Assert.equal(
    typeof env.settings.defaultSearchEngine,
    "string",
    "The search service is initialized before its default engine is read"
  );
  Assert.ok(env.settings.defaultSearchEngineData.name);
  Assert.equal(typeof env.profile.creationDate, "number");
  Assert.deepEqual(env.experiments, {});
  Assert.ok(!("gfx" in env.system), "environment.system.gfx is left out");
  Assert.ok(
    !("userPrefs" in env.settings),
    "environment.settings.userPrefs is left out"
  );
});

add_task(async function test_ping_experiments() {
  let { cleanup } = await NimbusTestUtils.setupTest();

  let experimentCleanup = await NimbusTestUtils.enrollWithFeatureConfig(
    { featureId: NimbusFeatures.testFeature.featureId, value: {} },
    { slug: "uninstall-ping-experiment", branchSlug: "treatment" }
  );
  let rolloutCleanup = await NimbusTestUtils.enrollWithFeatureConfig(
    { featureId: NimbusFeatures.testFeature.featureId, value: {} },
    { slug: "uninstall-ping-rollout", isRollout: true }
  );

  let ping = await UninstallPing.assemble();
  Assert.deepEqual(ping.environment.experiments, {
    "uninstall-ping-experiment": { branch: "treatment", type: "nimbus-nimbus" },
    "uninstall-ping-rollout": { branch: "control", type: "nimbus-rollout" },
  });

  await experimentCleanup();
  await rolloutCleanup();
  await cleanup();
});

add_task(async function test_update() {
  registerCleanupFunction(() => {
    Services.prefs.clearUserPref(UPLOAD_ENABLED_PREF);
  });

  Services.prefs.setBoolPref(UPLOAD_ENABLED_PREF, true);
  await UninstallPing.update();
  let pings = await getSavedPings();
  Assert.equal(pings.length, 1, "The ping is written while upload is enabled");
  Assert.equal(pings[0].clientId, await ClientID.getClientID());

  Services.prefs.setBoolPref(UPLOAD_ENABLED_PREF, false);
  await UninstallPing.update();
  Assert.deepEqual(
    await getSavedPings(),
    [],
    "The ping is removed while upload is disabled"
  );
});

add_task(async function test_canary_identifiers() {
  registerCleanupFunction(() => {
    Services.prefs.clearUserPref(UPLOAD_ENABLED_PREF);
  });
  Services.prefs.setBoolPref(UPLOAD_ENABLED_PREF, true);

  await ClientID.setCanaryIdentifiers();
  await ClientID.setProfileGroupID(
    Services.uuid.generateUUID().toString().slice(1, -1)
  );
  await UninstallPing.update();
  Assert.deepEqual(
    await getSavedPings(),
    [],
    "No ping is written with only the canary client ID"
  );

  await ClientID.resetIdentifiers();
  await ClientID.setProfileGroupID(TelemetryUtils.knownProfileGroupID);
  await UninstallPing.update();
  Assert.deepEqual(
    await getSavedPings(),
    [],
    "No ping is written with only the canary profile group ID"
  );

  await ClientID.resetIdentifiers();
});

add_task(async function test_disable_during_save() {
  registerCleanupFunction(() => {
    Services.prefs.clearUserPref(UPLOAD_ENABLED_PREF);
  });

  let originalAssemble = UninstallPing.assemble;
  registerCleanupFunction(() => {
    UninstallPing.assemble = originalAssemble;
  });
  let disableUpdate;
  UninstallPing.assemble = async function () {
    let ping = await originalAssemble.call(this);
    Services.prefs.setBoolPref(UPLOAD_ENABLED_PREF, false);
    disableUpdate = UninstallPing.update();
    return ping;
  };

  Services.prefs.setBoolPref(UPLOAD_ENABLED_PREF, true);
  await UninstallPing.update();
  await disableUpdate;
  UninstallPing.assemble = originalAssemble;

  Assert.deepEqual(
    await getSavedPings(),
    [],
    "No ping is left when upload is disabled while the ping is being written"
  );
});

// This starts the observers and ends the profile-before-change phase, so it has
// to stay last.
add_task(async function test_init() {
  registerCleanupFunction(() => {
    Services.prefs.clearUserPref(UPLOAD_ENABLED_PREF);
  });
  let { cleanup } = await NimbusTestUtils.setupTest();

  await ClientID.setCanaryIdentifiers();
  Services.prefs.setBoolPref(UPLOAD_ENABLED_PREF, true);
  UninstallPing.init();
  await UninstallPing._pendingUpdate;
  Assert.deepEqual(
    await getSavedPings(),
    [],
    "No ping is written with canary identifiers"
  );

  await ClientID.resetIdentifiers();
  await UninstallPing._pendingUpdate;
  let pings = await getSavedPings();
  Assert.equal(pings.length, 1, "Resetting the identifiers writes the ping");
  Assert.equal(pings[0].clientId, await ClientID.getClientID());
  Assert.equal(pings[0].profileGroupId, await ClientID.getProfileGroupID());
  Assert.deepEqual(pings[0].environment.experiments, {});

  let experimentCleanup = await NimbusTestUtils.enrollWithFeatureConfig(
    { featureId: NimbusFeatures.testFeature.featureId, value: {} },
    { slug: "uninstall-ping-experiment", branchSlug: "treatment" }
  );
  Services.obs.notifyObservers(null, ExperimentAPI.ENROLLMENTS_UPDATED);
  await UninstallPing._pendingUpdate;
  pings = await getSavedPings();
  Assert.equal(pings.length, 1, "Updated enrollments replace the ping");
  Assert.deepEqual(pings[0].environment.experiments, {
    "uninstall-ping-experiment": { branch: "treatment", type: "nimbus-nimbus" },
  });
  await experimentCleanup();
  await cleanup();

  // Make the removal slower than the other shutdown blockers.
  let originalRemove = UninstallPing.remove;
  UninstallPing.remove = async function () {
    // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
    await new Promise(resolve => setTimeout(resolve, 500));
    await originalRemove.call(this);
  };
  registerCleanupFunction(() => {
    UninstallPing.remove = originalRemove;
  });

  let pingFile = new FileUtils.File(ping_path(pings[0].id));
  Services.prefs.setBoolPref(UPLOAD_ENABLED_PREF, false);
  Assert.ok(pingFile.exists(), "The ping has not been removed yet");

  Services.prefs.setBoolPref("toolkit.asyncshutdown.testing", true);
  AsyncShutdown.profileBeforeChange._trigger();
  Services.prefs.clearUserPref("toolkit.asyncshutdown.testing");
  Assert.ok(!pingFile.exists(), "Shutdown waits for the ping to be removed");
});
