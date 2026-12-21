"use strict";

const { RemoteSettings } = ChromeUtils.importESModule(
  "resource://services-settings/remote-settings.sys.mjs"
);

const KEY_COLLECTION = "safebrowsing-v5-rt-key";
const PREF_RELAY_URL = "browser.safebrowsing.realTime.ohttpRelayURL";
const PREF_TIMEOUT = "browser.safebrowsing.realTime.ohttpTimeout_ms";
const PREF_DISABLE_BACKOFF =
  "browser.safebrowsing.provider.test.disableBackoff";
const SEARCH_PATH = "/search";
const RELAY_PATH = "/relay";
const COMPLETION_TABLE = "test-google5-malware-proto";
const OMIT_CACHE_DURATION = 0xffffffff;

const PREFIXES = ["\x00\x01\x02\x03", "\xff\xff\xff\xff", "\xfb\xef\xbe\x7f"];

const gCompleter = Cc["@mozilla.org/url-classifier/hashcompleter;1"].getService(
  Ci.nsIUrlClassifierHashCompleter
);
const gTestUtils = Cc["@mozilla.org/url-classifier/test-utils;1"].getService(
  Ci.nsIUrlClassifierTestUtils
);

const gBinaryHttp = Cc["@mozilla.org/network/binary-http;1"].getService(
  Ci.nsIBinaryHttp
);
const gOHTTPServer = Cc["@mozilla.org/network/oblivious-http;1"]
  .getService(Ci.nsIObliviousHttp)
  .server();

let gServer;
let gRelayURL;
let gDirectHits = 0;
let gRelayRequests = [];
const gHandlers = new Map();

function stringToBytes(str) {
  return Array.from(str, c => c.charCodeAt(0));
}

function bytesToString(bytes) {
  return String.fromCharCode(...bytes);
}

function readBody(request) {
  let stream = Cc["@mozilla.org/scriptableinputstream;1"].createInstance(
    Ci.nsIScriptableInputStream
  );
  stream.init(request.bodyInputStream);
  return stream.readBytes(stream.available());
}

class BinaryHttpResponse {
  constructor(status, content) {
    this.status = status;
    this.headerNames = ["content-type"];
    this.headerValues = ["application/x-protobuf"];
    this.content = stringToBytes(content);
  }

  QueryInterface = ChromeUtils.generateQI(["nsIBinaryHttpResponse"]);
}

function handlerFor(query) {
  let params = new URLSearchParams(query);
  let handler = gHandlers.get(params.get("t"));
  handler.hits.push(params.getAll("hashPrefixes"));
  return handler;
}

async function handleRelay(request, response) {
  let relayed = {
    method: request.method,
    contentType: request.getHeader("Content-Type"),
  };
  gRelayRequests.push(relayed);
  let decapsulated = gOHTTPServer.decapsulate(stringToBytes(readBody(request)));
  relayed.inner = gBinaryHttp.decodeRequest(decapsulated.request);
  let { path } = relayed.inner;
  response.processAsync();
  let {
    status,
    body = "",
    relayStatus = 200,
  } = await handlerFor(path.substring(path.indexOf("?"))).respond();
  if (relayStatus == 200) {
    response.setHeader("Content-Type", "message/ohttp-res", false);
    response.write(
      bytesToString(
        decapsulated.encapsulate(
          gBinaryHttp.encodeResponse(new BinaryHttpResponse(status, body))
        )
      )
    );
  } else {
    response.setStatusLine(request.httpVersion, relayStatus, "Relay Error");
  }
  response.finish();
}

function handleDirect(request, response) {
  gDirectHits++;
  let { status, body = "" } = handlerFor(request.queryString).respond();
  response.setStatusLine(request.httpVersion, status, "");
  response.write(body);
}

// respond() returns the { status, body } of the hashes.search response, or a
// promise for it. A relayStatus other than 200 makes the relay itself fail.
function serve(task, respond) {
  let handler = { hits: [], respond };
  gHandlers.set(task, handler);
  let url = `http://localhost:${gServer.identity.primaryPort}${SEARCH_PATH}?t=${task}`;
  return { url, handler };
}

function respondWith(status, body = "") {
  return () => ({ status, body });
}

function respondAfter(ms) {
  return () =>
    new Promise(resolve => do_timeout(ms, () => resolve({ status: 200 })));
}

async function setKeyRecords(records) {
  let client = RemoteSettings(KEY_COLLECTION);
  await client.db.importChanges({}, Date.now(), records, { clear: true });
  await client.emit("sync", {
    data: { current: records, created: [], updated: [], deleted: [] },
  });
}

function keyRecord() {
  let config = new Uint8Array(gOHTTPServer.encodedConfig);
  return { id: "latest", key_id: config[0], key_config: config.toBase64() };
}

function quitObserverCount() {
  return Array.from(Services.obs.enumerateObservers("quit-application")).length;
}

function completeViaOHTTP(prefixes, url) {
  return new Promise(resolve => {
    let returned = false;
    let finished = false;
    let body;
    let directHits = gDirectHits;
    let unexpected = name => () => Assert.ok(false, `no ${name}() call`);
    gCompleter.completeViaOHTTP(prefixes, url, {
      QueryInterface: ChromeUtils.generateQI([
        "nsIUrlClassifierHashCompleterCallback",
      ]),
      completionV2: unexpected("completionV2"),
      completionV4: unexpected("completionV4"),
      completionV5(partialHash, table, responseBody) {
        Assert.ok(returned, "callback runs after completeViaOHTTP returns");
        Assert.ok(
          !finished && body === undefined,
          "at most one completionV5(), before completionFinished()"
        );
        Assert.equal(partialHash, "", "no partial hash");
        Assert.equal(table, "", "no table");
        body = responseBody;
      },
      completionFinished(status) {
        Assert.ok(returned, "callback runs after completeViaOHTTP returns");
        Assert.ok(!finished, "exactly one completionFinished()");
        finished = true;
        Assert.equal(gDirectHits, directHits, "no direct request is made");
        if (body === undefined) {
          Assert.ok(!Components.isSuccessCode(status), "a failure has no body");
          resolve({ status });
        } else {
          Assert.equal(status, Cr.NS_OK, "a body comes with NS_OK");
          resolve({ body });
        }
      },
    });
    returned = true;
  });
}

function complete(prefix, url) {
  return new Promise(resolve => {
    gCompleter.complete(prefix, url, COMPLETION_TABLE, false, {
      QueryInterface: ChromeUtils.generateQI([
        "nsIUrlClassifierHashCompleterCallback",
      ]),
      completionV2() {},
      completionV4() {},
      completionV5() {},
      completionFinished: resolve,
    });
  });
}

function completionTelemetry() {
  let metrics = Glean.urlclassifier;
  return {
    remoteStatus: metrics.completeRemoteStatus2.testGetValue(),
    responseTime: metrics.completeServerResponseTime.testGetValue(),
    timeout: ["", "test"].map(key => [
      metrics.completeTimeout.get(key, "true").testGetValue(),
      metrics.completeTimeout.get(key, "false").testGetValue(),
    ]),
  };
}

add_setup(async () => {
  Services.fog.initializeFOG();
  gServer = new HttpServer();
  gServer.registerPathHandler(SEARCH_PATH, handleDirect);
  gServer.registerPathHandler(RELAY_PATH, handleRelay);
  gServer.start(-1);
  gRelayURL = `http://localhost:${gServer.identity.primaryPort}${RELAY_PATH}`;
  Services.prefs.setStringPref(PREF_RELAY_URL, gRelayURL);
  Services.prefs.setBoolPref(PREF_DISABLE_BACKOFF, false);
  await RemoteSettings(KEY_COLLECTION).db.importChanges({}, 42, [keyRecord()]);

  registerCleanupFunction(async () => {
    Services.prefs.clearUserPref(PREF_RELAY_URL);
    Services.prefs.clearUserPref(PREF_DISABLE_BACKOFF);
    Services.prefs.clearUserPref(PREF_TIMEOUT);
    await new Promise(resolve => gServer.stop(resolve));
  });
});

add_task(function test_make_search_hashes_response_v5() {
  let hashA = "a".repeat(32);
  let hashB = "b".repeat(32);

  Assert.equal(
    gTestUtils.makeSearchHashesResponseV5(
      [hashA, hashB, hashA],
      [1, 3, 2],
      300
    ),
    "\x0a\x2a\x0a\x20" +
      hashA +
      "\x12\x02\x08\x01\x12\x02\x08\x02" +
      "\x0a\x26\x0a\x20" +
      hashB +
      "\x12\x02\x08\x03" +
      "\x12\x03\x08\xac\x02",
    "repeated hashes merge into one FullHash, details in order"
  );
  Assert.equal(
    gTestUtils.makeSearchHashesResponseV5([], [], 0),
    "\x12\x00",
    "a zero cache duration is still present"
  );
  Assert.equal(
    gTestUtils.makeSearchHashesResponseV5([hashB], [3], OMIT_CACHE_DURATION),
    "\x0a\x26\x0a\x20" + hashB + "\x12\x02\x08\x03",
    "0xFFFFFFFF omits cache_duration"
  );
});

add_task(function test_complete_via_ohttp_invalid_args() {
  let fail = () => Assert.ok(false, "no callback for a rejected call");
  let callback = {
    QueryInterface: ChromeUtils.generateQI([
      "nsIUrlClassifierHashCompleterCallback",
    ]),
    completionV2: fail,
    completionV4: fail,
    completionV5: fail,
    completionFinished: fail,
  };
  let { url, handler } = serve("invalid", respondWith(200));

  let isInvalidArg = e => e.result == Cr.NS_ERROR_INVALID_ARG;
  Assert.throws(
    () => gCompleter.completeViaOHTTP([], url, callback),
    isInvalidArg
  );
  Assert.throws(
    () => gCompleter.completeViaOHTTP(PREFIXES, "", callback),
    isInvalidArg
  );
  Assert.equal(handler.hits.length, 0);
});

add_task(async function test_complete_via_ohttp_success() {
  let body = gTestUtils.makeSearchHashesResponseV5(["c".repeat(32)], [1], 300);
  let { handler } = serve("success", respondWith(200, body));
  let url = `https://safebrowsing.example.test${SEARCH_PATH}?t=success`;

  let result = await completeViaOHTTP(PREFIXES, url);

  Assert.deepEqual(result, { body });
  Assert.equal(handler.hits.length, 1);
  Assert.deepEqual(handler.hits[0].sort(), PREFIXES.map(p => btoa(p)).sort());
  let { method, contentType, inner } = gRelayRequests.at(-1);
  Assert.equal(method, "POST");
  Assert.equal(contentType, "message/ohttp-req");
  Assert.equal(inner.method, "GET");
  Assert.equal(inner.scheme, "https");
  Assert.equal(inner.authority, "safebrowsing.example.test");
  Assert.ok(inner.path.startsWith(`${SEARCH_PATH}?t=success&`));
});

add_task(async function test_complete_via_ohttp_empty_body() {
  let { url } = serve("empty", respondWith(200));

  Assert.deepEqual(await completeViaOHTTP(PREFIXES, url), { body: "" });
});

add_task(async function test_complete_via_ohttp_http_error() {
  let { url } = serve("http-error", respondWith(503));

  let result = await completeViaOHTTP(PREFIXES, url);

  Assert.ok(!Components.isSuccessCode(result.status));
});

add_task(async function test_complete_via_ohttp_relay_error() {
  let { url, handler } = serve("relay-error", () => ({ relayStatus: 500 }));

  let result = await completeViaOHTTP(PREFIXES, url);

  Assert.deepEqual(result, { status: Cr.NS_ERROR_ABORT });
  Assert.equal(handler.hits.length, 1, "the request reached the relay");
});

add_task(async function test_complete_via_ohttp_relay_empty_response() {
  let relayHits = 0;
  gServer.registerPathHandler("/relay-empty", (request, response) => {
    relayHits++;
    response.setStatusLine(request.httpVersion, 200, "OK");
    response.setHeader("Content-Type", "message/ohttp-res", false);
  });
  Services.prefs.setStringPref(
    PREF_RELAY_URL,
    `http://localhost:${gServer.identity.primaryPort}/relay-empty`
  );
  let { url } = serve("relay-empty", respondWith(200));

  let result = await completeViaOHTTP(PREFIXES, url);

  Assert.deepEqual(result, { status: Cr.NS_ERROR_ABORT });
  Assert.equal(relayHits, 1, "the request reached the relay");
  Services.prefs.setStringPref(PREF_RELAY_URL, gRelayURL);
  gServer.registerPathHandler("/relay-empty", null);
});

add_task(async function test_complete_via_ohttp_no_relay_url() {
  let { url, handler } = serve("no-relay", respondWith(200));
  Services.prefs.setStringPref(PREF_RELAY_URL, "");
  let observers = quitObserverCount();

  let result = await completeViaOHTTP(PREFIXES, url);

  Assert.deepEqual(result, { status: Cr.NS_ERROR_NOT_AVAILABLE });
  Assert.equal(handler.hits.length, 0, "no request without a relay");
  Assert.equal(quitObserverCount(), observers, "no observer is left behind");
  Services.prefs.setStringPref(PREF_RELAY_URL, gRelayURL);
});

add_task(async function test_complete_via_ohttp_no_key_config() {
  let { url, handler } = serve("no-key", respondWith(200));
  await setKeyRecords([]);
  let observers = quitObserverCount();

  let result = await completeViaOHTTP(PREFIXES, url);

  Assert.deepEqual(result, { status: Cr.NS_ERROR_NOT_AVAILABLE });
  Assert.equal(handler.hits.length, 0, "no request without a key");
  Assert.equal(quitObserverCount(), observers, "no observer is left behind");
  await setKeyRecords([keyRecord()]);
});

add_task(async function test_complete_via_ohttp_malformed_key_config() {
  let { url } = serve("malformed-key", respondWith(200));
  let config = new Uint8Array([7, 0x00, 0x20, 1, 2, 3]);
  await setKeyRecords([
    { id: "latest", key_id: config[0], key_config: config.toBase64() },
  ]);
  let relayHits = gRelayRequests.length;

  let result = await completeViaOHTTP(PREFIXES, url);

  Assert.ok(!Components.isSuccessCode(result.status));
  Assert.equal(
    gRelayRequests.length,
    relayHits,
    "no request reaches the relay"
  );
  await setKeyRecords([keyRecord()]);
});

add_task(async function test_complete_via_ohttp_key_wait_timeout() {
  let { url, handler } = serve("key-timeout", respondWith(200));
  await setKeyRecords([]);
  let client = RemoteSettings(KEY_COLLECTION);
  let records = Promise.withResolvers();
  client.get = () => records.promise;
  Services.prefs.setIntPref(PREF_TIMEOUT, 100);

  let result = await completeViaOHTTP(PREFIXES, url);

  Assert.deepEqual(result, { status: Cr.NS_ERROR_NOT_AVAILABLE });
  Assert.equal(handler.hits.length, 0, "no request without a key");
  Services.prefs.clearUserPref(PREF_TIMEOUT);
  records.resolve([]);
  delete client.get;
  await setKeyRecords([keyRecord()]);
});

add_task(async function test_complete_via_ohttp_channel_open_failure() {
  let result = await completeViaOHTTP(PREFIXES, "not a url");

  Assert.ok(!Components.isSuccessCode(result.status));
});

add_task(async function test_complete_via_ohttp_timeout() {
  Services.prefs.setIntPref(PREF_TIMEOUT, 200);
  let { url } = serve("timeout", respondAfter(2000));

  let result = await completeViaOHTTP(PREFIXES, url);

  Assert.ok(!Components.isSuccessCode(result.status));
  Services.prefs.clearUserPref(PREF_TIMEOUT);
});

add_task(async function test_complete_via_ohttp_backoff() {
  let { url, handler } = serve("backoff", respondWith(503));

  await completeViaOHTTP(PREFIXES, url);
  let result = await completeViaOHTTP(PREFIXES, url);

  Assert.deepEqual(result, { status: Cr.NS_ERROR_ABORT });
  Assert.equal(handler.hits.length, 1, "backed-off request never sent");
});

add_task(async function test_ohttp_error_does_not_back_off_completion() {
  let status = 503;
  let { url, handler } = serve("rt-error", () => ({ status }));

  await completeViaOHTTP(PREFIXES, url);
  Assert.deepEqual(await completeViaOHTTP(PREFIXES, url), {
    status: Cr.NS_ERROR_ABORT,
  });

  status = 200;
  Assert.equal(await complete(PREFIXES[0], url), Cr.NS_OK);
  Assert.equal(handler.hits.length, 2, "completion reached the server");
});

add_task(async function test_completion_error_does_not_back_off_ohttp() {
  let status = 503;
  let { url, handler } = serve("completion-error", () => ({ status }));

  Assert.ok(!Components.isSuccessCode(await complete(PREFIXES[0], url)));
  Assert.equal(await complete(PREFIXES[0], url), Cr.NS_ERROR_ABORT);
  Assert.equal(handler.hits.length, 1, "completion backoff is live");

  status = 200;
  Assert.deepEqual(await completeViaOHTTP(PREFIXES, url), { body: "" });
  Assert.equal(handler.hits.length, 2, "OHTTP request reached the server");
});

add_task(async function test_key_change_resets_ohttp_backoff() {
  let status = 503;
  let { url, handler } = serve("key-change", () => ({ status }));
  let { url: completionUrl, handler: completionHandler } = serve(
    "key-change-completion",
    respondWith(503)
  );

  await completeViaOHTTP(PREFIXES, url);
  Assert.deepEqual(await completeViaOHTTP(PREFIXES, url), {
    status: Cr.NS_ERROR_ABORT,
  });
  Assert.equal(handler.hits.length, 1, "OHTTP backoff is live");
  await complete(PREFIXES[0], completionUrl);
  Assert.equal(await complete(PREFIXES[0], completionUrl), Cr.NS_ERROR_ABORT);

  await setKeyRecords([]);
  await setKeyRecords([keyRecord()]);

  status = 200;
  Assert.deepEqual(await completeViaOHTTP(PREFIXES, url), { body: "" });
  Assert.equal(handler.hits.length, 2, "request sent after the key change");
  Assert.equal(await complete(PREFIXES[0], completionUrl), Cr.NS_ERROR_ABORT);
  Assert.equal(completionHandler.hits.length, 1, "completion backoff stays");
});

add_task(async function test_ohttp_records_no_completion_telemetry() {
  let before = completionTelemetry();

  let { url: okUrl } = serve("telemetry-ok", respondWith(200));
  Assert.deepEqual(await completeViaOHTTP(PREFIXES, okUrl), { body: "" });
  let { url: errorUrl } = serve("telemetry-error", respondWith(503));
  Assert.ok(
    !Components.isSuccessCode(
      (await completeViaOHTTP(PREFIXES, errorUrl)).status
    )
  );
  Services.prefs.setIntPref(PREF_TIMEOUT, 200);
  let { url: slowUrl } = serve("telemetry-timeout", respondAfter(2000));
  Assert.ok(
    !Components.isSuccessCode(
      (await completeViaOHTTP(PREFIXES, slowUrl)).status
    )
  );
  Services.prefs.clearUserPref(PREF_TIMEOUT);

  Assert.deepEqual(completionTelemetry(), before);

  let { url: completionUrl } = serve("telemetry-completion", respondWith(200));
  Assert.equal(await complete(PREFIXES[0], completionUrl), Cr.NS_OK);
  Assert.notDeepEqual(
    completionTelemetry(),
    before,
    "a completion request does record"
  );
});

add_task(async function test_complete_via_ohttp_callback_on_shutdown() {
  let received = Promise.withResolvers();
  let response = Promise.withResolvers();
  let { url, handler } = serve("shutdown", () => {
    received.resolve();
    return response.promise;
  });
  let inFlight = completeViaOHTTP(PREFIXES, url);
  await received.promise;

  let { url: keyWaitUrl, handler: keyWaitHandler } = serve(
    "shutdown-key-wait",
    respondWith(200)
  );
  await setKeyRecords([]);
  let client = RemoteSettings(KEY_COLLECTION);
  let getCalled = Promise.withResolvers();
  let records = Promise.withResolvers();
  client.get = () => {
    getCalled.resolve();
    return records.promise;
  };
  let waitingForKey = completeViaOHTTP(PREFIXES, keyWaitUrl);
  await getCalled.promise;

  Services.startup.advanceShutdownPhase(
    Services.startup.SHUTDOWN_PHASE_APPSHUTDOWNCONFIRMED
  );

  Assert.deepEqual(await inFlight, { status: Cr.NS_ERROR_ABORT });
  response.resolve({ status: 200 });

  records.resolve([keyRecord()]);
  Assert.deepEqual(await waitingForKey, { status: Cr.NS_ERROR_NOT_AVAILABLE });
  Assert.equal(keyWaitHandler.hits.length, 0, "no request after the key wait");
  delete client.get;

  Assert.deepEqual(await completeViaOHTTP(PREFIXES, url), {
    status: Cr.NS_ERROR_ABORT,
  });
  Assert.equal(handler.hits.length, 1, "no request after shutdown");
});
