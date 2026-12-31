/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// If an HTTP/2 stream is reset with an error, or its connection goes away, the
// server may have already acted on the request, so a POST must not be sent again.
// It can be resent if the server says it didn't process it.

const { NodeHTTP2Server, with_node_servers } = ChromeUtils.importESModule(
  "resource://testing-common/NodeServer.sys.mjs"
);

const INTERNAL_ERROR = 2;
const REFUSED_STREAM = 7;

// Runs in node.  Fails the first `count` requests once their body has arrived.
function failingHandler(req, res) {
  const url = new URL(req.url, "https://localhost");
  const failure = url.searchParams.get("failure");
  const count = Number(url.searchParams.get("count"));
  req.resume();
  req.on("end", () => {
    global.requests = (global.requests || 0) + 1;
    if (global.requests > count) {
      res.writeHead(200, { "Content-Length": 2 });
      res.end("ok");
      return;
    }
    const session = req.stream.session;
    if (failure == "drop") {
      session.destroy();
    } else if (failure == "goaway") {
      // The last stream the server processed is the one before this.
      session.goaway(0, req.stream.id - 2);
    } else {
      req.stream.close(Number(failure));
    }
  });
}

async function sendRequest(server, method, failure, count, flags) {
  let chan = makeChan(
    `${server.origin()}/fail?failure=${failure}&count=${count}`
  );
  if (method == "POST") {
    let stream = Cc["@mozilla.org/io/string-input-stream;1"].createInstance(
      Ci.nsIStringInputStream
    );
    stream.setByteStringData("item=book");
    chan
      .QueryInterface(Ci.nsIUploadChannel)
      .setUploadStream(stream, "application/x-www-form-urlencoded", -1);
  }
  chan.requestMethod = method;
  let [, body] = await channelOpenPromise(chan, flags);
  return {
    body,
    requests: await server.execute("global.requests"),
  };
}

// Runs callback with a new server for each failure, over a new connection and one
// that was already used.
async function forEachConnection(failures, callback) {
  for (let happyEyeballs of [true, false]) {
    Services.prefs.setBoolPref(
      "network.http.happy_eyeballs_enabled",
      happyEyeballs
    );
    for (let used of [false, true]) {
      for (let failure of failures) {
        info(`happyEyeballs=${happyEyeballs} used=${used} failure=${failure}`);
        await with_node_servers([NodeHTTP2Server], async server => {
          await server.registerPathHandler("/fail", failingHandler);
          await server.registerPathHandler("/get", (req, res) => {
            res.writeHead(200, { "Content-Length": 2 });
            res.end("ok");
          });
          if (used) {
            await channelOpenPromise(makeChan(`${server.origin()}/get`));
          }
          await callback(server, failure);
        });
      }
    }
  }
}

add_setup(function () {
  let certdb = Cc["@mozilla.org/security/x509certdb;1"].getService(
    Ci.nsIX509CertDB
  );
  addCertFromFile(certdb, "http2-ca.pem", "CTu,u,u");
  registerCleanupFunction(() => {
    Services.prefs.clearUserPref("network.http.happy_eyeballs_enabled");
  });
});

add_task(async function test_post_may_have_been_processed() {
  await forEachConnection([INTERNAL_ERROR, "drop"], async (server, failure) => {
    let result = await sendRequest(
      server,
      "POST",
      failure,
      Infinity,
      CL_EXPECT_FAILURE
    );
    equal(result.requests, 1, "POST sent once");
  });
});

add_task(async function test_post_not_processed() {
  await forEachConnection(
    [REFUSED_STREAM, "goaway"],
    async (server, failure) => {
      let result = await sendRequest(server, "POST", failure, 1);
      equal(result.body, "ok");
      equal(result.requests, 2, "POST was retried");
    }
  );
});

add_task(async function test_get_is_retried() {
  await forEachConnection([INTERNAL_ERROR, "drop"], async (server, failure) => {
    let result = await sendRequest(server, "GET", failure, 2);
    equal(result.body, "ok");
    equal(result.requests, 3, "GET was retried");
  });
});
