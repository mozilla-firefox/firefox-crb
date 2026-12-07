/**
 * Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

add_task(async function test_noShadowDatabase() {
  await requestFinished(clear());

  const shadow = getRelativeFile("webappsstore.sqlite");
  const shadowWAL = getRelativeFile("webappsstore.sqlite-wal");
  const principal = getPrincipal("https://example.com");

  let storage = getLocalStorage(principal);
  storage.setItem("key", "value");
  await requestFinished(reset());

  ok(
    !shadow.exists(),
    "Writing a new LSNG database does not create WebAppsStore"
  );
  ok(!shadowWAL.exists(), "Writing does not create a shadow WAL");

  storage = getLocalStorage(principal);
  is(storage.getItem("key"), "value", "LSNG data survives reinitialization");
  storage.setItem("key", "updated");
  await requestFinished(reset());

  ok(
    !shadow.exists(),
    "Opening an existing LSNG database does not create WebAppsStore"
  );
  ok(!shadowWAL.exists(), "Updating does not create a shadow WAL");

  storage = getLocalStorage(principal);
  is(storage.getItem("key"), "updated", "Updates persist in LSNG");
  await requestFinished(clear());
});
