/**
 * Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/**
 * This test is mainly to verify UpgradeStorageFrom2_4To2_5 method, which
 * removes the temporary repository.
 */

async function testSteps() {
  const storageVersion2_4 = (2 << 16) + 4;
  const storageVersion2_5 = (2 << 16) + 5;

  function getStorageVersion() {
    const file = getRelativeFile("storage.sqlite");
    const conn = Services.storage.openUnsharedDatabase(file);
    const version = conn.schemaVersion;
    conn.close();
    return version;
  }

  function setStorageVersion(version) {
    const file = getRelativeFile("storage.sqlite");
    const conn = Services.storage.openUnsharedDatabase(file);
    conn.schemaVersion = version;
    conn.close();
  }

  info("Clearing");

  let request = clear();
  await requestFinished(request);

  info("Initializing");

  request = init();
  await requestFinished(request);

  request = reset();
  await requestFinished(request);

  Assert.equal(
    getStorageVersion(),
    storageVersion2_5,
    "New storage has the current version"
  );

  info("Downgrading storage to version 2.4 with a temporary repository");

  setStorageVersion(storageVersion2_4);

  const temporaryRepository = getRelativeFile("storage/temporary");

  const databaseFile = temporaryRepository.clone();
  databaseFile.append("http+++example.com");
  databaseFile.append("idb");
  databaseFile.append("2320029346mByDIdnedxe.sqlite");
  databaseFile.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o644);

  const defaultOrigin = getRelativeFile("storage/default/http+++example.com");
  defaultOrigin.create(Ci.nsIFile.DIRECTORY_TYPE, 0o755);

  info("Initializing");

  // Initialize to trigger storage upgrade from version 2.4
  request = init();
  await requestFinished(request);

  ok(!temporaryRepository.exists(), "Temporary repository was removed");
  ok(defaultOrigin.exists(), "Default repository was kept");

  info("Initializing temporary storage");

  request = initTemporaryStorage();
  await requestFinished(request);

  request = reset();
  await requestFinished(request);

  Assert.equal(
    getStorageVersion(),
    storageVersion2_5,
    "Storage was upgraded to the current version"
  );

  ok(!temporaryRepository.exists(), "Temporary repository was not recreated");
}
