/**
 * Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/**
 * This test is mainly to verify UpgradeStorageFrom2_4To2_5 method, which
 * retires the temporary repository.
 */

const storageVersion2_4 = (2 << 16) + 4;
const storageVersion2_5 = (2 << 16) + 5;

const retiredTemporaryRepositoryId = 1;
const defaultRepositoryId = 2;

function openStorageDatabase() {
  const file = getRelativeFile("storage.sqlite");
  return Services.storage.openUnsharedDatabase(file);
}

function getStorageVersion() {
  const conn = openStorageDatabase();
  const version = conn.schemaVersion;
  conn.close();
  return version;
}

function countRows(conn, table, column, repositoryId) {
  const stmt = conn.createStatement(
    `SELECT COUNT(*) FROM ${table} WHERE ${column} = :id`
  );
  stmt.bindByName("id", repositoryId);
  stmt.executeStep();
  const count = stmt.getInt32(0);
  stmt.finalize();
  return count;
}

function insertOrigin(conn, repositoryId, origin) {
  const stmt = conn.createStatement(
    "INSERT INTO origin (repository_id, suffix, group_, origin, " +
      "client_usages, usage, last_access_time, last_maintenance_date, " +
      "metadata_flags) " +
      "VALUES (:repository_id, '', :group, :origin, '', 0, 0, 0, 0)"
  );
  stmt.bindByName("repository_id", repositoryId);
  stmt.bindByName("group", "example.com");
  stmt.bindByName("origin", origin);
  stmt.execute();
  stmt.finalize();
}

// Creates storage with the current version and then makes it look like
// storage with version 2.4.
async function createStorageWithVersion2_4() {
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

  const conn = openStorageDatabase();
  conn.executeSimpleSQL(
    "INSERT OR IGNORE INTO repository (id, name) " +
      `VALUES (${retiredTemporaryRepositoryId}, 'temporary')`
  );
  conn.schemaVersion = storageVersion2_4;
  conn.close();
}

function createTemporaryRepository() {
  const temporaryRepository = getRelativeFile("storage/temporary");

  const databaseFile = temporaryRepository.clone();
  databaseFile.append("http+++example.com");
  databaseFile.append("idb");
  databaseFile.append("2320029346mByDIdnedxe.sqlite");
  databaseFile.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o644);

  return temporaryRepository;
}

async function testUpgrade() {
  await createStorageWithVersion2_4();

  const temporaryRepository = createTemporaryRepository();

  const defaultOrigin = getRelativeFile("storage/default/http+++example.com");
  defaultOrigin.create(Ci.nsIFile.DIRECTORY_TYPE, 0o755);

  let conn = openStorageDatabase();
  insertOrigin(conn, retiredTemporaryRepositoryId, "http://example.com");
  insertOrigin(conn, defaultRepositoryId, "http://example.com");
  conn.close();

  info("Initializing");

  // Initialize to trigger storage upgrade from version 2.4
  let request = init();
  await requestFinished(request);

  ok(!temporaryRepository.exists(), "Temporary repository was removed");
  ok(defaultOrigin.exists(), "Default repository was kept");

  request = reset();
  await requestFinished(request);

  Assert.equal(
    getStorageVersion(),
    storageVersion2_5,
    "Storage was upgraded to the current version"
  );

  conn = openStorageDatabase();
  Assert.equal(
    countRows(conn, "origin", "repository_id", retiredTemporaryRepositoryId),
    0,
    "Origins of the temporary repository were removed"
  );
  Assert.equal(
    countRows(conn, "origin", "repository_id", defaultRepositoryId),
    1,
    "Origins of the default repository were kept"
  );
  Assert.equal(
    countRows(conn, "repository", "id", retiredTemporaryRepositoryId),
    0,
    "The temporary repository was removed from the repository table"
  );
  conn.close();

  info("Initializing temporary storage");

  request = init();
  await requestFinished(request);

  request = initTemporaryStorage();
  await requestFinished(request);

  ok(!temporaryRepository.exists(), "Temporary repository was not recreated");

  request = clear();
  await requestFinished(request);
}

async function testUpgradeWithoutTemporaryRepository() {
  await createStorageWithVersion2_4();

  const temporaryRepository = getRelativeFile("storage/temporary");
  ok(!temporaryRepository.exists(), "There is no temporary repository");

  info("Initializing");

  let request = init();
  await requestFinished(request);

  request = initTemporaryStorage();
  await requestFinished(request);

  request = reset();
  await requestFinished(request);

  Assert.equal(
    getStorageVersion(),
    storageVersion2_5,
    "Storage was upgraded to the current version"
  );

  ok(!temporaryRepository.exists(), "Temporary repository was not created");

  request = clear();
  await requestFinished(request);
}

async function testUpgradeWithRemovalFailure() {
  await createStorageWithVersion2_4();

  const temporaryRepository = createTemporaryRepository();

  info("Initializing");

  // A failure to remove the temporary repository must not fail the upgrade.
  let request = init();
  await requestFinished(request);

  request = initTemporaryStorage();
  await requestFinished(request);

  ok(temporaryRepository.exists(), "Temporary repository was not removed");

  request = reset();
  await requestFinished(request);

  Assert.equal(
    getStorageVersion(),
    storageVersion2_5,
    "Storage was upgraded to the current version"
  );

  info("Initializing without the failure");

  Services.prefs.setIntPref("dom.quotaManager.artificialFailure.categories", 0);

  // The removal is tried again by every storage initialization.
  request = init();
  await requestFinished(request);

  ok(!temporaryRepository.exists(), "Temporary repository was removed");

  request = clear();
  await requestFinished(request);
}

// A row of the temporary repository isn't expected after the upgrade, but if
// one shows up it must not fail temporary storage initialization.
async function testRetiredRepositoryRow() {
  info("Clearing");

  let request = clear();
  await requestFinished(request);

  info("Initializing");

  request = init();
  await requestFinished(request);

  request = initTemporaryStorage();
  await requestFinished(request);

  request = reset();
  await requestFinished(request);

  const conn = openStorageDatabase();
  conn.executeSimpleSQL(
    "INSERT OR IGNORE INTO repository (id, name) " +
      `VALUES (${retiredTemporaryRepositoryId}, 'temporary')`
  );
  insertOrigin(conn, retiredTemporaryRepositoryId, "http://example.com");
  conn.close();

  info("Initializing temporary storage");

  request = init();
  await requestFinished(request);

  request = initTemporaryStorage();
  await requestFinished(request);

  request = clear();
  await requestFinished(request);
}

async function testSteps() {
  add_task(testUpgrade);

  add_task(testUpgradeWithoutTemporaryRepository);

  add_task(
    {
      pref_set: [
        [
          "dom.quotaManager.artificialFailure.categories",
          Ci.nsIQuotaArtificialFailure
            .CATEGORY_REMOVE_RETIRED_TEMPORARY_REPOSITORY,
        ],
        ["dom.quotaManager.artificialFailure.probability", 100],
        [
          "dom.quotaManager.artificialFailure.errorCode",
          Cr.NS_ERROR_FILE_ACCESS_DENIED,
        ],
      ],
    },
    testUpgradeWithRemovalFailure
  );

  add_task(testRetiredRepositoryRow);
}
