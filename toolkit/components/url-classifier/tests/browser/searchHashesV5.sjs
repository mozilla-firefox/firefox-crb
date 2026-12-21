"use strict";

const urlClassifierTestUtils = Cc[
  "@mozilla.org/url-classifier/test-utils;1"
].getService(Ci.nsIUrlClassifierTestUtils);

const binaryHttp = Cc["@mozilla.org/network/binary-http;1"].getService(
  Ci.nsIBinaryHttp
);

const STATE_KEY = "searchHashesV5";
const OHTTP_SERVER_KEY = "searchHashesV5-ohttp-server";
const HUNG_KEY = "searchHashesV5-hung";
const CACHE_DURATION_SEC = 300;
const OMIT_CACHE_DURATION = 0xffffffff;
const DEFAULT_HOSTS = {
  "test1.example.com/": [1],
  "test2.example.com/": [2],
  "malware.example.com/": [1],
};

function loadState() {
  let saved = getState(STATE_KEY);
  return saved
    ? JSON.parse(saved)
    : { mode: "", log: [], hosts: { ...DEFAULT_HOSTS } };
}

function fullHashOf(host) {
  return atob(
    urlClassifierTestUtils
      .generateFullHash(host)
      .replace(/-/g, "+")
      .replace(/_/g, "/")
  );
}

function searchResponse(state, prefixes) {
  let fullHashes = [];
  let threatTypes = [];
  for (let [host, types] of Object.entries(state.hosts)) {
    let fullHash = fullHashOf(host);
    if (!prefixes.includes(btoa(fullHash.substring(0, 4)))) {
      continue;
    }
    for (let type of types) {
      fullHashes.push(fullHash);
      threatTypes.push(type);
    }
  }
  return { fullHashes, threatTypes };
}

function ohttpServer() {
  let server;
  getObjectState(OHTTP_SERVER_KEY, saved => {
    server = saved;
  });
  if (!server) {
    server = Cc["@mozilla.org/network/oblivious-http;1"]
      .getService(Ci.nsIObliviousHttp)
      .server();
    setObjectState(OHTTP_SERVER_KEY, server);
  }
  return server.QueryInterface(Ci.nsIObliviousHttpServer);
}

function handleControl(state, params, response) {
  switch (params.get("action")) {
    case "ohttpConfig":
      response.write(new Uint8Array(ohttpServer().encodedConfig).toBase64());
      return;
    case "reset":
      releaseHung();
      setState(STATE_KEY, "");
      return;
    case "count":
      response.write(String(state.log.length));
      return;
    case "log":
      response.write(JSON.stringify(state.log));
      return;
    case "setMode":
      state.mode = params.get("mode");
      break;
    case "release":
      releaseHung();
      state.mode = "";
      break;
    case "setHost": {
      let types = params.get("type").split(",").map(Number);
      if (types.includes(0)) {
        delete state.hosts[params.get("host")];
      } else {
        state.hosts[params.get("host")] = types;
      }
      break;
    }
  }
  setState(STATE_KEY, JSON.stringify(state));
}

function search(state, params) {
  let prefixes = params.getAll("hashPrefixes");
  let { fullHashes, threatTypes } = searchResponse(state, prefixes);
  let mode = state.mode;

  state.log.push(prefixes.length);
  if (mode.endsWith("-once")) {
    state.mode = "";
  }
  setState(STATE_KEY, JSON.stringify(state));

  if (
    mode == "error-once" ||
    (mode == "error-unless-hit" && !fullHashes.length)
  ) {
    return { status: 503, body: "" };
  }
  if (mode == "empty-once") {
    return { status: 200, body: "" };
  }
  if (mode == "malformed-once") {
    return { status: 200, body: "\xff\xff\xff" };
  }
  return {
    hang: mode == "hang",
    status: 200,
    body: urlClassifierTestUtils.makeSearchHashesResponseV5(
      fullHashes,
      threatTypes,
      mode == "no-duration-once" ? OMIT_CACHE_DURATION : CACHE_DURATION_SEC
    ),
  };
}

function hungReplies() {
  let hung;
  getObjectState(HUNG_KEY, saved => {
    hung = saved;
  });
  if (!hung) {
    hung = { QueryInterface: ChromeUtils.generateQI([]), replies: [] };
    setObjectState(HUNG_KEY, hung);
  }
  return hung.replies;
}

// In "hang" mode, holds the reply until action=release or action=reset.
function reply(response, result, send) {
  if (!result.hang) {
    send();
    return;
  }
  response.processAsync();
  hungReplies().push(() => {
    send();
    response.finish();
  });
}

function releaseHung() {
  for (let send of hungReplies().splice(0)) {
    send();
  }
}

// Answers the encapsulated hashes.search request instead of forwarding it.
function handleRelay(state, request, response) {
  let stream = Cc["@mozilla.org/binaryinputstream;1"].createInstance(
    Ci.nsIBinaryInputStream
  );
  stream.setInputStream(request.bodyInputStream);
  let decapsulated = ohttpServer().decapsulate(
    stream.readByteArray(stream.available())
  );
  let { path } = binaryHttp.decodeRequest(decapsulated.request);
  let result = search(
    state,
    new URLSearchParams(path.substring(path.indexOf("?")))
  );
  reply(response, result, () => {
    let encapsulated = decapsulated.encapsulate(
      binaryHttp.encodeResponse({
        QueryInterface: ChromeUtils.generateQI(["nsIBinaryHttpResponse"]),
        status: result.status,
        headerNames: ["content-type"],
        headerValues: ["application/x-protobuf"],
        content: Array.from(result.body, c => c.charCodeAt(0)),
      })
    );
    response.setHeader("Content-Type", "message/ohttp-res", false);
    response.write(String.fromCharCode(...encapsulated));
  });
}

function handleRequest(request, response) {
  let params = new URLSearchParams(request.queryString);
  let state = loadState();

  if (params.get("action") == "relay") {
    handleRelay(state, request, response);
    return;
  }
  if (params.has("action")) {
    handleControl(state, params, response);
    return;
  }

  let result = search(state, params);
  reply(response, result, () => {
    response.setStatusLine(request.httpVersion, result.status, "");
    response.write(result.body);
  });
}
