/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

AddonTestUtils.init(this);
AddonTestUtils.createAppInfo(
  "xpcshell@tests.mozilla.org",
  "XPCShell",
  "42",
  "42"
);

const server = createHttpServer({ hosts: ["example.com"] });

let clearLastPendingRequest;

server.registerPathHandler("/pending_request", (request, response) => {
  response.processAsync();
  response.setHeader("Content-Length", "10000", false);
  response.write("somedata\n");
  let intervalID = setInterval(() => response.write("continue\n"), 50);

  const clearPendingRequest = () => {
    try {
      clearInterval(intervalID);
      response.finish();
    } catch (e) {
      // This will throw, but we don't care at this point.
    }
  };

  clearLastPendingRequest = clearPendingRequest;
  registerCleanupFunction(clearPendingRequest);
});

server.registerPathHandler("/completed_request", (request, response) => {
  response.write("somedata\n");
});

add_setup(async () => {
  await AddonTestUtils.promiseStartupManager();
});

async function test_idletimeout_on_streamfilter({
  manifest_version,
  expectResetIdle,
  expectStreamFilterStop,
  requestUrlPath,
}) {
  const extension = ExtensionTestUtils.loadExtension({
    background: `(${async function (urlPath) {
      browser.webRequest.onBeforeRequest.addListener(
        request => {
          browser.test.log(`webRequest request intercepted: ${request.url}`);
          const filter = browser.webRequest.filterResponseData(
            request.requestId
          );
          const decoder = new TextDecoder("utf-8");
          const encoder = new TextEncoder();
          filter.onstart = () => {
            browser.test.sendMessage("streamfilter:started");
          };
          filter.ondata = event => {
            let str = decoder.decode(event.data, { stream: true });
            filter.write(encoder.encode(str));
          };
          filter.onstop = () => {
            filter.close();
            browser.test.sendMessage("streamfilter:stopped");
          };
        },
        {
          urls: [`http://example.com/${urlPath}`],
        },
        ["blocking"]
      );
      browser.test.sendMessage("bg:ready");
    }})("${requestUrlPath}")`,

    useAddonManager: "temporary",
    manifest: {
      manifest_version,
      background: manifest_version >= 3 ? {} : { persistent: false },
      granted_host_permissions: manifest_version >= 3,
      permissions:
        manifest_version >= 3
          ? ["webRequest", "webRequestBlocking", "webRequestFilterResponse"]
          : ["webRequest", "webRequestBlocking"],
      // host_permissions are merged with permissions on a MV2 test extension.
      host_permissions: ["http://example.com/*"],
    },
  });

  await extension.startup();
  await extension.awaitMessage("bg:ready");
  const { contextId } = extension.extension.backgroundContext;
  notEqual(contextId, undefined, "Got a contextId for the background context");

  info("Trigger a webRequest");
  const testURL = `http://example.com/${requestUrlPath}`;
  const promiseRequestCompleted = ExtensionTestUtils.fetch(
    "http://example.com/",
    testURL
  ).catch(err => {
    // This request is expected to be aborted when cleared after the test is exiting,
    // otherwise rethrow the error to trigger an explicit failure.
    if (
      /Content-Length header of network response exceeds response Body/.test(
        err.message
      )
    ) {
      info(`Test webRequest fetching "${testURL}" aborted`);
    } else {
      ok(
        false,
        `Unexpected rejection triggered by the test webRequest fetching "${testURL}": ${err.message}`
      );
      throw err;
    }
  });

  info("Wait for the stream filter to be started");
  await extension.awaitMessage("streamfilter:started");

  if (expectStreamFilterStop) {
    await extension.awaitMessage("streamfilter:stopped");
  }

  info("Terminate the background script (simulated idle timeout)");

  if (expectResetIdle) {
    const promiseResetIdle = promiseExtensionEvent(
      extension,
      "background-script-reset-idle"
    );

    Services.fog.testResetFOG();

    await extension.terminateBackground({ expectStopped: false });

    info("Wait for 'background-script-reset-idle' event to be emitted");
    await promiseResetIdle;
    equal(
      extension.extension.backgroundContext.contextId,
      contextId,
      "Initial background context is still available as expected"
    );

    // TODO(Bug 2028892): replace this assertion with the assertGleanLabeledMetric
    // call that follows it once the underlying issue with testGetValue
    // for labeled_* metrics.
    Assert.equal(
      Glean.extensionsCounters.eventPageIdleResult.reset_streamfilter.testGetValue(),
      1,
      `Got the expected value for reset_streamfilter counter`
    );

    // assertGleanLabeledMetric({
    //   metricId: "eventPageIdleResult",
    //   gleanMetric: Glean.extensionsCounters.eventPageIdleResult,
    //   gleanMetricLabels: GLEAN_EVENTPAGE_IDLE_RESULT_CATEGORIES,
    //   ignoreNonExpectedLabels: true, // Only check values on the labels listed below.
    //   expectedLabelsValue: {
    //     reset_streamfilter: 1,
    //   },
    // });

    Assert.equal(
      Glean.extensionsCounters.eventPageIdleResultByAddonid
        .get(extension.id, "reset_streamfilter")
        ?.testGetValue(),
      1,
      `Got the expected value for extension ${extension.id} reset_streamfilter counter`
    );
  } else {
    const { Management } = ChromeUtils.importESModule(
      "resource://gre/modules/Extension.sys.mjs"
    );
    const promiseProxyContextUnloaded = new Promise(resolve => {
      function listener(evt, context) {
        if (context.extension.id === extension.id) {
          Management.off("proxy-context-unload", listener);
          resolve();
        }
      }
      Management.on("proxy-context-unload", listener);
    });
    await extension.terminateBackground();
    await promiseProxyContextUnloaded;
    equal(
      extension.extension.backgroundContext,
      undefined,
      "Initial background context should have been terminated as expected"
    );
  }

  await extension.unload();
  clearLastPendingRequest();
  await promiseRequestCompleted;
}

add_task(
  {
    pref_set: [["extensions.eventPages.enabled", true]],
  },
  async function test_idletimeout_on_active_streamfilter_mv2_eventpage() {
    await test_idletimeout_on_streamfilter({
      manifest_version: 2,
      requestUrlPath: "pending_request",
      expectStreamFilterStop: false,
      expectResetIdle: true,
    });
  }
);

add_task(async function test_idletimeout_on_active_streamfilter_mv3() {
  await test_idletimeout_on_streamfilter({
    manifest_version: 3,
    requestUrlPath: "pending_request",
    expectStreamFilterStop: false,
    expectResetIdle: true,
  });
});

add_task(
  {
    pref_set: [["extensions.eventPages.enabled", true]],
  },
  async function test_idletimeout_on_inactive_streamfilter_mv2_eventpage() {
    await test_idletimeout_on_streamfilter({
      manifest_version: 2,
      requestUrlPath: "completed_request",
      expectStreamFilterStop: true,
      expectResetIdle: false,
    });
  }
);

add_task(async function test_idletimeout_on_inactive_streamfilter_mv3() {
  await test_idletimeout_on_streamfilter({
    manifest_version: 3,
    requestUrlPath: "completed_request",
    expectStreamFilterStop: true,
    expectResetIdle: false,
  });
});

async function test_create_new_streamfilter_while_suspending({
  manifest_version,
}) {
  const extension = ExtensionTestUtils.loadExtension({
    async background() {
      let interceptedRequestId;
      let resolvePendingWebRequest;

      browser.runtime.onSuspend.addListener(async () => {
        await browser.test.assertThrows(
          () => browser.webRequest.filterResponseData(interceptedRequestId),
          /forbidden while background extension global is suspending/,
          "Got the expected exception raised from filterResponseData calls while suspending"
        );
        browser.test.sendMessage("suspend-listener");
      });

      browser.runtime.onSuspendCanceled.addListener(async () => {
        // Once onSuspendCanceled is emitted, filterResponseData
        // is expected to don't throw.
        const filter =
          browser.webRequest.filterResponseData(interceptedRequestId);
        resolvePendingWebRequest();
        filter.onstop = () => {
          filter.disconnect();
          browser.test.sendMessage("suspend-canceled-listener");
        };
      });

      browser.webRequest.onBeforeRequest.addListener(
        request => {
          browser.test.log(`webRequest request intercepted: ${request.url}`);
          interceptedRequestId = request.requestId;
          return new Promise(resolve => {
            resolvePendingWebRequest = resolve;
            browser.test.sendMessage("webrequest-listener:done");
          });
        },
        {
          urls: [`http://example.com/completed_request`],
        },
        ["blocking"]
      );
      browser.test.sendMessage("bg:ready");
    },

    useAddonManager: "temporary",
    manifest: {
      manifest_version,
      background: manifest_version >= 3 ? {} : { persistent: false },
      granted_host_permissions: manifest_version >= 3,
      permissions:
        manifest_version >= 3
          ? ["webRequest", "webRequestBlocking", "webRequestFilterResponse"]
          : ["webRequest", "webRequestBlocking"],
      // host_permissions are merged with permissions on a MV2 test extension.
      host_permissions: ["http://example.com/*"],
    },
  });

  await extension.startup();
  await extension.awaitMessage("bg:ready");
  const { contextId } = extension.extension.backgroundContext;
  notEqual(contextId, undefined, "Got a contextId for the background context");

  info("Trigger a webRequest");
  ExtensionTestUtils.fetch(
    "http://example.com/",
    `http://example.com/completed_request`
  );

  info("Wait for the web request to be intercepted and suspended");
  await extension.awaitMessage("webrequest-listener:done");

  info("Terminate the background script (simulated idle timeout)");
  // NOTE: we expect this request to terminate the background context to be
  // cancelled by the "background_script-reset_idle" event emitted below.
  extension.terminateBackground({
    expectStopped: false,
    disableResetIdleForTest: true,
  });
  await extension.awaitMessage("suspend-listener");

  info("Simulated idle timeout canceled");
  extension.extension.emit("background-script-reset-idle", {
    reason: "other/simulate-idle-reset",
  });
  await extension.awaitMessage("suspend-canceled-listener");

  await extension.unload();
}

add_task(
  {
    pref_set: [["extensions.eventPages.enabled", true]],
  },
  async function test_error_creating_new_streamfilter_while_suspending_mv2_eventpage() {
    await test_create_new_streamfilter_while_suspending({
      manifest_version: 2,
    });
  }
);

add_task(
  async function test_error_creating_new_streamfilter_while_suspending_mv3() {
    await test_create_new_streamfilter_while_suspending({
      manifest_version: 3,
    });
  }
);

const STREAMFILTER_SUSPEND_EVENTS = [
  "internal:stream-filter-suspend-cancel",
  "background-script-suspend",
  "background-script-suspend-canceled",
];

const COUNT_MSG = "Test:CountExtensionChildListeners";
const COUNT_RESULT_MSG = `${COUNT_MSG}:Result`;

// Process script loaded in the child processes when extensions run out of
// process, the extension process replies with the ExtensionChild listeners count.
function countListenersProcessScript() {
  const { ExtensionProcessScript } = ChromeUtils.importESModule(
    "resource://gre/modules/ExtensionProcessScript.sys.mjs"
  );
  Services.cpmm.addMessageListener(COUNT_MSG, ({ data: { id, events } }) => {
    // Only the extension process hosts the background context.
    if (!WebExtensionPolicy.isExtensionProcess) {
      return;
    }
    const extensionChild = ExtensionProcessScript.getExtensionChild(id);
    Services.cpmm.sendAsyncMessage(COUNT_RESULT_MSG, {
      counts: extensionChild
        ? Object.fromEntries(events.map(e => [e, extensionChild.count(e)]))
        : null,
    });
  });
}

let countListenersScriptLoaded = false;

async function getChildListenersCount(extension) {
  // When extensions are running in the parent process, we can read
  // the listeners count directly from the parent process.
  if (!Services.prefs.getBoolPref("extensions.webextensions.remote")) {
    const { ExtensionProcessScript } = ChromeUtils.importESModule(
      "resource://gre/modules/ExtensionProcessScript.sys.mjs"
    );
    const extensionChild = ExtensionProcessScript.getExtensionChild(
      extension.id
    );
    return Object.fromEntries(
      STREAMFILTER_SUSPEND_EVENTS.map(event => [
        event,
        extensionChild.count(event),
      ])
    );
  }

  // Load a process script in child processes to request the
  // listeners counts from child process where the extensions
  // are going to be running.
  if (!countListenersScriptLoaded) {
    countListenersScriptLoaded = true;
    const script = `const COUNT_MSG = ${JSON.stringify(COUNT_MSG)};
const COUNT_RESULT_MSG = ${JSON.stringify(COUNT_RESULT_MSG)};
(${countListenersProcessScript})();`;
    Services.ppmm.loadProcessScript(
      `data:,${encodeURIComponent(script)}`,
      false
    );
  }

  // Retrieve the listeners counts from child processes (the
  // process scripts will only handle it in a child process
  // where WebExtensionsPolicy isExtensionProcess is true).
  return new Promise(resolve => {
    const listener = ({ data: { counts } }) => {
      if (counts) {
        Services.ppmm.removeMessageListener(COUNT_RESULT_MSG, listener);
        resolve(counts);
      }
    };
    Services.ppmm.addMessageListener(COUNT_RESULT_MSG, listener);
    Services.ppmm.broadcastAsyncMessage(COUNT_MSG, {
      id: extension.id,
      events: STREAMFILTER_SUSPEND_EVENTS,
    });
  });
}

// Regression test for Bug 2098791: each suspend/wakeup cycle of an event page
// using webRequest leaked a listener left registered on the ExtensionChild
// instance.
async function test_no_leaks_on_suspend_wakeup_cycles({ manifest_version }) {
  const extension = ExtensionTestUtils.loadExtension({
    background() {
      browser.webRequest.onBeforeRequest.addListener(
        () => {},
        { urls: ["http://example.com/*"] },
        ["blocking"]
      );
      browser.test.sendMessage("bg:ready");
    },
    useAddonManager: "temporary",
    manifest: {
      manifest_version,
      background: manifest_version >= 3 ? {} : { persistent: false },
      granted_host_permissions: manifest_version >= 3,
      permissions:
        manifest_version >= 3
          ? ["webRequest", "webRequestBlocking", "webRequestFilterResponse"]
          : ["webRequest", "webRequestBlocking"],
      host_permissions: ["http://example.com/*"],
    },
  });

  await extension.startup();
  await extension.awaitMessage("bg:ready");

  const initialCounts = await getChildListenersCount(extension);
  for (const event of STREAMFILTER_SUSPEND_EVENTS) {
    Assert.greater(
      initialCounts[event],
      0,
      `Expected listener to be registered for ${event} on the initial background context`
    );
  }

  const CYCLES = 5;
  for (let i = 0; i < CYCLES; i++) {
    await extension.terminateBackground({ disableResetIdleForTest: true });
    await extension.wakeupBackground();
    await extension.awaitMessage("bg:ready");
  }

  Assert.deepEqual(
    await getChildListenersCount(extension),
    initialCounts,
    `Listeners count on ExtensionChild should not grow after ${CYCLES} suspend/wakeup cycles`
  );

  await extension.unload();
}

add_task(
  {
    pref_set: [
      ["extensions.eventPages.enabled", true],
      ["security.allow_parent_unrestricted_js_loads", true],
    ],
  },
  async function test_no_listeners_leak_on_suspend_mv2_eventpage() {
    await test_no_leaks_on_suspend_wakeup_cycles({ manifest_version: 2 });
  }
);

add_task(
  {
    pref_set: [["security.allow_parent_unrestricted_js_loads", true]],
  },
  async function test_no_listeners_leak_on_suspend_mv3() {
    await test_no_leaks_on_suspend_wakeup_cycles({ manifest_version: 3 });
  }
);
