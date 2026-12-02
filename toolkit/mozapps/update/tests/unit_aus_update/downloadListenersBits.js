/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

const { Bits, BitsRequest } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/bitsdownload/Bits.sys.mjs"
);

// These mirror the BITS_* constants in UpdateService.sys.mjs.
const ACTIVE_NO_PROGRESS_TIMEOUT_SECS = 5;
const ACTIVE_POLL_RATE_MS = 200;
const IDLE_NO_PROGRESS_TIMEOUT_SECS = 3600;
const IDLE_POLL_RATE_MS = 1000;

const RESUMED_BITS_ID = "{00000000-0000-0000-0000-000000000000}";

let listener = {
  onStartRequest: _aRequest => {},
  onProgress: (_aRequest, _aContext, _aProgress, _aMaxProgress) => {},
  onStatus: (_aRequest, _aStatus, _aStatusText) => {},
  onStopRequest: (_aRequest, _aStatus) => {},
  QueryInterface: ChromeUtils.generateQI([
    "nsIRequestObserver",
    "nsIProgressEventSink",
  ]),
};

let bits = { startArgs: null, monitorArgs: null, calls: [] };

add_setup(async function () {
  setupTestCommon(false, true);
  start_httpserver();
  setUpdateURL(gURLData + gHTTPHandlerPath);
  await standardInit();

  let request = Object.create(BitsRequest.prototype, {
    bitsId: { value: RESUMED_BITS_ID },
    setNoProgressTimeout: {
      value: async secs => bits.calls.push(["timeout", secs]),
    },
    changeMonitorInterval: {
      value: async ms => bits.calls.push(["interval", ms]),
    },
    cancelAsync: { value: async () => {} },
    shutdown: { value: () => {} },
  });
  let { startDownload, monitorDownload } = Bits;
  Bits.startDownload = async (...args) => {
    bits.startArgs = args;
    return request;
  };
  Bits.monitorDownload = async (...args) => {
    bits.monitorArgs = args;
    return request;
  };
  registerCleanupFunction(() => {
    Object.assign(Bits, { startDownload, monitorDownload });
  });
});

async function checkForUpdate() {
  bits = { startArgs: null, monitorArgs: null, calls: [] };
  let patches = getRemotePatchString({});
  let updates = getRemoteUpdateString({}, patches);
  gResponseBody = getRemoteUpdatesXMLString(updates);
  let { updates: foundUpdates } = await waitForUpdateCheck(true, {
    updateCount: 1,
  });
  return foundUpdates[0];
}

async function startDownload(update) {
  let result = await gAUS.downloadUpdate(update);
  Assert.equal(
    result,
    Ci.nsIApplicationUpdateService.DOWNLOAD_SUCCESS,
    "The download started"
  );
}

add_task(async function test_hasDownloadListeners() {
  let service = gAUS.wrappedJSObject;
  Assert.ok(!service.hasDownloadListeners, "No listener at first");
  gAUS.addDownloadListener(listener);
  Assert.ok(service.hasDownloadListeners, "A listener was added");
  gAUS.removeDownloadListener(listener);
  Assert.ok(!service.hasDownloadListeners, "The listener was removed");
});

add_task(
  { skip_if: () => !AppConstants.MOZ_BITS_DOWNLOAD },
  async function test_bitsFollowsDownloadListeners() {
    let update = await checkForUpdate();
    gAUS.addDownloadListener(listener);
    await startDownload(update);
    let [, , , noProgressTimeoutSecs, monitorIntervalMs] = bits.startArgs;
    Assert.equal(
      noProgressTimeoutSecs,
      ACTIVE_NO_PROGRESS_TIMEOUT_SECS,
      "A download started with a listener uses the active timeout"
    );
    Assert.equal(
      monitorIntervalMs,
      ACTIVE_POLL_RATE_MS,
      "A download started with a listener uses the active poll rate"
    );

    gAUS.removeDownloadListener(listener);
    Assert.deepEqual(
      bits.calls.splice(0),
      [
        ["timeout", IDLE_NO_PROGRESS_TIMEOUT_SECS],
        ["interval", IDLE_POLL_RATE_MS],
      ],
      "Removing the last listener switches BITS to idle notifications"
    );

    gAUS.addDownloadListener(listener);
    Assert.deepEqual(
      bits.calls.splice(0),
      [
        ["timeout", ACTIVE_NO_PROGRESS_TIMEOUT_SECS],
        ["interval", ACTIVE_POLL_RATE_MS],
      ],
      "Adding a listener during a download switches BITS to active notifications"
    );

    gAUS.removeDownloadListener(listener);
    await gAUS.stopDownload();
  }
);

add_task(
  { skip_if: () => !AppConstants.MOZ_BITS_DOWNLOAD },
  async function test_resumedBitsDownloadFollowsDownloadListeners() {
    for (let hasListener of [true, false]) {
      let update = await checkForUpdate();
      for (let i = 0; i < update.patchCount; i++) {
        update
          .getPatchAt(i)
          .QueryInterface(Ci.nsIWritablePropertyBag)
          .setProperty("bitsId", RESUMED_BITS_ID);
      }
      if (hasListener) {
        gAUS.addDownloadListener(listener);
      }
      await startDownload(update);

      let state = hasListener ? "with" : "without";
      Assert.equal(bits.startArgs, null, "The existing job was resumed");
      Assert.equal(
        bits.monitorArgs[1],
        hasListener ? ACTIVE_POLL_RATE_MS : IDLE_POLL_RATE_MS,
        `A download resumed ${state} a listener uses the matching poll rate`
      );
      Assert.deepEqual(
        bits.calls.splice(0),
        [
          [
            "timeout",
            hasListener
              ? ACTIVE_NO_PROGRESS_TIMEOUT_SECS
              : IDLE_NO_PROGRESS_TIMEOUT_SECS,
          ],
        ],
        `A download resumed ${state} a listener sets the matching timeout`
      );

      if (hasListener) {
        gAUS.removeDownloadListener(listener);
      }
      await gAUS.stopDownload();
    }
  }
);

add_task(async function teardown() {
  stop_httpserver(doTestFinish);
});
