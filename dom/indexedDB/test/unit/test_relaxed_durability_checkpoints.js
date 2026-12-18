/**
 * Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

// A relaxed transaction may commit with PRAGMA synchronous = OFF, but WAL
// checkpoints copy the frames of all earlier transactions into the database,
// so none of them may run without syncing (bug 2101991).

const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

const kCheckpointTopic = "IndexedDB::Checkpoint";
const kSynchronousOff = 0;
const kStoreName = "store";

function observeCheckpoints(databaseName) {
  const checkpoints = [];

  const observer = subject => {
    const bag = subject.QueryInterface(Ci.nsIPropertyBag2);

    if (bag.getPropertyAsAString("databaseName") != databaseName) {
      return;
    }

    checkpoints.push({
      mode: bag.getPropertyAsACString("mode"),
      synchronous: bag.getPropertyAsInt32("synchronous"),
    });
  };

  Services.obs.addObserver(observer, kCheckpointTopic);
  registerCleanupFunction(() => {
    Services.obs.removeObserver(observer, kCheckpointTopic);
  });

  return checkpoints;
}

async function waitForCheckpoint(checkpoints, mode) {
  await TestUtils.waitForCondition(
    () => checkpoints.some(checkpoint => checkpoint.mode == mode),
    `Waiting for a ${mode} checkpoint`,
    100,
    150
  );

  for (const checkpoint of checkpoints) {
    Assert.notEqual(
      checkpoint.synchronous,
      kSynchronousOff,
      `${checkpoint.mode} checkpoint doesn't run with synchronous = OFF`
    );
  }
}

async function openDatabase(name) {
  const request = indexedDB.open(name, 1);

  const event = await expectingUpgrade(request);
  event.target.result.createObjectStore(kStoreName);

  await expectingSuccess(request);

  return request.result;
}

function transactionCompleted(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
  });
}

async function put(database, durability, entries) {
  const transaction = database.transaction(kStoreName, "readwrite", {
    durability,
  });
  const objectStore = transaction.objectStore(kStoreName);

  for (const [key, value] of entries) {
    objectStore.put(value, key);
  }

  await transactionCompleted(transaction);
}

async function writeStrictThenRelaxed(database) {
  await put(database, "strict", [["k_0", "v2_strict"]]);
  await put(database, "relaxed", [["k_1", "v2_relaxed"]]);
}

async function testCloseAfterRelaxed() {
  info("Closing the database right after a relaxed transaction");

  const name = "closeAfterRelaxed";
  const checkpoints = observeCheckpoints(name);

  const database = await openDatabase(name);
  await writeStrictThenRelaxed(database);

  database.close();

  await waitForCheckpoint(checkpoints, "TRUNCATE");
}

async function testIdleMaintenanceAfterRelaxed() {
  info("Keeping the database open after a relaxed transaction until idle");

  const name = "idleMaintenanceAfterRelaxed";
  const checkpoints = observeCheckpoints(name);

  const database = await openDatabase(name);
  await writeStrictThenRelaxed(database);

  await waitForCheckpoint(checkpoints, "TRUNCATE");

  database.close();
}

async function testAutoCheckpointDuringRelaxed() {
  info("Growing the WAL past the auto-checkpoint limit in a relaxed commit");

  const name = "autoCheckpointDuringRelaxed";
  const checkpoints = observeCheckpoints(name);

  const database = await openDatabase(name);
  await put(database, "strict", [["k_0", "v2_strict"]]);

  // More than the 5000 page limit (kMaxWALPages) of up to 4 KiB each. Random
  // values don't compress, and they stay below dom.indexedDB.dataThreshold, so
  // they are stored in the database itself.
  const valueSize = 32 * 1024;
  const valueCount = 750;
  const value = getRandomView(valueSize);
  const entries = [];
  for (let index = 0; index < valueCount; index++) {
    entries.push([`big_${index}`, value]);
  }

  await put(database, "relaxed", entries);

  await waitForCheckpoint(checkpoints, "PASSIVE");

  database.close();
}

/* exported testSteps */
async function testSteps() {
  await testCloseAfterRelaxed();
  await testIdleMaintenanceAfterRelaxed();
  await testAutoCheckpointDuringRelaxed();
}
