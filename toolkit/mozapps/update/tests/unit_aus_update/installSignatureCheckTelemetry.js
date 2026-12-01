/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Tests that the result of the macOS updater's full code-signing check of the
 * installation, which it writes to update.status after the status, is recorded
 * for the elevated and the unelevated updater, after an update and when
 * staging ends, and that the status is still read from the first line.
 */

add_setup(async function setup() {
  setupTestCommon();

  // FOG needs a profile directory to put its data in.
  do_get_profile();
  Services.fog.initializeFOG();
});

async function runPostUpdateProcessing(statusLines) {
  Services.fog.testResetFOG();

  let patches = getLocalPatchString({ state: STATE_PENDING });
  writeUpdatesToXMLFile(
    getLocalUpdatesXMLString(
      getLocalUpdateString({ appVersion: "2" }, patches)
    ),
    true
  );
  writeFile(getUpdateDirFile(FILE_UPDATE_MAR, DIR_PATCH), "test mar contents");
  await IOUtils.writeUTF8(
    getUpdateDirFile(FILE_UPDATE_STATUS).path,
    statusLines.join("\n") + "\n"
  );

  await reloadUpdateManagerData();
  await testPostUpdateProcessing();
}

add_task(async function testFailedCheckIsRecorded() {
  await runPostUpdateProcessing([
    STATE_SUCCEEDED,
    "signature-check-updater: elevated",
    "signature-check: resources",
    "signature-check-status: -67054",
    "signature-check-added: Contents/Resources/distribution/policies.json",
    "signature-check-added: Contents/Resources/r\u00e9glages.json",
    "signature-check-altered: Contents/Resources/omni.ja",
    "signature-check-missing: Contents/Resources/removed.txt",
  ]);

  Assert.equal(
    Glean.update.installSignatureCheck
      .get("elevated", "resources")
      .testGetValue(),
    1,
    "the kind of failure should be counted for the elevated updater"
  );
  Assert.equal(
    Glean.update.installSignatureCheck
      .get("unelevated", "resources")
      .testGetValue() ?? 0,
    0,
    "nothing should be counted for the unelevated updater"
  );
  Assert.deepEqual(
    Glean.update.installSignatureFailure.testGetValue(),
    {
      updater: "elevated",
      kind: "resources",
      status: -67054,
      added: [
        "Contents/Resources/distribution/policies.json",
        "Contents/Resources/r\u00e9glages.json",
      ],
      altered: ["Contents/Resources/omni.ja"],
      missing: ["Contents/Resources/removed.txt"],
    },
    "the failure details should be recorded"
  );

  await waitForUpdateXMLFiles();
  let history = await gUpdateManager.getHistory();
  Assert.equal(
    history[0].state,
    STATE_SUCCEEDED,
    "the status should be read from the first line"
  );
});

add_task(async function testLongFailureIsTruncated() {
  let paths = Array.from(
    { length: 600 },
    (_, i) => `Contents/Resources/${i}-${"x".repeat(1000)}`
  );
  await runPostUpdateProcessing([
    STATE_SUCCEEDED,
    "signature-check-updater: unelevated",
    "signature-check: resources",
    ...paths.map(path => `signature-check-added: ${path}`),
  ]);

  let failure = Glean.update.installSignatureFailure.testGetValue();
  Assert.equal(failure.updater, "unelevated", "the updater should be recorded");
  Assert.ok(failure.truncated, "the failure details should be truncated");
  Assert.greater(failure.added.length, 0, "some paths should be recorded");
  Assert.less(
    failure.added.length,
    paths.length,
    "not every path should be recorded"
  );
  Assert.deepEqual(
    failure.added,
    paths.slice(0, failure.added.length),
    "the first paths should be recorded in order"
  );
});

add_task(async function testCheckIsRecordedWhenStagingEnds() {
  Services.fog.testResetFOG();

  let patches = getLocalPatchString({ state: STATE_APPLYING });
  writeUpdatesToXMLFile(
    getLocalUpdatesXMLString(
      getLocalUpdateString({ appVersion: "2" }, patches)
    ),
    true
  );
  writeFile(getUpdateDirFile(FILE_UPDATE_MAR, DIR_PATCH), "test mar contents");
  await IOUtils.writeUTF8(
    getUpdateDirFile(FILE_UPDATE_STATUS).path,
    [
      STATE_APPLIED,
      "signature-check-updater: unelevated",
      "signature-check: resources",
    ].join("\n") + "\n"
  );

  await reloadUpdateManagerData();
  await gUpdateManager.refreshUpdateStatus();

  Assert.equal(
    Glean.update.installSignatureCheck
      .get("unelevated", "resources")
      .testGetValue(),
    1,
    "the check should be counted when staging ends"
  );
  Assert.equal(
    (await gUpdateManager.getReadyUpdate()).state,
    STATE_APPLIED,
    "the status should be read from the first line"
  );
  // The staged update stays the ready update.
  await waitForUpdateXMLFiles(true);
});

add_task(async function testValidCheckIsRecorded() {
  await runPostUpdateProcessing([
    STATE_SUCCEEDED,
    "signature-check-updater: unelevated",
    "signature-check: valid",
  ]);

  Assert.equal(
    Glean.update.installSignatureCheck
      .get("unelevated", "valid")
      .testGetValue(),
    1,
    "a valid check should be counted for the unelevated updater"
  );
  Assert.equal(
    Glean.update.installSignatureFailure.testGetValue(),
    null,
    "no failure details should be recorded for a valid check"
  );

  await doTestFinish();
});
