/**
 * Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

async function openDatabase(principal) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.openForPrincipal(principal, "retained-database");
    let created = false;
    request.onupgradeneeded = () => {
      created = true;
      request.result.createObjectStore("store");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      request.result.close();
      resolve(created);
    };
  });
}

async function useCaches(principal, expression) {
  const sandbox = new Cu.Sandbox(principal, {
    wantGlobalProperties: ["caches"],
  });
  try {
    const result = await new Promise((resolve, reject) => {
      sandbox.resolve = resolve;
      sandbox.reject = reject;
      Cu.evalInSandbox(
        `${expression}.then(value => resolve(JSON.stringify(value)), reject);`,
        sandbox
      );
    });
    return JSON.parse(result);
  } finally {
    Cu.nukeSandbox(sandbox);
  }
}

add_task(async function test_legacyPreferenceRecovery() {
  ok(
    Services.domStorageManager.nextGenLocalStorageEnabled,
    "LSNG is always used"
  );
  await requestFinished(clear());

  const principal = getPrincipal("https://example.com");
  const otherPrincipal = getPrincipal("https://example.org");
  const idbOnlyPrincipal = getPrincipal("https://example.net");

  ok(await openDatabase(principal), "A fresh origin can initialize IndexedDB");
  await useCaches(principal, 'caches.open("retained-cache").then(() => true)');
  getLocalStorage(otherPrincipal).setItem("key", "unrelated");
  ok(
    await openDatabase(idbOnlyPrincipal),
    "An IndexedDB-only origin is created"
  );
  await requestFinished(reset());

  ok(
    !(await openDatabase(principal)),
    "Without webappsstore.sqlite nothing is reset"
  );
  ok(
    !(await openDatabase(idbOnlyPrincipal)),
    "An IndexedDB-only origin survives a restart without webappsstore.sqlite"
  );
  await requestFinished(reset());
  ok(
    !(await openDatabase(idbOnlyPrincipal)),
    "An IndexedDB-only origin survives a second restart"
  );
  await requestFinished(reset());

  const webAppsStoreFile = getRelativeFile("webappsstore.sqlite");
  webAppsStoreFile.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o644);

  ok(
    await openDatabase(idbOnlyPrincipal),
    "An IndexedDB-only origin is reset once webappsstore.sqlite exists"
  );
  getLocalStorage(principal).setItem("key", "fresh");
  ok(
    await openDatabase(principal),
    "Missing LSNG resets IndexedDB with the origin"
  );
  Assert.deepEqual(
    await useCaches(principal, "caches.keys()"),
    [],
    "Cache data is also reset"
  );
  is(
    getLocalStorage(otherPrincipal).getItem("key"),
    "unrelated",
    "Other origins survive"
  );
  ok(!webAppsStoreFile.exists(), "Recovery removes webappsstore.sqlite");

  await useCaches(principal, 'caches.open("new-cache").then(() => true)');
  await requestFinished(reset());

  is(
    getLocalStorage(principal).getItem("key"),
    "fresh",
    "Recovery does not repeat"
  );
  ok(
    !(await openDatabase(idbOnlyPrincipal)),
    "An IndexedDB-only origin is not reset again once the file is gone"
  );
  ok(
    !(await openDatabase(principal)),
    "New IndexedDB data survives reinitialization"
  );
  Assert.deepEqual(
    await useCaches(principal, "caches.keys()"),
    ["new-cache"],
    "New Cache data survives reinitialization"
  );

  getLocalStorage(principal).removeItem("key");
  await requestFinished(reset());
  is(
    getLocalStorage(principal).length,
    0,
    "An initialized empty LSNG database is valid"
  );
  ok(!(await openDatabase(principal)), "Empty LSNG preserves IndexedDB");
  Assert.deepEqual(
    await useCaches(principal, "caches.keys()"),
    ["new-cache"],
    "Empty LSNG preserves Cache data"
  );

  await requestFinished(reset());
  getRelativeFile("storage/default/https+++example.com/ls/data.sqlite").remove(
    false
  );
  webAppsStoreFile.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o644);

  getLocalStorage(principal).setItem("key", "recovered again");
  ok(
    await openDatabase(principal),
    "A missing database also resets IndexedDB when ls exists"
  );
  Assert.deepEqual(
    await useCaches(principal, "caches.keys()"),
    [],
    "A missing database also resets Cache data"
  );
  is(
    getLocalStorage(otherPrincipal).getItem("key"),
    "unrelated",
    "The other origin is still intact"
  );

  ok(!webAppsStoreFile.exists(), "Repeated recovery removes the file again");

  await requestFinished(clear());
});
