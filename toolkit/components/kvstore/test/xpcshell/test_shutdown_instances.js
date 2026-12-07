/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Opens a database through each of two service instances, then runs the real
// sendTelemetry shutdown phase. Expects the shutdown blocker to close the
// stores of both instances, so that later requests reject.

const { AsyncShutdown } = ChromeUtils.importESModule(
  "resource://gre/modules/AsyncShutdown.sys.mjs"
);
const { FileUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/FileUtils.sys.mjs"
);

function call(object, method, ...args) {
  return new Promise((resolve, reject) => {
    object[method]({ resolve, reject }, ...args);
  });
}

add_task(async function shutdownClosesAllServiceInstances() {
  do_get_profile();
  Services.prefs.setBoolPref("toolkit.asyncshutdown.testing", true);
  const contracts = [
    "@mozilla.org/key-value-service;1",
    "@mozilla.org/sqlite-key-value-service;1",
  ];
  const databases = [];
  for (const [index, contract] of contracts.entries()) {
    const dir = PathUtils.join(PathUtils.profileDir, `instance-${index}`);
    await IOUtils.makeDirectory(dir);
    const service = Cc[contract].createInstance(Ci.nsIKeyValueService);
    const db = await call(service, "getOrCreate", dir, "db");
    await call(db, "put", "key", index);
    databases.push({ db, dir });
  }
  AsyncShutdown.profileBeforeChange._trigger();
  AsyncShutdown.sendTelemetry._trigger();
  for (const { db, dir } of databases) {
    await Assert.rejects(call(db, "get", "key", null), /abort/i);
    // Moving an open file fails only on Windows, so this checks that the store
    // was closed there; the ShutdownWithPendingRead gtest covers all platforms.
    // IOUtils refuses I/O once its shutdown blockers have run.
    const file = new FileUtils.File(PathUtils.join(dir, "kvstore.sqlite"));
    file.moveTo(null, "kvstore.sqlite.closed");
  }
});
