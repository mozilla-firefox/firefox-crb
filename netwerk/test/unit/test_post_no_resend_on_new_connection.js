/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// If a server closes a new connection after getting a POST, and never sends a
// response, the POST must not be sent again.  It may only be resent if the
// connection had already been used for another request.

const { NodeHTTPServer, with_node_servers } = ChromeUtils.importESModule(
  "resource://testing-common/NodeServer.sys.mjs"
);

const BODY = "item=book";

// Runs in node.  Closes the connection without a response when it gets a POST,
// except that /retry is answered if it's the first request on its connection.
function setupServer(secure, delay) {
  const fs = require("fs");
  const path = require("path");
  global.posts = 0;
  global.connections = 0;

  function onConnection(socket) {
    global.connections++;
    let data = "";
    let requests = 0;
    const respond = () =>
      socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
    socket.on("error", () => {});
    socket.on("data", chunk => {
      data += chunk;
      const end = data.indexOf("\r\n\r\n");
      if (end < 0) {
        return;
      }
      if (data.startsWith("GET")) {
        data = "";
        requests++;
        respond();
        return;
      }
      if (!data.endsWith("item=book")) {
        return;
      }
      global.posts++;
      if (data.startsWith("POST /retry") && !requests) {
        respond();
        return;
      }
      // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
      setTimeout(() => socket.end(), delay);
    });
  }

  const server = secure
    ? require("tls").createServer(
        {
          key: fs.readFileSync(path.join(__dirname, "http2-cert.key")),
          cert: fs.readFileSync(path.join(__dirname, "http2-cert.pem")),
          ALPNProtocols: ["http/1.1"],
        },
        onConnection
      )
    : require("net").createServer(onConnection);
  return ADB.listenAndForwardPort(server, 0); // eslint-disable-line no-undef
}

function makePost(url) {
  let chan = makeChan(url);
  let stream = Cc["@mozilla.org/io/string-input-stream;1"].createInstance(
    Ci.nsIStringInputStream
  );
  stream.setByteStringData(BODY);
  chan
    .QueryInterface(Ci.nsIUploadChannel)
    .setUploadStream(stream, "application/x-www-form-urlencoded", -1);
  chan.requestMethod = "POST";
  return chan;
}

async function withServer({ happyEyeballs, secure, delay = 0 }, callback) {
  info(`happyEyeballs=${happyEyeballs} secure=${secure} delay=${delay}`);
  Services.prefs.setBoolPref(
    "network.http.happy_eyeballs_enabled",
    happyEyeballs
  );
  await with_node_servers([NodeHTTPServer], async server => {
    let port = await server.execute(`(${setupServer})(${secure}, ${delay})`);
    await callback(server, `http${secure ? "s" : ""}://localhost:${port}`);
  });
}

add_setup(function () {
  let certdb = Cc["@mozilla.org/security/x509certdb;1"].getService(
    Ci.nsIX509CertDB
  );
  addCertFromFile(certdb, "http2-ca.pem", "CTu,u,u");
  registerCleanupFunction(() => {
    Services.prefs.clearUserPref("network.http.speculative-parallel-limit");
    Services.prefs.clearUserPref("network.http.happy_eyeballs_enabled");
  });
});

add_task(async function test_new_connection() {
  for (let config of [
    { happyEyeballs: true, secure: false },
    { happyEyeballs: true, secure: true },
    { happyEyeballs: true, secure: false, delay: 1200 },
    { happyEyeballs: false, secure: false },
    { happyEyeballs: false, secure: true },
  ]) {
    await withServer(config, async (server, origin) => {
      let [req] = await channelOpenPromise(
        makePost(`${origin}/post`),
        CL_EXPECT_FAILURE
      );
      equal(req.status, Cr.NS_ERROR_NET_RESET);
      equal(await server.execute("global.posts"), 1, "POST sent once");
    });
  }
});

// The delay is longer than the 950ms after which an idle preconnected connection
// counts as reused.
add_task(async function test_preconnected() {
  Services.prefs.setIntPref("network.http.speculative-parallel-limit", 6);
  for (let happyEyeballs of [true, false]) {
    for (let secure of [false, true]) {
      await withServer(
        { happyEyeballs, secure, delay: 1200 },
        async (server, origin) => {
          let uri = Services.io.newURI(origin);
          Services.io
            .QueryInterface(Ci.nsISpeculativeConnect)
            .speculativeConnect(
              uri,
              Services.scriptSecurityManager.createContentPrincipal(uri, {}),
              null,
              false
            );
          while (!(await server.execute("global.connections"))) {
            await new Promise(resolve => do_timeout(10, resolve));
          }
          let [req] = await channelOpenPromise(
            makePost(`${origin}/post`),
            CL_EXPECT_FAILURE
          );
          equal(req.status, Cr.NS_ERROR_NET_RESET);
          equal(await server.execute("global.posts"), 1, "POST sent once");
        }
      );
    }
  }
  Services.prefs.clearUserPref("network.http.speculative-parallel-limit");
});

add_task(async function test_reused_connection() {
  for (let happyEyeballs of [true, false]) {
    await withServer(
      { happyEyeballs, secure: false },
      async (server, origin) => {
        await channelOpenPromise(makeChan(`${origin}/get`));
        let [req, body] = await channelOpenPromise(makePost(`${origin}/retry`));
        equal(req.status, Cr.NS_OK);
        equal(body, "ok");
        equal(await server.execute("global.posts"), 2, "POST was retried");
      }
    );
  }
});
