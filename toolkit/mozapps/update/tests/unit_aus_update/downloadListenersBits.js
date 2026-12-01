/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

const { Bits, BitsRequest } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/bitsdownload/Bits.sys.mjs"
);

const ACTIVE_NO_PROGRESS_TIMEOUT_SECS = 5;
const ACTIVE_POLL_RATE_MS = 200;
const IDLE_NO_PROGRESS_TIMEOUT_SECS = 3600;
const IDLE_POLL_RATE_MS = 1000;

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

add_setup(async function () {
  setupTestCommon();
  start_httpserver();
  setUpdateURL(gURLData + gHTTPHandlerPath);
  Services.prefs.setBoolPref(PREF_APP_UPDATE_BITS_ENABLED, true);
  await standardInit();
});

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
    let startArgs;
    let calls = [];
    let request = Object.create(BitsRequest.prototype, {
      bitsId: { value: "{00000000-0000-0000-0000-000000000000}" },
      setNoProgressTimeout: {
        value: async secs => calls.push(["timeout", secs]),
      },
      changeMonitorInterval: {
        value: async ms => calls.push(["interval", ms]),
      },
      cancelAsync: { value: async () => {} },
      shutdown: { value: () => {} },
    });
    let originalStartDownload = Bits.startDownload;
    Bits.startDownload = async (...args) => {
      startArgs = args;
      return request;
    };
    registerCleanupFunction(() => {
      Bits.startDownload = originalStartDownload;
    });

    let patches = getRemotePatchString({});
    let updates = getRemoteUpdateString({}, patches);
    gResponseBody = getRemoteUpdatesXMLString(updates);
    let { updates: foundUpdates } = await waitForUpdateCheck(true, {
      updateCount: 1,
    });

    gAUS.addDownloadListener(listener);
    let result = await gAUS.downloadUpdate(foundUpdates[0]);
    Assert.equal(
      result,
      Ci.nsIApplicationUpdateService.DOWNLOAD_SUCCESS,
      "The download started"
    );
    let [, , , noProgressTimeoutSecs, monitorIntervalMs] = startArgs;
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
      calls.splice(0),
      [
        ["timeout", IDLE_NO_PROGRESS_TIMEOUT_SECS],
        ["interval", IDLE_POLL_RATE_MS],
      ],
      "Removing the last listener switches BITS to idle notifications"
    );

    gAUS.addDownloadListener(listener);
    Assert.deepEqual(
      calls.splice(0),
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

add_task(async function teardown() {
  stop_httpserver(doTestFinish);
});
