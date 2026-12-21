/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* global module */
"use strict";

// Loads webtransport_bench.html, served by hooks_webtransport.py, running
// the xpcshell datagram benchmark, and records its metrics.
async function test(context, commands) {
  const url = new URL(context.options.browsertime.url);
  url.searchParams.set("test", "test_datagram_perf.js");

  const driver = context.selenium.driver;
  await driver.manage().setTimeouts({ script: 10 * 60 * 1000 });
  await commands.navigate(url.href);
  const result = await driver.executeAsyncScript(function () {
    const callback = arguments[arguments.length - 1];
    window.benchmarkResult.then(callback);
  });
  if (result.error) {
    throw new Error(result.error);
  }
  await commands.measure.start("data:text/html,WebTransport datagrams");
  commands.measure.addObject(result.metrics);
}

module.exports = {
  test,
  owner: "Network Team",
  name: "WebTransport datagrams in a page",
  description:
    "Runs the WebTransport datagram benchmark (test_datagram_perf.js) in web content against a local server",
  usage: `
  ./mach perftest dom/webtransport/test/perf/perftest_webtransport_datagrams.js --app firefox
  ./mach perftest dom/webtransport/test/perf/perftest_webtransport_datagrams.js --app chrome
  `,
  options: {
    default: {
      hooks: "dom/webtransport/test/perf/hooks_webtransport.py",
      browsertime_cycles: 13,
      browsertime_iterations: 1,
      perfherder: true,
      perfherder_metrics: [
        { name: "small_send", unit: "datagrams/s", lowerIsBetter: false },
        { name: "small_receive", unit: "datagrams/s", lowerIsBetter: false },
        { name: "small_delivered", unit: "%", lowerIsBetter: false },
        { name: "small_latency_first", unit: "ms", lowerIsBetter: true },
        { name: "small_latency_median", unit: "ms", lowerIsBetter: true },
        { name: "small_latency_p95", unit: "ms", lowerIsBetter: true },
        { name: "large_send", unit: "datagrams/s", lowerIsBetter: false },
        { name: "large_receive", unit: "datagrams/s", lowerIsBetter: false },
        { name: "large_delivered", unit: "%", lowerIsBetter: false },
        { name: "large_latency_first", unit: "ms", lowerIsBetter: true },
        { name: "large_latency_median", unit: "ms", lowerIsBetter: true },
        { name: "large_latency_p95", unit: "ms", lowerIsBetter: true },
        {
          name: "flood_small_receive",
          unit: "datagrams/s",
          lowerIsBetter: false,
        },
        { name: "flood_small_delivered", unit: "%", lowerIsBetter: false },
        { name: "flood_small_first", unit: "ms", lowerIsBetter: true },
        {
          name: "flood_large_receive",
          unit: "datagrams/s",
          lowerIsBetter: false,
        },
        { name: "flood_large_delivered", unit: "%", lowerIsBetter: false },
        { name: "flood_large_first", unit: "ms", lowerIsBetter: true },
        { name: "ping_small_median", unit: "ms", lowerIsBetter: true },
        { name: "ping_small_p95", unit: "ms", lowerIsBetter: true },
        { name: "ping_large_median", unit: "ms", lowerIsBetter: true },
        { name: "ping_large_p95", unit: "ms", lowerIsBetter: true },
      ],
    },
  },
};
