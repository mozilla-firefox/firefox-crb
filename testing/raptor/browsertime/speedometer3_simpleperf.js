/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { logTest, logTask } = require("./utils/profiling");
const {
  pullJitMarkerFiles,
  startChromiumSimpleperf,
  startChromiumTrace,
} = require("./utils/simpleperf");

module.exports = logTest(
  "speedometer 3 test",

  async function (context, commands) {
    context.log.info("Profiling Speedometer 3 Workloads with Simpleperf");

    const page_cycle_delay = context.options.browsertime.page_cycle_delay;
    const post_startup_delay = context.options.browsertime.post_startup_delay;
    const page_timeout = context.options.timeouts.pageLoad;
    const iteration_count = context.options.browsertime.iteration_count;

    const suites = [
      "TodoMVC-JavaScript-ES5",
      "TodoMVC-JavaScript-ES6-Webpack-Complex-DOM",
      "TodoMVC-WebComponents",
      "TodoMVC-React-Complex-DOM",
      "TodoMVC-React-Redux",
      "TodoMVC-Backbone",
      "TodoMVC-Angular-Complex-DOM",
      "TodoMVC-Vue",
      "TodoMVC-jQuery",
      "TodoMVC-Preact-Complex-DOM",
      "TodoMVC-Svelte-Complex-DOM",
      "TodoMVC-Lit-Complex-DOM",
      "NewsSite-Next",
      "NewsSite-Nuxt",
      "Editor-CodeMirror",
      "Editor-TipTap",
      "Charts-observable-plot",
      "Charts-chartjs",
      "React-Stockcharts-SVG",
      "Perf-Dashboard",
    ];

    // Browser cycle count determines which suite to run
    const suiteCount = context.index - 1;
    const suite = suites[suiteCount];
    const url = `${context.options.browsertime.url}&suite=${suite}&iterationCount=${iteration_count}`;

    // Post startup delay
    context.log.info(
      "Waiting for %d ms (post_startup_delay)",
      post_startup_delay
    );
    await commands.wait.byTime(post_startup_delay);

    await logTask(context, `Suite: ${suite}`, async function () {
      // Wait page_cycle_delay
      await commands.navigate("about:blank");
      context.log.info(
        "Waiting for %d ms (page_cycle_delay)",
        page_cycle_delay
      );
      await commands.wait.byTime(page_cycle_delay);

      // Navigate first so Speedometer 3 content processes exist before Simpleperf
      // attaches (when using app mode, Simpleperf only profiles processes already
      // running at start). This ensures the marker file's mmap event is captured
      // and the markers are assigned to the correct thread in the Firefox Profiler
      // profile; if missed, the markers end up assigned to the main (i.e. wrong)
      // thread.

      const chromium = context.options.browser === "chrome";
      const directory = suite.toLowerCase();
      if (chromium) {
        await commands.measure.start(url);
      } else {
        await commands.navigate(url);
      }

      let stopProfiling;
      let stopTracing;
      const errors = [];
      let data_exists = false;
      try {
        if (chromium) {
          const capture = await startChromiumSimpleperf(context, directory);
          stopProfiling = capture.stop;
          stopTracing = await startChromiumTrace(commands, capture.destination);
        } else {
          await commands.simpleperf.start(["-nb"], undefined, directory);
          stopProfiling = () => commands.simpleperf.stop();
          await commands.measure.start(url);
        }
        context.log.info(
          `Running ${suite} for ${iteration_count} internal iterations`
        );
        await commands.js.runAndWait(`this.benchmarkClient.start();`);

        const starttime = await commands.js.run(`return performance.now();`);
        while (
          !data_exists &&
          (await commands.js.run(`return performance.now();`)) - starttime <
            page_timeout
        ) {
          await commands.wait.byTime(3000);
          data_exists = await commands.js.run(`
            const client = this.benchmarkClient;
            return typeof client.hasFinished === "function"
              ? client.hasFinished()
              : !client._isRunning;
          `);
        }
      } catch (error) {
        errors.push(error);
      }
      const captureResults = await Promise.allSettled([
        stopTracing?.(),
        stopProfiling?.(),
      ]);
      for (const result of captureResults) {
        if (result.status === "rejected") {
          context.log.error(result.reason);
          errors.push(result.reason);
        }
      }
      if (errors.length) {
        throw errors[0];
      }
      if (!chromium) {
        await pullJitMarkerFiles(
          context,
          commands,
          `${directory}-${context.index}`
        );
      }

      if (!data_exists) {
        context.log.error("Benchmark timed out. Aborting...");
        return false;
      }

      // Output results
      let internal_data = await commands.js.run(
        `return this.benchmarkClient._measuredValuesList;`
      );
      context.log.info(
        "Value of internal benchmark iterations: ",
        internal_data
      );
      let data = await commands.js
        .run(`const values = this.benchmarkClient._computeResults(this.benchmarkClient._measuredValuesList, "ms");
                                          const score = this.benchmarkClient._computeResults(this.benchmarkClient._measuredValuesList, "score");
                                          return {
                                            score,
                                            values: values.formattedMean,
                                          };`);
      commands.measure.addObject({ s3: data, s3_internal: internal_data });
      return true;
    });

    return true;
  }
);
