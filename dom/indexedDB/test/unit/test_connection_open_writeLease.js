/**
 * Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

const { PrincipalUtils } = ChromeUtils.importESModule(
  "resource://testing-common/dom/quota/test/modules/PrincipalUtils.sys.mjs"
);
const { isOriginDirty, waitForOriginToSettle } = ChromeUtils.importESModule(
  "resource://testing-common/dom/quota/test/modules/StorageUtils.sys.mjs"
);

/**
 * Opening a connection for a readonly transaction must not write to the
 * database, even if the database is not in WAL mode.
 */

function requestSucceeded(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction) {
  return new Promise(resolve => {
    transaction.oncomplete = () => resolve("complete");
    transaction.onabort = () => resolve("abort");
  });
}

/* exported testSteps */
async function testSteps() {
  const quiescentPref = "dom.quotaManager.originWriteQuiescentThresholdMs";
  Services.prefs.setIntPref(quiescentPref, 100);
  registerCleanupFunction(() => Services.prefs.clearUserPref(quiescentPref));

  const principal = PrincipalUtils.createPrincipal("https://example.com");
  const name = "test_connection_open_writeLease.js";

  info("Creating database");

  const openRequest = indexedDB.openForPrincipal(principal, name, 1);
  openRequest.onupgradeneeded = () => {
    openRequest.result.createObjectStore("store").put("value", "key");
  };
  (await requestSucceeded(openRequest)).close();
  await requestFinished(Services.qms.reset());

  // The connection pool has no connection until the first transaction.
  const db = await requestSucceeded(
    indexedDB.openForPrincipal(principal, name, 1)
  );

  info("Switching the database out of WAL mode");

  const directory = PathUtils.join(
    PathUtils.profileDir,
    "storage",
    "default",
    "https+++example.com",
    "idb"
  );
  const files = await IOUtils.getChildren(directory);
  const databaseFile = files.find(path => path.endsWith(".sqlite"));
  ok(databaseFile, "Database file exists");

  const connection = Services.storage.openUnsharedDatabase(
    await IOUtils.getFile(databaseFile)
  );
  connection.executeSimpleSQL("PRAGMA journal_mode = DELETE;");
  connection.close();

  async function journalVersion() {
    // The file format write version, 1 for rollback journal and 2 for WAL.
    return (await IOUtils.read(databaseFile, { maxBytes: 19 }))[18];
  }

  is(await journalVersion(), 1, "Database is not in WAL mode");

  await waitForOriginToSettle(principal);

  info("Reading");

  {
    const transaction = db.transaction("store", "readonly");
    const done = transactionDone(transaction);
    is(
      await requestSucceeded(transaction.objectStore("store").get("key")),
      "value",
      "Correct value"
    );
    is(await done, "complete", "Transaction completed");
  }

  is(await journalVersion(), 1, "Database was not written");
  ok(!(await isOriginDirty(principal)), "Origin still settled");

  db.close();
}
