/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Times brotli decoding through the "br" stream converter, the path HTTP
// responses take (nsHTTPCompressConv), with the input fed in chunks as a
// channel would.  The two streams decode to the same 4 MiB of text, built by
// data/brotli-perf-gen.py and compressed with lgwin 22.  The q5 stream is a
// single metablock; the q1 stream has a metablock per 128 KiB of output, so
// the decoder regrows its ring buffer through every power of two up to the
// 4 MiB window while decoding it.  The difference between the two is the cost
// of that regrowth under this process's allocator.  The median time and the
// soft page faults per decode are logged and reported through perfMetrics;
// the assertions only check the decoded output.  The fault count includes
// whatever else the process does meanwhile, so it is approximate.

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs"
);

const DECODED_LENGTH = 4 * 1024 * 1024;
const DECODED_SHA256 =
  "0d68036fe70c58c7144120a9abeb56f4bedbb5c5fc2728c3f116bf9875cd229c";
const STREAMS = ["q1", "q5"];
const CHUNK_SIZES = [16384, 65536];
const ITERATIONS = 10;

const streamConv = Cc["@mozilla.org/streamConverters;1"].getService(
  Ci.nsIStreamConverterService
);

async function readStream(name) {
  let file = do_get_file(`data/brotli-perf-${name}.br`);
  return IOUtils.read(file.path);
}

// Soft page faults of this process so far (getrusage), or null where the
// reporter does not exist.
function minorFaults() {
  if (AppConstants.platform == "win") {
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    let value = null;
    Cc["@mozilla.org/memory-reporter-manager;1"]
      .getService(Ci.nsIMemoryReporterManager)
      .getReports(
        (process, path, kind, units, amount) => {
          if (path == "page-faults-soft") {
            value = amount;
          }
        },
        null,
        () => resolve(value),
        null,
        false
      );
  });
}

// Decodes `compressed` through the converter in `chunkSize` pieces and
// returns the decoded length and SHA-256.
function decode(compressed, chunkSize) {
  return new Promise((resolve, reject) => {
    let hash = Cc["@mozilla.org/security/hash;1"].createInstance(
      Ci.nsICryptoHash
    );
    hash.init(Ci.nsICryptoHash.SHA256);
    let length = 0;
    let listener = {
      onStartRequest() {},
      onDataAvailable(request, stream, offset, count) {
        hash.updateFromStream(stream, count);
        length += count;
      },
      onStopRequest(request, status) {
        if (!Components.isSuccessCode(status)) {
          reject(new Error(`decode failed: ${status.toString(16)}`));
          return;
        }
        let digest = hash.finish(false);
        let hex = Array.from(digest, c =>
          c.charCodeAt(0).toString(16).padStart(2, "0")
        ).join("");
        resolve({ length, hex });
      },
    };
    let conv = streamConv.asyncConvertData(
      "br",
      "uncompressed",
      listener,
      null
    );
    conv.onStartRequest(null);
    for (let offset = 0; offset < compressed.length; offset += chunkSize) {
      let piece = compressed.subarray(offset, offset + chunkSize);
      let input = Cc[
        "@mozilla.org/io/arraybuffer-input-stream;1"
      ].createInstance(Ci.nsIArrayBufferInputStream);
      input.setData(piece.buffer, piece.byteOffset, piece.byteLength);
      conv.onDataAvailable(null, input, offset, piece.byteLength);
    }
    conv.onStopRequest(null, Cr.NS_OK);
  });
}

function median(values) {
  let sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

add_task(async function test_brotli_decode_perf() {
  let metrics = {};
  for (let name of STREAMS) {
    let compressed = await readStream(name);
    for (let chunkSize of CHUNK_SIZES) {
      // Warm up: allocator state and code are then as for a later decode.
      let first = await decode(compressed, chunkSize);
      equal(first.length, DECODED_LENGTH, `${name}: decoded length`);
      equal(first.hex, DECODED_SHA256, `${name}: decoded content`);

      let times = [];
      let faultsBefore = await minorFaults();
      for (let i = 0; i < ITERATIONS; i++) {
        let start = ChromeUtils.now();
        let result = await decode(compressed, chunkSize);
        times.push(ChromeUtils.now() - start);
        equal(result.length, DECODED_LENGTH, `${name}: decoded length`);
        equal(result.hex, DECODED_SHA256, `${name}: decoded content`);
      }
      let faultsAfter = await minorFaults();

      let med = median(times);
      let faults =
        faultsBefore === null
          ? null
          : Math.round((faultsAfter - faultsBefore) / ITERATIONS);
      let label = `${name}_${chunkSize / 1024}k`;
      info(
        `${label}: median ${med.toFixed(2)} ms, min ${Math.min(...times).toFixed(2)} ms, ` +
          `${(DECODED_LENGTH / med / 1000).toFixed(0)} MB/s` +
          (faults === null ? "" : `, ${faults} minor faults per decode`)
      );
      metrics[`${label}_median_ms`] = med;
      if (faults !== null) {
        metrics[`${label}_faults`] = faults;
      }
    }
  }
  info("perfMetrics", metrics);
});

/* exported perfMetadata */
var perfMetadata = {
  owner: "Network Team",
  name: "Brotli Decode",
  description:
    "Time and page faults for decoding brotli streams through nsHTTPCompressConv.",
  longDescription: `
  Decodes the same 4 MiB of text from a brotli stream of a single metablock and
  from one of a metablock per 128 KiB, with the compressed input fed in chunks
  as a channel would, and reports the median decode time and the soft page
  faults per decode.  The multi-metablock stream makes the decoder regrow its
  ring buffer up to the window, which shows how the allocator copes with that.
  `,
  supportedBrowsers: ["Firefox"],
  supportedPlatforms: ["Desktop"],
  options: {
    default: {
      perfherder: true,
      perfherder_metrics: STREAMS.flatMap(name =>
        CHUNK_SIZES.flatMap(chunkSize => {
          let label = `${name}_${chunkSize / 1024}k`;
          return [
            {
              name: `${label}_median_ms`,
              unit: "ms",
              shouldAlert: false,
              lowerIsBetter: true,
            },
            {
              name: `${label}_faults`,
              unit: "faults",
              shouldAlert: false,
              lowerIsBetter: true,
            },
          ];
        })
      ),
    },
  },
};
