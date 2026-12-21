/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Benchmarks WebTransport streams through the DOM API against the local
// HTTP/3 server's /stream_bench sessions: download and upload throughput on
// one and several concurrent streams, the time to create bidirectional and
// unidirectional streams, the time to the first byte of a minimal
// request/response on a new stream, and the rate of concurrent
// request/response streams.  Each transfer also reports the server process's
// CPU use, as a percentage of one core, to show when the server rather than
// the client limits its throughput.

"use strict";

/* exported perfMetadata */
var perfMetadata = {
  owner: "Network Team",
  name: "WebTransport streams",
  description:
    "XPCShell benchmark of WebTransport stream throughput, creation time and time to first byte against a local server",
  options: {
    default: {
      perfherder: true,
      perfherder_metrics: [
        { name: "download_single", unit: "Mbps", lowerIsBetter: false },
        { name: "download_parallel", unit: "Mbps", lowerIsBetter: false },
        { name: "upload_single", unit: "Mbps", lowerIsBetter: false },
        { name: "upload_parallel", unit: "Mbps", lowerIsBetter: false },
        { name: "server_cpu_down_single", unit: "%", lowerIsBetter: true },
        { name: "server_cpu_down_parallel", unit: "%", lowerIsBetter: true },
        { name: "server_cpu_up_single", unit: "%", lowerIsBetter: true },
        { name: "server_cpu_up_parallel", unit: "%", lowerIsBetter: true },
        { name: "bidi_create_median", unit: "ms", lowerIsBetter: true },
        { name: "bidi_create_p95", unit: "ms", lowerIsBetter: true },
        { name: "uni_create_median", unit: "ms", lowerIsBetter: true },
        { name: "uni_create_p95", unit: "ms", lowerIsBetter: true },
        { name: "ttfb_first", unit: "ms", lowerIsBetter: true },
        { name: "ttfb_median", unit: "ms", lowerIsBetter: true },
        { name: "ttfb_p95", unit: "ms", lowerIsBetter: true },
        { name: "parallel_streams", unit: "streams/s", lowerIsBetter: false },
      ],
      xpcshell_cycles: 13,
      verbose: true,
      try_platform: ["linux", "mac"],
    },
  },
  tags: ["network", "http3", "quic", "webtransport"],
};

// Large enough that throughput isn't dominated by the connection ramping up.
const TRANSFER_SIZE = 256 * 1024 * 1024;
const PARALLEL_TRANSFERS = 4;
const UPLOAD_CHUNK = new Uint8Array(64 * 1024);
const SEQUENTIAL_STREAMS = 500;
// Stays under the server's default limit of 100 concurrent bidirectional
// streams, one of which is the session's CONNECT stream.
const CONCURRENT_STREAMS = 64;
const CONCURRENT_BATCHES = 10;

let gMetrics = {};

registerCleanupFunction(() => {
  Services.prefs.clearUserPref("network.dns.localDomains");
});

add_setup(function () {
  setupWebTransportServer();
});

// Collects the previous case's garbage up front, so its GC slices don't land
// in the middle of this one's measurements.
function collectGarbage() {
  Cu.forceGC();
  Cu.forceCC();
}

function percentile(sorted, fraction) {
  return sorted[
    Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))
  ];
}

function reportTimes(label, times) {
  times.sort((a, b) => a - b);
  gMetrics[`${label}_median`] = percentile(times, 0.5);
  gMetrics[`${label}_p95`] = percentile(times, 0.95);
  info(
    `${label}: median ${gMetrics[`${label}_median`].toFixed(3)}ms, ` +
      `p95 ${gMetrics[`${label}_p95`].toFixed(3)}ms over ${times.length}`
  );
}

function mbps(bytes, ms) {
  return (bytes * 8) / (ms * 1000);
}

async function openSession() {
  collectGarbage();
  const wt = newWebTransport(`https://${host}/stream_bench`);
  await wt.ready;
  return wt;
}

async function closeSession(wt) {
  wt.close();
  await wt.closed;
}

// The response is the server's count of request bytes and its process CPU
// time in microseconds, as big-endian u64s, followed by the requested number
// of zero bytes.
async function readResponse(readable) {
  const reader = readable.getReader();
  const header = new Uint8Array(16);
  let total = 0;
  let firstTime = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    if (firstTime === null) {
      firstTime = ChromeUtils.now();
    }
    if (total < header.length) {
      header.set(
        new Uint8Array(
          value.buffer,
          value.byteOffset,
          Math.min(value.byteLength, header.length - total)
        ),
        total
      );
    }
    total += value.byteLength;
  }
  const headerView = new DataView(header.buffer);
  return {
    firstTime,
    lastTime: ChromeUtils.now(),
    requestLength: Number(headerView.getBigUint64(0)),
    serverCpuUs: Number(headerView.getBigUint64(8)),
    responseLength: total - header.length,
  };
}

// Opens a bidirectional stream, sends the requested response length and
// uploadLength bytes of padding, and reads the response to its end.
async function request(wt, responseLength, uploadLength = 0) {
  const start = ChromeUtils.now();
  const { readable, writable } = await wt.createBidirectionalStream();
  const created = ChromeUtils.now();
  const response = readResponse(readable);

  const writer = writable.getWriter();
  const header = new Uint8Array(8);
  new DataView(header.buffer).setBigUint64(0, BigInt(responseLength));
  writer.write(header);
  for (let sent = 0; sent < uploadLength; sent += UPLOAD_CHUNK.length) {
    await writer.ready;
    writer.write(
      UPLOAD_CHUNK.subarray(
        0,
        Math.min(UPLOAD_CHUNK.length, uploadLength - sent)
      )
    );
  }
  await writer.close();

  const result = await response;
  Assert.equal(
    result.requestLength,
    header.length + uploadLength,
    "server received the whole request"
  );
  Assert.equal(
    result.responseLength,
    responseLength,
    "received the whole response"
  );
  return { start, created, ...result };
}

// Minimal requests on either side of the transfer sample the server's CPU
// time.
async function runTransfer(
  label,
  cpuLabel,
  count,
  responseLength,
  uploadLength
) {
  const wt = await openSession();
  const before = await request(wt, 0);
  const start = ChromeUtils.now();
  await Promise.all(
    Array.from({ length: count }, () =>
      request(wt, responseLength, uploadLength)
    )
  );
  const elapsed = ChromeUtils.now() - start;
  const after = await request(wt, 0);
  const bytes = count * (responseLength + uploadLength);
  gMetrics[label] = mbps(bytes, elapsed);
  gMetrics[cpuLabel] =
    ((after.serverCpuUs - before.serverCpuUs) /
      1000 /
      (after.firstTime - before.firstTime)) *
    100;
  info(
    `${label}: ${count} x ${(bytes / count / 1048576).toFixed(0)}MB in ` +
      `${elapsed.toFixed(1)}ms (${gMetrics[label].toFixed(1)} Mbps), ` +
      `server CPU ${gMetrics[cpuLabel].toFixed(0)}%`
  );
  await closeSession(wt);
}

add_task(async function test_download_single() {
  await runTransfer(
    "download_single",
    "server_cpu_down_single",
    1,
    TRANSFER_SIZE,
    0
  );
});

add_task(async function test_download_parallel() {
  await runTransfer(
    "download_parallel",
    "server_cpu_down_parallel",
    PARALLEL_TRANSFERS,
    TRANSFER_SIZE / PARALLEL_TRANSFERS,
    0
  );
});

add_task(async function test_upload_single() {
  await runTransfer(
    "upload_single",
    "server_cpu_up_single",
    1,
    0,
    TRANSFER_SIZE
  );
});

add_task(async function test_upload_parallel() {
  await runTransfer(
    "upload_parallel",
    "server_cpu_up_parallel",
    PARALLEL_TRANSFERS,
    0,
    TRANSFER_SIZE / PARALLEL_TRANSFERS
  );
});

// Each stream completes a minimal request/response before the next is
// created, so bidi_create covers creation with no other stream in flight,
// and ttfb the round trip from creation to the first response byte.  The
// session's first stream is reported separately as ttfb_first.
add_task(async function test_bidi_create_and_ttfb() {
  const wt = await openSession();
  const createTimes = [];
  const ttfbs = [];
  for (let i = 0; i < SEQUENTIAL_STREAMS; i++) {
    const { start, created, firstTime } = await request(wt, 0);
    createTimes.push(created - start);
    ttfbs.push(firstTime - start);
  }
  gMetrics.ttfb_first = ttfbs[0];
  info(`ttfb_first: ${gMetrics.ttfb_first.toFixed(3)}ms`);
  reportTimes("bidi_create", createTimes);
  reportTimes("ttfb", ttfbs);
  await closeSession(wt);
});

add_task(async function test_uni_create() {
  const wt = await openSession();
  const createTimes = [];
  for (let i = 0; i < SEQUENTIAL_STREAMS; i++) {
    const start = ChromeUtils.now();
    const writer = (await wt.createUnidirectionalStream()).getWriter();
    createTimes.push(ChromeUtils.now() - start);
    // neqo fails the connection when a WebTransport stream's FIN arrives
    // with its header, so send a byte before closing.
    writer.write(new Uint8Array(1));
    await writer.close();
  }
  reportTimes("uni_create", createTimes);
  await closeSession(wt);
});

add_task(async function test_parallel_streams() {
  const wt = await openSession();
  const start = ChromeUtils.now();
  for (let i = 0; i < CONCURRENT_BATCHES; i++) {
    await Promise.all(
      Array.from({ length: CONCURRENT_STREAMS }, () => request(wt, 0))
    );
  }
  const elapsed = ChromeUtils.now() - start;
  const count = CONCURRENT_STREAMS * CONCURRENT_BATCHES;
  gMetrics.parallel_streams = (count * 1000) / elapsed;
  info(
    `parallel_streams: ${count} in batches of ${CONCURRENT_STREAMS} in ` +
      `${elapsed.toFixed(1)}ms (${gMetrics.parallel_streams.toFixed(0)}/s)`
  );
  await closeSession(wt);
});

add_task(function report_metrics() {
  info("perfMetrics", gMetrics);
});
