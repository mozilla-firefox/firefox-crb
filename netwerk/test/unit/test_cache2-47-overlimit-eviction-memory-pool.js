"use strict";

// Entries sitting idle in the memory pool keep their file handles open.  Check
// that over-limit eviction can still remove them when there is nothing else to
// evict.

const kCapacityKB = 1024;
const kEntrySize = 20 * 1024;
const kNumFillEntries = 60;

// Entries can't be purged while they are referenced or have writes pending, so
// keep adding entries until eviction has had a chance to work.
const kMaxExtraEntries = 20;
const kExtraEntryDelayMs = 500;

const data = "x".repeat(kEntrySize);

function url(index) {
  return `http://entry${index}/`;
}

function writeEntry(index) {
  return new Promise(resolve => {
    asyncOpenCacheEntry(
      url(index),
      "disk",
      Ci.nsICacheStorage.OPEN_TRUNCATE,
      null,
      (status, entry) => {
        Assert.equal(status, Cr.NS_OK);
        try {
          entry.setMetaDataElement("meta", "m");
          let stream = entry.openOutputStream(0, -1);
          stream.write(data, data.length);
          stream.close();
          entry.setValid();
        } catch (e) {
          info(`writing entry ${index} failed: ${e}`);
        }
        entry.dismiss();
        resolve();
      }
    );
  });
}

function getDiskUsage() {
  return new Promise(resolve => {
    Services.cache2.asyncGetDiskConsumption({
      onNetworkCacheDiskConsumption: resolve,
      QueryInterface: ChromeUtils.generateQI([
        "nsICacheStorageConsumptionObserver",
        "nsISupportsWeakReference",
      ]),
    });
  });
}

add_setup(async function () {
  do_get_profile();
  Services.prefs.setBoolPref("browser.cache.disk.smart_size.enabled", false);
  Services.prefs.setIntPref("browser.cache.disk.capacity", kCapacityKB);
  await new Promise(wait_for_cache_index);
});

add_task(async function test_evict_entries_in_memory_pool() {
  let count = 0;
  while (count < kNumFillEntries) {
    await writeEntry(count++);
  }

  let usage;
  for (let i = 0; i < kMaxExtraEntries; i++) {
    // An entry stays referenced until its handle is collected.
    Cu.forceGC();
    await new Promise(resolve => do_timeout(kExtraEntryDelayMs, resolve));
    await writeEntry(count++);
    usage = await getDiskUsage();
    if (usage <= kCapacityKB * 1024) {
      break;
    }
  }
  info(`disk usage ${usage} after ${count} entries`);
  Assert.lessOrEqual(usage, kCapacityKB * 1024, "Cache is within its limit");

  await writeEntry(count);
  await flush_cache2_io();
  let storage = Services.cache2.diskCacheStorage(
    Services.loadContextInfo.default
  );
  Assert.ok(
    storage.exists(Services.io.newURI(url(count)), ""),
    "A new entry is cached"
  );
});
