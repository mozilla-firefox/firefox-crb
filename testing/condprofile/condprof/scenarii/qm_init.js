/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Populates a profile with storage for many origins from the parent process,
// and on desktop gives it the history and the tabs a user who visited them
// would have. Arguments: a JSON object with `origins`, `storage_api`,
// `persisted`, `mobile`, `max_tabs`, `restore_on_demand` and `flush_count`
// (when not null, how many origins get their quota manager metadata written
// back by one explicit flush round, the rest staying dirty), then the
// Marionette callback.
//
// Besides the `now` record the test pages write, every origin gets a
// `conditioned` record that only this script writes, so the test can tell a
// conditioned profile from one its own page load populated.

// 'arguments' is defined by the marionette harness.
/* global arguments, Services, Cu, IOUtils, PathUtils */

const { setTimeout } = ChromeUtils.importESModule(
  "resource://gre/modules/Timer.sys.mjs"
);

const options = JSON.parse(arguments[0]);
const done = arguments[arguments.length - 1];

const SESSION_READY_TIMEOUT_MS = 10000;
const LS_FLUSH_TIMEOUT_MS = 8 * 60 * 1000;
const LS_FLUSH_POLL_MS = 250;
// A step that flushes explicitly needs the periodic flush out of the way.
const MIN_FLUSH_CHECK_INTERVAL_MS = 10 * 60 * 1000;

// Runs in a sandbox for the origin's principal; `api` and `value` are set on
// the sandbox. Writes the same record the test pages write, plus the marker.
const PAGE_SCRIPT = `(async () => {
  if (api === "idb") {
    await new Promise((resolve, reject) => {
      const request = indexedDB.open("now", 1);
      request.onupgradeneeded = event => {
        event.target.result.createObjectStore("now", { keyPath: "id" });
      };
      // The write happens outside the upgrade so that a repeated step, where
      // the database already exists, still touches the origin.
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction("now", "readwrite");
        const store = transaction.objectStore("now");
        store.put({ id: "now", value });
        store.put({ id: "conditioned", value });
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onerror = () => reject(transaction.error);
      };
      request.onerror = () => reject(request.error);
    });
  } else if (api === "cache") {
    const cache = await caches.open("now");
    // A sandbox has no document, so relative URLs do not resolve.
    await cache.put(origin + "/now", new Response(value));
    await cache.put(origin + "/conditioned", new Response(value));
  } else if (api === "fs") {
    const root = await storage.getDirectory();
    for (const name of ["now", "conditioned"]) {
      const handle = await root.getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      await writable.write(value);
      await writable.close();
    }
  } else {
    throw new Error("Unknown storage api " + api);
  }
})()`;

function pageUrl(origin) {
  return `${origin}/${options.storage_api}/`;
}

function writeLocalStorage(principal, value) {
  const storage = Services.domStorageManager.createStorage(
    null,
    principal,
    principal,
    ""
  );
  storage.setItem("wait", "0");
  storage.setItem("now", value);
  storage.setItem("conditioned", value);
}

async function writeWithSandbox(principal, value) {
  const sandbox = Cu.Sandbox(principal, {
    wantGlobalProperties: ["indexedDB", "caches", "storage", "fetch", "Blob"],
    forceSecureContext: true,
  });
  try {
    const sandboxOrigin = Cu.getObjectPrincipal(sandbox).origin;
    if (sandboxOrigin !== principal.origin) {
      throw new Error(
        `Sandbox got principal ${sandboxOrigin}, not ${principal.origin}`
      );
    }
    sandbox.api = options.storage_api;
    sandbox.value = value;
    sandbox.origin = principal.origin;
    // The filename restriction is for scripts Firefox loads itself; without
    // the last argument a debug build refuses this harness-provided source.
    await Cu.evalInSandbox(
      PAGE_SCRIPT,
      sandbox,
      "latest",
      "condprof qm_init page script",
      1,
      false
    );
  } finally {
    Cu.nukeSandbox(sandbox);
  }
}

// LocalStorage writes stay in the parent process until the datastore closes
// or its flush timer fires, so a step that ended here would leave every
// origin to be written at shutdown, or lose them in a dirty shutdown. A
// flush rewrites data.sqlite and removes usage-journal once committed.
function lsFiles(origin) {
  const directory = PathUtils.join(
    PathUtils.profileDir,
    "storage",
    "default",
    origin.replace(/[\\/:*?"<>|]/g, "+"),
    "ls"
  );
  return {
    data: PathUtils.join(directory, "data.sqlite"),
    journal: PathUtils.join(directory, "data.sqlite-journal"),
    usageJournal: PathUtils.join(directory, "usage-journal"),
  };
}

async function lastModified(path) {
  try {
    return (await IOUtils.stat(path)).lastModified;
  } catch (e) {
    return null;
  }
}

async function snapshotLocalStorage() {
  const before = new Map();
  for (const origin of options.origins) {
    before.set(origin, await lastModified(lsFiles(origin).data));
  }
  return before;
}

async function isFlushed(origin, before) {
  const files = lsFiles(origin);
  const modified = await lastModified(files.data);
  if (modified === null || (before !== null && modified <= before)) {
    return false;
  }
  return (
    !(await IOUtils.exists(files.journal)) &&
    !(await IOUtils.exists(files.usageJournal))
  );
}

async function waitForLocalStorageFlush(before) {
  const pending = new Set(options.origins);
  const deadline = Date.now() + LS_FLUSH_TIMEOUT_MS;
  while (pending.size) {
    // The storage objects are unreferenced, but their datastores only close
    // once they are collected.
    Cu.forceGC();
    Cu.forceCC();
    for (const origin of pending) {
      if (await isFlushed(origin, before.get(origin))) {
        pending.delete(origin);
      }
    }
    if (!pending.size) {
      break;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `${pending.size} of ${options.origins.length} origins had not ` +
          `flushed localStorage after ${LS_FLUSH_TIMEOUT_MS} ms`
      );
    }
    await new Promise(resolve => setTimeout(resolve, LS_FLUSH_POLL_MS));
  }
}

// The quota manager IO thread writes each origin's metadata file, cache row
// and access time behind the storage writes; on a slow disk it falls behind
// them and the remainder lands in the shutdown budget. Its queue is FIFO, so
// a request that runs on it, estimate here, resolves once the backlog is done.
function waitForQuotaManagerIdle() {
  const principal =
    Services.scriptSecurityManager.createContentPrincipalFromOrigin(
      options.origins[options.origins.length - 1]
    );
  return new Promise((resolve, reject) => {
    const request = Services.qms.estimate(principal);
    request.callback = () => {
      if (request.resultCode === 0) {
        resolve();
      } else {
        reject(
          new Error(`estimate failed: 0x${request.resultCode.toString(16)}`)
        );
      }
    };
  });
}

function setPref(name, value) {
  if (typeof value === "boolean") {
    Services.prefs.setBoolPref(name, value);
  } else {
    Services.prefs.setIntPref(name, value);
  }
}

function userPref(name) {
  if (!Services.prefs.prefHasUserValue(name)) {
    return undefined;
  }
  return Services.prefs.getPrefType(name) === Services.prefs.PREF_BOOL
    ? Services.prefs.getBoolPref(name)
    : Services.prefs.getIntPref(name);
}

// Runs `fn` with `prefs` set, then restores the user values they had, which
// include the ones the customization put in user.js.
async function withPrefs(prefs, fn) {
  const saved = Object.keys(prefs).map(name => [name, userPref(name)]);
  Object.entries(prefs).forEach(([name, value]) => setPref(name, value));
  try {
    return await fn();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) {
        Services.prefs.clearUserPref(name);
      } else {
        setPref(name, value);
      }
    }
  }
}

// Runs one round of the quota manager's metadata flush, writing back at most
// `batch` dirty origins in the order they became dirty.
async function flushRound(batch) {
  // The flush skips origins modified more recently than the threshold.
  const threshold = Math.max(
    100,
    Services.prefs.getIntPref(
      "dom.quotaManager.originWriteQuiescentThresholdMs"
    )
  );
  await new Promise(resolve => setTimeout(resolve, threshold + 100));
  const prefs = {
    "dom.quotaManager.testing": true,
    "dom.quotaManager.maxOriginsToSaveInOneBatch": batch,
  };
  await withPrefs(
    prefs,
    () =>
      new Promise((resolve, reject) => {
        const request = Services.qms.flushDirtyOriginInfos();
        request.callback = () => {
          if (request.resultCode === 0) {
            resolve();
          } else {
            reject(
              new Error(`flush failed: 0x${request.resultCode.toString(16)}`)
            );
          }
        };
      })
  );
}

function checkPeriodicFlushDisabled() {
  const interval = Services.prefs.getIntPref(
    "dom.quotaManager.originMetadataFlushCheckIntervalMs"
  );
  if (interval < MIN_FLUSH_CHECK_INTERVAL_MS) {
    throw new Error(
      `flush_fraction needs dom.quotaManager.originMetadataFlushCheckIntervalMs ` +
        `>= ${MIN_FLUSH_CHECK_INTERVAL_MS} in the build prefs, not ${interval}`
    );
  }
}

function persist(principal) {
  return new Promise((resolve, reject) => {
    const request = Services.qms.persist(principal);
    request.callback = () => {
      if (request.resultCode === 0) {
        resolve();
      } else {
        reject(
          new Error(`persist failed: 0x${request.resultCode.toString(16)}`)
        );
      }
    };
  });
}

async function writeStorage() {
  const ls = options.storage_api === "ls";
  const before = ls ? await snapshotLocalStorage() : null;
  for (const origin of options.origins) {
    const principal =
      Services.scriptSecurityManager.createContentPrincipalFromOrigin(origin);
    const value = String(Date.now());
    if (ls) {
      writeLocalStorage(principal, value);
    } else {
      await writeWithSandbox(principal, value);
    }
    if (options.persisted) {
      await persist(principal);
    }
  }
  if (ls) {
    await waitForLocalStorageFlush(before);
  }
  await waitForQuotaManagerIdle();
}

async function addHistory() {
  const { PlacesUtils } = ChromeUtils.importESModule(
    "resource://gre/modules/PlacesUtils.sys.mjs"
  );
  await PlacesUtils.history.insertMany(
    options.origins.map(origin => ({
      url: pageUrl(origin),
      title: origin,
      visits: [{ transition: PlacesUtils.history.TRANSITIONS.LINK }],
    }))
  );
}

async function setSession() {
  const { SessionStore } = ChromeUtils.importESModule(
    "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs"
  );
  const { SessionSaver } = ChromeUtils.importESModule(
    "moz-src:///browser/components/sessionstore/SessionSaver.sys.mjs"
  );
  const { E10SUtils } = ChromeUtils.importESModule(
    "resource://gre/modules/E10SUtils.sys.mjs"
  );

  const tabs = options.origins.slice(0, options.max_tabs).map(origin => ({
    entries: [
      {
        url: pageUrl(origin),
        title: origin,
        triggeringPrincipal_base64: E10SUtils.SERIALIZED_SYSTEMPRINCIPAL,
      },
    ],
    index: 1,
  }));
  const state = { windows: [{ tabs, selected: 1 }] };

  const window = Services.wm.getMostRecentBrowserWindow();
  const ready = new Promise(resolve => {
    window.addEventListener("SSWindowStateReady", resolve, { once: true });
    window.setTimeout(resolve, SESSION_READY_TIMEOUT_MS);
  });
  SessionStore.setBrowserState(JSON.stringify(state));
  await ready;

  // The test reads these from prefs.js, which a dirty shutdown would never
  // flush, so write them out now along with the session.
  Services.prefs.setBoolPref(
    "browser.sessionstore.restore_on_demand",
    options.restore_on_demand
  );
  Services.prefs.setIntPref("browser.sessionstore.max_resumed_crashes", -1);
  Services.prefs.savePrefFile(null);
  await SessionSaver.run();
  return tabs.length;
}

(async () => {
  const explicitFlush =
    options.flush_count !== null && options.flush_count !== undefined;
  if (explicitFlush) {
    checkPeriodicFlushDisabled();
    // Whatever is dirty already (the chrome origin, for one) would otherwise
    // take slots in the counted round below.
    await flushRound(0x7fffffff);
  }
  // LocalStorage refuses principals that do not come from a content process
  // unless client validation is off.
  const ls = options.storage_api === "ls";
  await withPrefs(
    ls ? { "dom.storage.client_validation": false } : {},
    writeStorage
  );
  let tabs = 0;
  if (!options.mobile) {
    await addHistory();
    tabs = await setSession();
  }
  let flushed = null;
  if (explicitFlush) {
    // Last, so that nothing (the selected tab loading its origin, for one)
    // dirties a flushed origin again before the kill.
    if (options.flush_count > 0) {
      await flushRound(options.flush_count);
    }
    flushed = options.flush_count;
  }
  return {
    result: 0,
    origins: options.origins.length,
    flushed,
    tabs,
    logs: {},
  };
})().then(done, e => done({ result: 1, result_message: String(e), logs: {} }));
