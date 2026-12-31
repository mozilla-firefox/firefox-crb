/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Checks that the brotli and zstd converters keep a large window for the next
// response, and when they let go of it, by its memory report.  The streams
// decode to 4 MiB.

const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

const IDLE_PREF = "network.http.decoder_window_cache_idle_ms";
const DECODED_LENGTH = 4 * 1024 * 1024;

const streams = {};

// A zstd frame of 128 KiB run-length blocks, with a 2 MiB window and no content
// size.
function zstdFrame() {
  const BLOCK = 128 * 1024;
  let bytes = [0x28, 0xb5, 0x2f, 0xfd, 0, (21 - 10) << 3];
  for (let left = DECODED_LENGTH; left > 0; left -= BLOCK) {
    let header = (BLOCK << 3) | (1 << 1) | (left == BLOCK ? 1 : 0);
    bytes.push(header & 0xff, (header >> 8) & 0xff, header >> 16, 0x61);
  }
  return new Uint8Array(bytes);
}

function cachedBytes() {
  return new Promise(resolve => {
    let bytes = 0;
    Cc["@mozilla.org/memory-reporter-manager;1"]
      .getService(Ci.nsIMemoryReporterManager)
      .getReports(
        (process, path, kind, units, amount) => {
          if (path == "explicit/network/decoder-window-cache") {
            bytes += amount;
          }
        },
        null,
        () => resolve(bytes),
        null,
        false
      );
  });
}

async function waitForCached(expected) {
  await TestUtils.waitForCondition(
    async () => (await cachedBytes()) > 0 == expected,
    `a window should ${expected ? "" : "not "}be cached`
  );
}

function decode(encoding) {
  let compressed = streams[encoding];
  let length = 0;
  let status;
  let conv = Cc["@mozilla.org/streamConverters;1"]
    .getService(Ci.nsIStreamConverterService)
    .asyncConvertData(
      encoding,
      "uncompressed",
      {
        onStartRequest() {},
        onDataAvailable(request, stream, offset, count) {
          length += NetUtil.readInputStream(stream, count).byteLength;
        },
        onStopRequest(request, aStatus) {
          status = aStatus;
        },
      },
      null
    );
  let input = Cc["@mozilla.org/io/arraybuffer-input-stream;1"].createInstance(
    Ci.nsIArrayBufferInputStream
  );
  input.setData(
    compressed.buffer,
    compressed.byteOffset,
    compressed.byteLength
  );
  conv.onStartRequest(null);
  conv.onDataAvailable(null, input, 0, compressed.byteLength);
  conv.onStopRequest(null, Cr.NS_OK);
  equal(status, Cr.NS_OK);
  equal(length, DECODED_LENGTH);
}

add_setup(async function () {
  let file = do_get_file("data/brotli-perf-q5.br");
  streams.br = await IOUtils.read(file.path);
  streams.zstd = zstdFrame();
  registerCleanupFunction(() => Services.prefs.clearUserPref(IDLE_PREF));
});

// First, since a pending expiry keeps the delay it was scheduled with.
add_task(async function test_expiry() {
  Services.prefs.setIntPref(IDLE_PREF, 1000);
  for (let encoding in streams) {
    decode(encoding);
    await waitForCached(true);
    await waitForCached(false);
  }
  Services.prefs.setIntPref(IDLE_PREF, 600000);
});

add_task(async function test_reuse_and_memory_pressure() {
  for (let encoding in streams) {
    decode(encoding);
    await waitForCached(true);
    let cached = await cachedBytes();
    Assert.greaterOrEqual(cached, encoding == "br" ? DECODED_LENGTH : 2 << 20);
    // Reused, not added to.
    decode(encoding);
    equal(await cachedBytes(), cached);

    Services.obs.notifyObservers(null, "memory-pressure", "heap-minimize");
    equal(await cachedBytes(), 0, "memory pressure should free it");
  }
});

add_task(async function test_shared() {
  decode("br");
  let cached = await cachedBytes();
  decode("zstd");
  equal(await cachedBytes(), cached, "zstd should use the block brotli left");
  Services.obs.notifyObservers(null, "memory-pressure", "heap-minimize");
});

add_task(async function test_disabled() {
  Services.prefs.setIntPref(IDLE_PREF, 0);
  for (let encoding in streams) {
    decode(encoding);
    equal(await cachedBytes(), 0);
  }
});
