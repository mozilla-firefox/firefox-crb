/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* global module */
"use strict";

// Loads webtransport_bench.html, served by hooks_webtransport.py, running
// the xpcshell stream benchmark, and records its metrics.
async function test(context, commands) {
  const url = new URL(context.options.browsertime.url);
  url.searchParams.set("test", "test_stream_perf.js");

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
  await commands.measure.start("data:text/html,WebTransport streams");
  commands.measure.addObject(result.metrics);
}

module.exports = {
  test,
  owner: "Network Team",
  name: "WebTransport streams in a page",
  description:
    "Runs the WebTransport stream benchmark (test_stream_perf.js) in web content against a local server",
  usage: `
  ./mach perftest dom/webtransport/test/perf/perftest_webtransport_streams.js --app firefox
  ./mach perftest dom/webtransport/test/perf/perftest_webtransport_streams.js --app chrome
  `,
  options: {
    default: {
      hooks: "dom/webtransport/test/perf/hooks_webtransport.py",
      browsertime_cycles: 13,
      browsertime_iterations: 1,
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
    },
  },
};
