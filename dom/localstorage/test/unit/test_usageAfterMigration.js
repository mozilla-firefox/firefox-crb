/**
 * Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

add_task(async function testSteps() {
  const principal = getPrincipal("http://example.com");
  const directory = "storage/default/http+++example.com/ls";
  const dataFile = getRelativeFile(`${directory}/data.sqlite`);
  const usageFile = getRelativeFile(`${directory}/usage`);
  const usageJournalFile = getRelativeFile(`${directory}/usage-journal`);
  const data = { key: "foo", value: "bar" };
  const expectedUsage = data.key.length + data.value.length;

  await requestFinished(clear());

  // The profile contains storage.sqlite and webappsstore.sqlite. The file
  // create_db.js in the package was run locally, specifically it was
  // temporarily added to xpcshell.toml and then executed:
  // mach xpcshell-test --interactive dom/localstorage/test/unit/create_db.js
  installPackage("usageAfterMigration_profile");

  let storage = getLocalStorage(principal);
  is(storage.getItem(data.key), null, "Retired migration starts empty");
  await requestFinished(resetClient(principal));
  is(
    (await requestFinished(getOriginUsage(principal))).usage,
    0,
    "Initial usage is zero"
  );
  ok(!dataFile.exists(), "The database remains lazy");
  ok(!usageJournalFile.exists(), "There is no migration usage journal");

  storage.setItem(data.key, data.value);
  await requestFinished(reset());

  storage = getLocalStorage(principal);
  is(
    storage.getItem(data.key),
    data.value,
    "New data survives reinitialization"
  );
  await requestFinished(resetClient(principal));
  is(
    (await requestFinished(getOriginUsage(principal))).usage,
    expectedUsage,
    "New usage is tracked"
  );
  is(
    await readUsageFromUsageFile(usageFile),
    expectedUsage,
    "New usage is persisted"
  );
  ok(!usageJournalFile.exists(), "The usage journal is removed after flushing");

  await requestFinished(clear());
});
