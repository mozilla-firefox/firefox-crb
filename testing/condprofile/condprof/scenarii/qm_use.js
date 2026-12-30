/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Writes data of a given size into the requested storage types for one
// origin, from the parent process. Arguments: a JSON object with `origin`,
// `storage_types` and `data_size_bytes`, then the Marionette callback.

// 'arguments' is defined by the marionette harness.
/* global arguments, Services, Cu */

const options = JSON.parse(arguments[0]);
const done = arguments[arguments.length - 1];

// Runs in a sandbox for the origin's principal, with the globals the page
// version of this test used.
const PAGE_SCRIPT = `(async () => {
  const errors = [];

  // The write happens outside the upgrade so that it also replaces the value
  // in a database that already exists.
  const putIdb = (name, value) => new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = e => {
      e.target.result.createObjectStore("data", { keyPath: "id" });
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("data", "readwrite");
      tx.objectStore("data").put({ id: "k", value });
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
    req.onerror = () => reject(req.error);
  });

  if (types.includes("idb-v")) {
    await putIdb("quota_test_v", data)
      .catch(e => errors.push("IndexedDB value: " + e));
  }

  if (types.includes("idb-eb")) {
    await putIdb("quota_test_eb", new Blob([data]))
      .catch(e => errors.push("IndexedDB blob: " + e));
  }

  if (types.includes("cache")) {
    try {
      const cache = await caches.open("quota_test");
      // A sandbox has no document, so relative URLs do not resolve.
      await cache.put(origin + "/k", new Response(data));
    } catch (e) { errors.push("Cache API: " + e); }
  }

  if (types.includes("fs")) {
    try {
      const root = await storage.getDirectory();
      const handle = await root.getFileHandle("k", { create: true });
      const writable = await handle.createWritable();
      await writable.write(data);
      await writable.close();
    } catch (e) { errors.push("OPFS: " + e); }
  }

  return errors;
})()`;

function writeLocalStorage(principal, data) {
  // LocalStorage refuses principals that do not come from a content
  // process unless client validation is off.
  const pref = "dom.storage.client_validation";
  const saved = Services.prefs.prefHasUserValue(pref)
    ? Services.prefs.getBoolPref(pref)
    : undefined;
  Services.prefs.setBoolPref(pref, false);
  try {
    const storage = Services.domStorageManager.createStorage(
      null,
      principal,
      principal,
      ""
    );
    storage.setItem("k", data);
  } finally {
    if (saved === undefined) {
      Services.prefs.clearUserPref(pref);
    } else {
      Services.prefs.setBoolPref(pref, saved);
    }
  }
}

async function writeStorage({ origin, storage_types, data_size_bytes }) {
  const principal =
    Services.scriptSecurityManager.createContentPrincipalFromOrigin(origin);
  const data = "x".repeat(data_size_bytes);
  const errors = [];

  if (storage_types.includes("ls")) {
    try {
      writeLocalStorage(principal, data);
    } catch (e) {
      errors.push("localStorage: " + e);
    }
  }

  const sandbox = Cu.Sandbox(principal, {
    wantGlobalProperties: ["indexedDB", "caches", "storage", "fetch", "Blob"],
    forceSecureContext: true,
  });
  try {
    const sandboxOrigin = Cu.getObjectPrincipal(sandbox).origin;
    if (sandboxOrigin !== origin) {
      throw new Error(`Sandbox got principal ${sandboxOrigin}, not ${origin}`);
    }
    sandbox.types = Cu.cloneInto(storage_types, sandbox);
    sandbox.data = data;
    sandbox.origin = origin;
    // The filename restriction is for scripts Firefox loads itself; without
    // the last argument a debug build refuses this harness-provided source.
    errors.push(
      ...(await Cu.evalInSandbox(
        PAGE_SCRIPT,
        sandbox,
        "latest",
        "condprof qm_use page script",
        1,
        false
      ))
    );
  } finally {
    Cu.nukeSandbox(sandbox);
  }
  return errors;
}

writeStorage(options).then(
  errors =>
    done({
      result: errors.length ? 1 : 0,
      result_message: errors.length ? errors.join("; ") : "SUCCESS",
      logs: {},
    }),
  e => done({ result: 1, result_message: String(e), logs: {} })
);
