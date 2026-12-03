/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// HTTP/3 attempts to a UDP port that lose to TCP without receiving anything
// back are counted. Once network.http.http3.no_response_block_threshold is
// reached, HTTP/3 to that port is no longer attempted until the network
// changes.

var { setTimeout } = ChromeUtils.importESModule(
  "resource://gre/modules/Timer.sys.mjs"
);

const { NodeHTTP2Server, HTTP3Server } = ChromeUtils.importESModule(
  "resource://testing-common/NodeServer.sys.mjs"
);

const override = Cc["@mozilla.org/network/native-dns-override;1"].getService(
  Ci.nsINativeDNSResolverOverride
);

const mockController = Cc[
  "@mozilla.org/network/mock-network-controller;1"
].getService(Ci.nsIMockNetworkLayerController);

const kHost = "foo.example.com";
// Not covered by the test certificate, so the handshake fails after the server
// has answered.
const kBadCertHost = "bad.example.org";
const kThreshold = 2;

let h2Server;
let h3Server;
let h3Port;

add_setup(async function () {
  let certdb = Cc["@mozilla.org/security/x509certdb;1"].getService(
    Ci.nsIX509CertDB
  );
  addCertFromFile(certdb, "http2-ca.pem", "CTu,u,u");

  Services.prefs.setBoolPref("network.http.happy_eyeballs_enabled", true);
  Services.prefs.setBoolPref("network.http.http3.enable", true);
  Services.prefs.setBoolPref("network.socket.attach_mock_network_layer", true);
  Services.prefs.setBoolPref("network.http.http3.use_nspr_for_io", true);
  Services.prefs.setIntPref("network.http.speculative-parallel-limit", 0);

  h2Server = new NodeHTTP2Server();
  await h2Server.start();
  await h2Server.registerPathHandler("/", (_req, resp) => {
    resp.writeHead(200, { "Content-Type": "text/plain" });
    resp.end("ok");
  });

  h3Server = new HTTP3Server();
  await h3Server.start(
    Services.env.get("MOZ_HTTP3_SERVER_PATH"),
    Services.env.get("MOZ_HTTP3_CERT_DB_PATH")
  );
  h3Port = h3Server.port();

  override.addIPOverride(kHost, "127.0.0.1");
  override.addIPOverride(kBadCertHost, "127.0.0.1");
  Services.prefs.setCharPref(
    "network.http.http3.alt-svc-mapping-for-testing",
    `${kHost};h3=:${h3Port},${kBadCertHost};h3=:${h3Port}`
  );

  registerCleanupFunction(async () => {
    Services.prefs.clearUserPref("network.http.happy_eyeballs_enabled");
    Services.prefs.clearUserPref("network.http.http3.enable");
    Services.prefs.clearUserPref("network.socket.attach_mock_network_layer");
    Services.prefs.clearUserPref("network.http.http3.use_nspr_for_io");
    Services.prefs.clearUserPref("network.http.speculative-parallel-limit");
    Services.prefs.clearUserPref(
      "network.http.http3.alt-svc-mapping-for-testing"
    );
    Services.prefs.clearUserPref(
      "network.http.http3.no_response_block_threshold"
    );
    override.clearOverrides();
    mockController.clearBlockedUDPAddr();
    mockController.clearFailedUDPAddr();
    await h2Server.stop();
    await h3Server.stop();
  });
});

async function closeConnections() {
  Services.obs.notifyObservers(null, "net:cancel-all-connections");
  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  await new Promise(resolve => setTimeout(resolve, 500));
}

async function fetchProtocol() {
  await closeConnections();
  let chan = NetUtil.newChannel({
    uri: `https://${kHost}:${h2Server.port()}/`,
    loadUsingSystemPrincipal: true,
  }).QueryInterface(Ci.nsIHttpChannel);
  chan.loadFlags = Ci.nsIChannel.LOAD_INITIAL_DOCUMENT_URI;
  let [req] = await new Promise(resolve => {
    chan.asyncOpen(
      new ChannelListener((r, b) => resolve([r, b]), null, CL_ALLOW_UNKNOWN_CL)
    );
  });
  Assert.equal(req.QueryInterface(Ci.nsIHttpChannel).responseStatus, 200);
  return req.protocolVersion;
}

function blockUDP() {
  mockController.blockUDPAddrIO(
    mockController.createScriptableNetAddr("127.0.0.1", h3Port)
  );
}

async function resetNetwork() {
  Services.obs.notifyObservers(null, "network:link-status-changed", "changed");
  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  await new Promise(resolve => setTimeout(resolve, 500));
}

add_task(async function test_h3_blocked_after_threshold() {
  Services.prefs.setIntPref(
    "network.http.http3.no_response_block_threshold",
    kThreshold
  );
  await resetNetwork();

  Assert.equal(await fetchProtocol(), "h3", "HTTP/3 works before blocking");

  blockUDP();
  for (let i = 0; i < kThreshold; i++) {
    Assert.equal(await fetchProtocol(), "h2", "falls back to HTTP/2");
  }
  mockController.clearBlockedUDPAddr();

  Assert.equal(
    await fetchProtocol(),
    "h2",
    "HTTP/3 is not attempted once the port is considered blocked"
  );

  await resetNetwork();
  Assert.equal(
    await fetchProtocol(),
    "h3",
    "HTTP/3 is attempted again after a network change"
  );
});

// An HTTP/3 attempt that fails on its own, before TCP wins, is counted too.
add_task(async function test_h3_failure_counted() {
  Services.prefs.setIntPref(
    "network.http.http3.no_response_block_threshold",
    kThreshold
  );
  await resetNetwork();

  mockController.failUDPAddrIO(
    mockController.createScriptableNetAddr("127.0.0.1", h3Port)
  );
  for (let i = 0; i < kThreshold; i++) {
    Assert.equal(await fetchProtocol(), "h2", "falls back to HTTP/2");
  }
  mockController.clearFailedUDPAddr();

  Assert.equal(
    await fetchProtocol(),
    "h2",
    "HTTP/3 is not attempted once the port is considered blocked"
  );
});

// An HTTP/3 win resets the count, so failures have to be consecutive.
add_task(async function test_h3_success_resets_count() {
  Services.prefs.setIntPref(
    "network.http.http3.no_response_block_threshold",
    kThreshold
  );
  await resetNetwork();

  blockUDP();
  Assert.equal(await fetchProtocol(), "h2", "falls back to HTTP/2");
  mockController.clearBlockedUDPAddr();
  Assert.equal(await fetchProtocol(), "h3", "HTTP/3 wins and resets");

  blockUDP();
  Assert.equal(await fetchProtocol(), "h2", "falls back to HTTP/2");
  mockController.clearBlockedUDPAddr();
  Assert.equal(
    await fetchProtocol(),
    "h3",
    "HTTP/3 is still attempted after non-consecutive failures"
  );
});

// An HTTP/3 attempt that fails after the server answered (here with a
// certificate error) resets the count rather than adding to it.
add_task(async function test_h3_failure_with_response_resets_count() {
  Services.prefs.setIntPref(
    "network.http.http3.no_response_block_threshold",
    kThreshold
  );
  await resetNetwork();

  blockUDP();
  Assert.equal(await fetchProtocol(), "h2", "falls back to HTTP/2");
  mockController.clearBlockedUDPAddr();

  await closeConnections();
  let chan = NetUtil.newChannel({
    uri: `https://${kBadCertHost}:${h2Server.port()}/`,
    loadUsingSystemPrincipal: true,
  }).QueryInterface(Ci.nsIHttpChannel);
  await new Promise(resolve => {
    chan.asyncOpen(new ChannelListener(resolve, null, CL_EXPECT_FAILURE));
  });
  Assert.ok(!Components.isSuccessCode(chan.status), "certificate error");

  blockUDP();
  Assert.equal(await fetchProtocol(), "h2", "falls back to HTTP/2");
  mockController.clearBlockedUDPAddr();
  Assert.equal(
    await fetchProtocol(),
    "h3",
    "HTTP/3 is still attempted after a failure where the server answered"
  );
});

add_task(async function test_threshold_zero_disables_check() {
  Services.prefs.setIntPref(
    "network.http.http3.no_response_block_threshold",
    0
  );
  await resetNetwork();

  blockUDP();
  for (let i = 0; i < kThreshold + 1; i++) {
    Assert.equal(await fetchProtocol(), "h2", "falls back to HTTP/2");
  }
  mockController.clearBlockedUDPAddr();

  Assert.equal(
    await fetchProtocol(),
    "h3",
    "HTTP/3 is still attempted when the check is disabled"
  );
});
