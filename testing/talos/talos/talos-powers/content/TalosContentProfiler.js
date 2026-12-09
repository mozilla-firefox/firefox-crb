/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * This utility script is for instrumenting your Talos test for
 * performance profiles while running within content. If your test
 * is running in the parent process, you should use
 * TalosParentProfiler.sys.mjs instead to avoid the messaging overhead.
 *
 * This file can be loaded directly into a test page, or can be loaded
 * as a frame script into a browser by the parent process.
 */

if (typeof window !== "undefined") {
  window.onerror = (message, source, lineno) => {
    dump(`TEST-UNEXPECTED-FAIL | ${source}, line ${lineno}: ${message}\n`);
  };
}

var TalosContentProfiler;

(function () {
  // Whether or not this TalosContentProfiler object has had initFromObject
  // or initFromURLQueryParams called on it. Any functions that will send
  // events to the parent to change the behaviour of the Gecko Profiler
  // should only be called after calling either initFromObject or
  // initFromURLQueryParams.
  var initted = false;

  var currentTest = "unknown";

  var interval, entries, featuresArray, threadsArray, profileDir;

  /**
   * Emits a TalosContentProfiler prefixed event and then returns a Promise
   * that resolves once a corresponding acknowledgement event is
   * dispatched on our document.
   */
  function sendEventAndWait(name, data = {}) {
    // If we're running as a frame script, we can send messages directly to
    // the parent, rather than going through the talos-powers-content.js
    // mediator, which ends up being more complicated.
    if (typeof sendAsyncMessage !== "undefined") {
      return new Promise(resolve => {
        sendAsyncMessage("TalosContentProfiler:Command", { name, data });
        addMessageListener(
          "TalosContentProfiler:Response",
          function onMsg(msg) {
            if (msg.data.name != name) {
              return;
            }

            removeMessageListener("TalosContentProfiler:Response", onMsg);
            resolve(msg.data);
          }
        );
      });
    }

    return new Promise(resolve => {
      var event = new CustomEvent("TalosContentProfilerCommand", {
        bubbles: true,
        detail: {
          name,
          data,
        },
      });
      document.dispatchEvent(event);

      addEventListener(
        "TalosContentProfilerResponse",
        function onResponse(event) {
          if (event.detail.name != name) {
            return;
          }

          removeEventListener("TalosContentProfilerResponse", onResponse);

          resolve(event.detail.data);
        }
      );
    });
  }

  function searchToObject(locationSearch) {
    var pairs = locationSearch.substring(1).split("&");
    var result = {};

    for (var i in pairs) {
      if (pairs[i] !== "") {
        var pair = pairs[i].split("=");
        result[decodeURIComponent(pair[0])] = decodeURIComponent(pair[1] || "");
      }
    }

    return result;
  }

  TalosContentProfiler = {
    /**
     * @param obj (object)
     *   The following properties on the object are respected:
     *     gecko_profile_interval (int)
     *     gecko_profile_entries (int)
     *     gecko_profile_features (string, comma separated list of features to enable)
     *     gecko_profile_threads (string, comma separated list of threads to filter with)
     *     gecko_profile_dir (string)
     */
    initFromObject(obj = {}) {
      if (!initted) {
        if (
          "gecko_profile_dir" in obj &&
          typeof obj.gecko_profile_dir == "string" &&
          "gecko_profile_interval" in obj &&
          Number.isFinite(obj.gecko_profile_interval * 1) &&
          "gecko_profile_entries" in obj &&
          Number.isFinite(obj.gecko_profile_entries * 1) &&
          "gecko_profile_features" in obj &&
          typeof obj.gecko_profile_features == "string" &&
          "gecko_profile_threads" in obj &&
          typeof obj.gecko_profile_threads == "string"
        ) {
          interval = obj.gecko_profile_interval;
          entries = obj.gecko_profile_entries;
          featuresArray = obj.gecko_profile_features.split(",");
          threadsArray = obj.gecko_profile_threads.split(",");
          profileDir = obj.gecko_profile_dir;
          initted = true;
        } else {
          console.error(
            "Profiler could not init with object: " + JSON.stringify(obj)
          );
        }
      }
    },

    initFromURLQueryParams(locationSearch) {
      this.initFromObject(searchToObject(locationSearch));
    },

    /**
     * A Talos test is about to start. This will return a Promise that
     * resolves once the Profiler has been initialized.
     *
     * @returns Promise
     *        If the TalosContentProfiler is not initialized, then this resolves
     *        without doing anything.
     */
    beginTest(testName) {
      if (initted) {
        currentTest = testName;
        return sendEventAndWait("Profiler:Begin", {
          interval,
          entries,
          featuresArray,
          threadsArray,
        });
      }
      return Promise.resolve();
    },

    /**
     * A Talos test has finished. This will stop the Gecko Profiler from
     * sampling, and return a Promise that resolves once the Profiler has
     * finished dumping the multi-process profile to disk.
     *
     * @returns Promise
     *          Resolves once the profile has been dumped to disk. The test should
     *          not try to quit the browser until this has resolved.
     *          If the TalosContentProfiler is not initialized, then this resolves
     *          without doing anything.
     */
    finishTest() {
      if (initted) {
        let profileFile = `${currentTest}.profile`;
        return sendEventAndWait("Profiler:Finish", { profileDir, profileFile });
      }
      return Promise.resolve();
    },

    /**
     * A start-up test has finished. Callers don't need to run beginTest or
     * finishTest, but should pause the sampler as soon as possible, and call
     * this function to dump the profile.
     *
     * @returns Promise
     *          Resolves once the profile has been dumped to disk. The test should
     *          not try to quit the browser until this has resolved.
     */
    finishStartupProfiling() {
      if (initted) {
        let profileFile = "startup.profile";
        return sendEventAndWait("Profiler:Finish", { profileDir, profileFile });
      }
      return Promise.resolve();
    },

    /**
     * Add a marker to the profiler to indicate the start of the subtest.
     *
     * @param inittedInParent (bool, optional)
     *        If true, it is assumed that the parent has already started profiling
     *        for us, and we can skip the initialization check. This is usually
     *        true for pageloader tests.
     */
    subtestStart(marker = "", inittedInParent = false) {
      if (initted || inittedInParent) {
        return sendEventAndWait("Profiler:SubtestStart", { marker });
      }
      return Promise.resolve();
    },

    /**
     * Add a marker to the profiler to indicate the subtest duration.
     *
     * @param inittedInParent (bool, optional)
     *        If true, it is assumed that the parent has already started profiling
     *        for us, and we can skip the initialization check. This is usually
     *        true for pageloader tests.
     * @param startTime (number, optional)
     *        Start time of the interval profile marker. If undefined, the
     *        time of the last subtestStart() is used.
     */
    subtestEnd(marker = "", inittedInParent = false, startTime = undefined) {
      if (initted || inittedInParent) {
        return sendEventAndWait("Profiler:SubtestEnd", { marker, startTime });
      }

      return Promise.resolve();
    },

    /**
     * Adds a marker to the profile.
     *
     * @param inittedInParent (bool, optional)
     *        If true, it is assumed that the parent has already started profiling
     *        for us, and we can skip the initialization check. This is usually
     *        true for pageloader tests.
     * @param startTime (number, optional)
     *        Start time, used to create an interval profile marker. If
     *        undefined, a single instance marker will be placed.
     */
    mark(marker, inittedInParent = false, startTime = undefined) {
      if (initted || inittedInParent) {
        if (!marker) {
          marker = currentTest;
        }

        return sendEventAndWait("Profiler:Marker", { marker, startTime });
      }

      return Promise.resolve();
    },
  };

  // sendAsyncMessage is a hack-y mechanism to determine whether or not
  // we're running as a frame script. If we are, jam TalosContentProfiler
  // into the content scope.
  if (typeof sendAsyncMessage !== "undefined") {
    content.wrappedJSObject.TalosContentProfiler = TalosContentProfiler;
  }
})();
