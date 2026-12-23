/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/* global add_task, Assert, do_timeout */

const {
  Client,
  ClientSettings,
  Method,
  NetworkError,
  NetworkTimeoutError,
  Request,
} = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/uniffi-bindgen-gecko-js/components/generated/RustViaduct.sys.mjs"
);

async function sendTestRequest(client, url) {
  return await client.send(
    new Request({
      method: Method.GET,
      url,
      headers: new Map(),
      body: null,
    })
  );
}

function createServerSocket() {
  let server = Cc["@mozilla.org/network/server-socket;1"].createInstance(
    Ci.nsIServerSocket
  );
  server.init(-1, true, -1);
  return server;
}

add_task(async function test_connection_refused_is_network_error() {
  // Bind a port and release it so that nothing is listening on it.
  let server = createServerSocket();
  let port = server.port;
  server.close();
  const client = Client.init(new ClientSettings({}));

  await Assert.rejects(
    sendTestRequest(client, `https://localhost:${port}`),
    e => e instanceof NetworkError,
    "A refused connection is reported as NetworkError"
  );
});

add_task(async function test_connection_closed_is_network_error() {
  // Accept connections and close them without sending a response.
  let server = createServerSocket();
  server.asyncListen({
    onSocketAccepted(aServ, aTransport) {
      aTransport.close(Cr.NS_OK);
    },
    onStopListening() {},
  });
  const client = Client.init(new ClientSettings({}));

  try {
    await Assert.rejects(
      sendTestRequest(client, `https://localhost:${server.port}`),
      e => e instanceof NetworkError,
      "A connection closed by the server is reported as NetworkError"
    );
  } finally {
    server.close();
  }
});

add_task(async function test_unknown_host_is_network_error() {
  const client = Client.init(new ClientSettings({}));
  await Assert.rejects(
    sendTestRequest(client, "https://does-not-exist.invalid"),
    e => e instanceof NetworkError,
    "An unresolvable host is reported as NetworkError"
  );
});

add_task(async function test_stalled_server_is_network_timeout_error() {
  // Accept connections but never respond, so the TLS handshake stalls until
  // the request times out.
  let server = createServerSocket();
  let connections = [];
  server.asyncListen({
    onSocketAccepted(aServ, aTransport) {
      connections.push(aTransport);
    },
    onStopListening() {},
  });

  // Construct client with a 10ms timeout and test that we see a
  // NetworkTimeoutError.  Give up after 5s so that this test will fail rather
  // than hang.
  const client = Client.init(new ClientSettings({ timeout: 10 }));
  let giveUp = new Promise((resolve, reject) =>
    do_timeout(5000, () => reject(new Error("Request never timed out")))
  );

  try {
    await Assert.rejects(
      Promise.race([
        sendTestRequest(client, `https://localhost:${server.port}`),
        giveUp,
      ]),
      e => e instanceof NetworkTimeoutError,
      "A request that times out is reported as NetworkTimeoutError"
    );
  } finally {
    connections.forEach(c => c.close(Cr.NS_OK));
    server.close();
  }
});
