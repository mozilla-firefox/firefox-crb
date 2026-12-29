/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Compression dictionaries must be cleared along with cookies, including the
 * ones that are only on disk because their origin hasn't been used since the
 * browser started.
 */

"use strict";

const { NodeHTTPSServer } = ChromeUtils.importESModule(
  "resource://testing-common/NodeServer.sys.mjs"
);

const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

const { CLEAR_COOKIES } = Ci.nsIClearDataService;

const HOSTS = [
  "localhost",
  "foo.example.com",
  "alt1.example.com",
  "alt2.example.com",
];

const testing = Services.cache2.QueryInterface(Ci.nsICacheTesting);

let server;

add_setup(async function () {
  do_get_profile();
  Services.prefs.setBoolPref("network.http.dictionaries.enable", true);
  Services.prefs.setBoolPref(
    "network.http.dictionaries.require_built_in_root",
    false
  );
  Services.prefs.setCharPref("network.dns.localDomains", HOSTS.join(","));
  // Avoids an async proxy lookup, so that asyncOpen() looks for a dictionary.
  Services.prefs.setIntPref("network.proxy.type", 0);

  server = new NodeHTTPSServer();
  await server.start();
  registerCleanupFunction(async () => {
    await server.stop();
    Services.prefs.clearUserPref("network.http.dictionaries.enable");
    Services.prefs.clearUserPref(
      "network.http.dictionaries.require_built_in_root"
    );
    Services.prefs.clearUserPref("network.dns.localDomains");
    Services.prefs.clearUserPref("network.proxy.type");
  });

  await server.registerPathHandler("/dict", (request, response) => {
    let status = request.headers["if-none-match"] ? 304 : 200;
    response.writeHead(status, {
      "Content-Type": "application/octet-stream",
      "Use-As-Dictionary": `match="/content*", type=raw`,
      "Cache-Control": "max-age=3600",
      ETag: "dictionary",
    });
    response.end(status == 200 ? "DICTIONARY_CONTENT" : "");
  });

  await server.registerPathHandler("/content", (request, response) => {
    global.availableDictionary =
      request.headers["available-dictionary"] || null;
    response.writeHead(200, {
      "Content-Type": "text/plain",
      "Cache-Control": "no-store",
    });
    response.end("CONTENT", "binary");
  });
});

function load(host, path, loadFlags = Ci.nsIRequest.LOAD_NORMAL) {
  let chan = NetUtil.newChannel({
    uri: `https://${host}:${server.port()}${path}`,
    loadUsingSystemPrincipal: true,
    contentPolicyType: Ci.nsIContentPolicy.TYPE_DOCUMENT,
  });
  chan.loadFlags |= loadFlags;
  return new Promise(resolve => {
    let onStop = request => {
      Assert.equal(request.status, Cr.NS_OK, `Loaded ${request.name}`);
      resolve();
    };
    chan.asyncOpen(new ChannelListener(onStop, null, CL_ALLOW_UNKNOWN_CL));
  });
}

async function offeredDictionary(host) {
  await server.execute("global.availableDictionary = null");
  await load(host, "/content");
  return server.execute("global.availableDictionary");
}

// Uses a new URL every time: replacing a cached dictionary also removes the old
// one asynchronously, by its URL.
let dictionaryCount = 0;
async function storeDictionary(host) {
  let path = `/dict?${dictionaryCount++}`;
  await load(host, path);
  return path;
}

async function readEntries() {
  let dir = PathUtils.join(getDiskCacheDirectory().path, "entries");
  let contents = "";
  for (let path of await IOUtils.getChildren(dir)) {
    let bytes = await IOUtils.read(path).catch(() => new Uint8Array());
    contents += new TextDecoder("latin1").decode(bytes);
  }
  return contents;
}

async function hostsOnDisk() {
  let contents = await readEntries();
  return HOSTS.filter(host => contents.includes(`~dict:,:https://${host}:`));
}

// Collects finished channels, which can keep entries alive, and waits until the
// released entries have been written.
function waitForHostsOnDisk(hosts) {
  return TestUtils.waitForCondition(
    async () => {
      gc();
      await flush_cache2_io();
      return (await hostsOnDisk()).join() == hosts.join();
    },
    `Dictionaries on disk: ${hosts}`,
    100,
    150
  );
}

// Leaves the dictionaries only on disk, like after a restart.
async function forgetDictionariesInMemory(hosts) {
  // Dropping an origin while its entry is being opened dooms the entry.
  await flush_cache2_io();
  testing.clearDictionaryCacheMemory();
  await waitForHostsOnDisk(hosts);
  // Entries can only be purged from memory once they've been written.
  await flush_cache2_io();
}

function clearWith(method, ...args) {
  return new Promise(resolve => {
    Services.clearData[method](...args, failed => {
      Assert.equal(failed, 0, `${method} succeeded`);
      resolve();
    });
  });
}

const HOUR_USEC = 60 * 60 * 1000 * 1000;

const CLEARS = {
  all: () => clearWith("deleteData", CLEAR_COOKIES),
  host: host => clearWith("deleteDataFromHost", host, true, CLEAR_COOKIES),
  site: host => clearWith("deleteDataFromSite", host, {}, true, CLEAR_COOKIES),
  range: () => {
    let now = Date.now() * 1000;
    return clearWith(
      "deleteDataInTimeRange",
      now - HOUR_USEC,
      now,
      true,
      CLEAR_COOKIES
    );
  },
};

add_task(async function test_in_memory() {
  for (let [name, clear] of Object.entries(CLEARS)) {
    await storeDictionary("localhost");
    Assert.ok(await offeredDictionary("localhost"), `${name}: offered before`);
    await clear("localhost");
    Assert.equal(
      await offeredDictionary("localhost"),
      null,
      `${name}: not offered after`
    );
  }
});

add_task(async function test_load_before_eviction() {
  await storeDictionary("localhost");
  await forgetDictionariesInMemory(["localhost"]);

  // The index still has the entry when the load looks for it, but it's gone
  // when the load opens it.
  testing.suspendCacheIOThread(0);
  await CLEARS.all();
  let stored = storeDictionary("localhost");
  testing.resumeCacheIOThread();
  await load("localhost", await stored, Ci.nsIRequest.VALIDATE_ALWAYS);
  Assert.ok(await offeredDictionary("localhost"), "Offered after a 304");
  await forgetDictionariesInMemory(["localhost"]);
  Assert.ok(await offeredDictionary("localhost"), "It was written to disk");
});

add_task(async function test_clear_during_read() {
  await CLEARS.all();
  await storeDictionary("localhost");
  await forgetDictionariesInMemory(["localhost"]);

  // The eviction runs after the load has opened the entry, but before its
  // metadata has been read.
  testing.suspendCacheIOThread(0);
  let loaded = load("localhost", "/content");
  await CLEARS.all();
  testing.resumeCacheIOThread();
  await loaded;
  Assert.equal(await offeredDictionary("localhost"), null, "Not offered");

  await storeDictionary("localhost");
  await forgetDictionariesInMemory(["localhost"]);
  Assert.ok(await offeredDictionary("localhost"), "A new one is on disk");
});

add_task(async function test_only_on_disk() {
  for (let host of HOSTS) {
    await storeDictionary(host);
  }
  await forgetDictionariesInMemory(HOSTS);

  let [bySite, byHost, kept, byRange] = HOSTS;

  await CLEARS.host(byHost);
  Assert.equal(await offeredDictionary(byHost), null, "Cleared by host");

  await CLEARS.site(bySite);
  Assert.equal(await offeredDictionary(bySite), null, "Cleared by site");

  Assert.deepEqual(await hostsOnDisk(), [kept, byRange], "Others are kept");
  Assert.ok(await offeredDictionary(kept), "Another host is still offered");

  await CLEARS.range();
  Assert.equal(await offeredDictionary(byRange), null, "Cleared by range");
  await waitForHostsOnDisk([]);
});

add_task(async function test_index_not_up_to_date() {
  let [reused, cleared] = HOSTS;
  let oldPath = await storeDictionary(reused);
  await storeDictionary(cleared);
  await forgetDictionariesInMemory([reused, cleared]);
  testing.shutdownCacheForTesting();

  let index = getDiskCacheDirectory();
  index.append("index");
  if (index.exists()) {
    index.remove(false);
  }
  testing.startupCacheForTesting();
  await CLEARS.all();
  // This must not pick up the old dictionaries of the host.
  let newPath = await storeDictionary(reused);

  await new Promise(wait_for_cache_index);
  await waitForHostsOnDisk([reused]);
  let contents = await readEntries();
  let origin = `https://${reused}:${server.port()}`;
  Assert.ok(contents.includes(`${origin}${newPath}\0|`), "New one is kept");
  Assert.ok(!contents.includes(`${origin}${oldPath}\0|`), "Old one is gone");
});

add_task(async function test_quit_before_index_is_up_to_date() {
  let marker = "~dict:,:https://quit.example.com/";
  let hasEntry = async () => (await readEntries()).includes(marker);
  let open = (spec, idExtension, callback) =>
    new Promise(resolve => {
      Services.cache2
        .diskCacheStorage(Services.loadContextInfo.default)
        .asyncOpenURI(
          Services.io.newURI(spec),
          idExtension,
          Ci.nsICacheStorage.OPEN_TRUNCATE,
          {
            onCacheEntryCheck: () => Ci.nsICacheEntryOpenCallback.ENTRY_WANTED,
            onCacheEntryAvailable(entry) {
              callback?.(entry);
              resolve();
            },
          }
        );
    });

  // The channels' DictionaryCache isn't reachable after the restart in the
  // previous task, so this creates the entry itself.
  await open("https://quit.example.com/", "dict:", entry => {
    entry.setContentType(Ci.nsICacheEntry.CONTENT_TYPE_DICTIONARY);
    entry.setMetaDataElement("https://quit.example.com/dict", "dictionary");
    entry.metaDataReady();
  });
  await TestUtils.waitForCondition(hasEntry, "Entry on disk", 100, 150);

  testing.shutdownCacheForTesting();
  let index = getDiskCacheDirectory();
  index.append("index");
  if (index.exists()) {
    index.remove(false);
  }
  testing.startupCacheForTesting();
  await CLEARS.all();
  testing.shutdownCacheForTesting();
  Assert.ok(await hasEntry(), "Quit before it was evicted");

  testing.startupCacheForTesting();
  await open("https://other.example.com/", "");
  await new Promise(wait_for_cache_index);
  await flush_cache2_io();
  Assert.ok(!(await hasEntry()), "Evicted after the restart");
  let files = await IOUtils.getChildren(getDiskCacheDirectory().path);
  Assert.ok(
    !files.some(path => PathUtils.filename(path).startsWith("de_")),
    "The eviction is finished"
  );
});
