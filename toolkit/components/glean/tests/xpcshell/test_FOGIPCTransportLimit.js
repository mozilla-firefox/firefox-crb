/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs"
);

const { ContentTaskUtils } = ChromeUtils.importESModule(
  "resource://testing-common/ContentTaskUtils.sys.mjs"
);

const PREF_ENABLE_FOG_TRANSPORT = "telemetry.fog.enable_fog_transport";

// eslint-disable-next-line no-unused-vars
const perfMetadata = {
  owner: "Glean Team",
  author: "chumphreys@mozilla.com",
  name: "test_FOGIPCTransportLimit.js",
  description:
    "Tests the performance of the FOGTransportParent/FOGTransportChild layer.",
  options: {
    default: {
      perfherder: true,
      perfherder_metrics: [
        {
          name: "child_create_time",
          unit: "ms",
          shouldAlert: true,
          lowerIsBetter: true,
        },
        {
          name: "transport_time",
          unit: "ms",
          shouldAlert: true,
          lowerIsBetter: true,
        },
      ],
      verbose: true,
      manifest: "perftest.toml",
      try_platform: ["linux", "mac", "win"],
    },
  },
};

add_setup(
  /* on Android FOG is set up through head.js */
  { skip_if: () => !runningInParent || AppConstants.platform == "android" },
  function test_setup() {
    // Give FOG a temp profile to init within.
    do_get_profile();

    // We need to initialize it once, otherwise operations will be stuck in the pre-init queue.
    Services.fog.initializeFOG();
  }
);

// Keep in sync with ipc.rs.
// "Why no -1?" Because the limit's 100k. The -1 is because of atomic ops.
const FOG_IPC_PAYLOAD_ACCESS_LIMIT = 100000;

add_task({ skip_if: () => runningInParent }, async function run_child_stuff() {
  for (let i = 0; i < FOG_IPC_PAYLOAD_ACCESS_LIMIT + 1; i++) {
    Glean.testOnly.badCode.add(1);
  }
});

add_task(
  { skip_if: () => !runningInParent },
  async function test_fog_ipc_limit() {
    Services.prefs.setBoolPref(PREF_ENABLE_FOG_TRANSPORT, true);
    const child_create_time_start = Date.now();
    await run_test_in_child("test_FOGIPCTransportLimit.js");
    const child_create_time = Date.now() - child_create_time_start;

    const child_transport_time_start = Date.now();
    await ContentTaskUtils.waitForCondition(() => {
      return !!Glean.testOnly.badCode.testGetValue();
    }, "Waiting for IPC.");
    info("perfMetrics", {
      transport_time: Date.now() - child_transport_time_start,
      child_create_time,
    });

    // The child exceeded the number of accesses to trigger an IPC flush.
    Assert.greater(
      Glean.testOnly.badCode.testGetValue(),
      FOG_IPC_PAYLOAD_ACCESS_LIMIT
    );
    Services.prefs.clearUserPref(PREF_ENABLE_FOG_TRANSPORT);
  }
);
