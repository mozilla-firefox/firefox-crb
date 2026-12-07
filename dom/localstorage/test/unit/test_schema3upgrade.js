/**
 * Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

add_task(async function testSteps() {
  const url = "http://example.com";
  const principal = getPrincipal(url);
  const otherPrincipal = getPrincipal("http://unrelated.example.org");

  info("Setting pref");

  Services.prefs.setBoolPref("dom.storage.next_gen", true);

  info("Clearing");

  let request = clear();
  await requestFinished(request);

  const database = getSimpleDatabase(principal, "default");
  await requestFinished(database.open("data"));
  await requestFinished(database.close());
  getLocalStorage(otherPrincipal).setItem("key", "unrelated");
  await requestFinished(reset());

  info("Installing package");

  // The profile contains one initialized origin directory with local
  // storage data, local storage archive, a script for origin initialization,
  // the storage database and the web apps store database:
  // - storage/default/http+++example.com
  // - storage/ls-archive.sqlite
  // - create_db.js
  // - storage.sqlite
  // - webappsstore.sqlite
  // The file create_db.js in the package was run locally (with a build with
  // local storage archive version 1 and database schema version 2),
  // specifically it was temporarily added to xpcshell.toml and then executed:
  //   mach xpcshell-test --interactive dom/localstorage/test/unit/create_db.js
  // Note: to make it become the profile in the test, additional manual steps
  // are needed.
  // 1. Remove the folder "storage/temporary".
  installPackage("schema3upgrade_profile", true);

  const storage = getLocalStorage(principal);
  storage.open();
  is(storage.getItem("foo"), null, "The retired schema is not migrated");
  ok(
    getRelativeFile("storage/default/http+++example.com/sdb").exists(),
    "Recovery preserves the other storage client for the origin"
  );
  is(
    getLocalStorage(otherPrincipal).getItem("key"),
    "unrelated",
    "Recovery preserves unrelated origins"
  );

  storage.setItem("new-key", "new-value");
  await requestFinished(reset());
  is(
    getLocalStorage(principal).getItem("new-key"),
    "new-value",
    "The origin persists new data without repeating recovery"
  );
});
