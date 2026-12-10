/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// A SOCKS proxy can't carry HTTP/3, so a WebTransport session through one
// must not be dispatched with an HTTP/3 connection info. It either uses
// HTTP/2 or fails. Each case first connects without the proxy to show the
// session would be established over HTTP/3.

/* import-globals-from head_webtransport.js */

const { NodeSocks5ForwardServer } = ChromeUtils.importESModule(
  "resource://testing-common/NodeServer.sys.mjs"
);

const pps = Cc["@mozilla.org/network/protocol-proxy-service;1"].getService();

const HOST = "foo.example.com";

let h3Port;
let socksServer;
let gFilter = null;

class SocksRemoteDnsFilter {
  constructor(port) {
    this._port = port;
    this.QueryInterface = ChromeUtils.generateQI(["nsIProtocolProxyFilter"]);
  }
  applyFilter(uri, pi, cb) {
    cb.onProxyFilterResult(
      pps.newProxyInfo(
        "socks",
        "127.0.0.1",
        this._port,
        "",
        "",
        Ci.nsIProxyInfo.TRANSPARENT_PROXY_RESOLVES_HOST,
        1000,
        null
      )
    );
  }
}

function setSocksProxy(enabled) {
  if (gFilter) {
    pps.unregisterFilter(gFilter);
    gFilter = null;
  }
  if (enabled) {
    gFilter = new SocksRemoteDnsFilter(socksServer.port());
    pps.registerFilter(gFilter, 10);
  }
}

function setHappyEyeballs(enabled) {
  Services.prefs.setBoolPref("network.http.happy_eyeballs_enabled", enabled);
  Services.prefs.setBoolPref(
    "network.http.happy_eyeballs_proxy_enabled",
    enabled
  );
  Services.prefs.setBoolPref(
    "network.http.happy_eyeballs_upgrade_enabled",
    enabled
  );
}

function resetConnections() {
  Services.obs.notifyObservers(null, "net:cancel-all-connections");
  Services.dns.clearCache(true);
}

add_setup(async function setup() {
  do_get_profile();

  h3Port = Services.env.get("MOZHTTP3_PORT");
  Assert.notEqual(h3Port, null);
  Assert.notEqual(h3Port, "");

  Services.prefs.setBoolPref("network.http.http3.enable", true);
  Services.prefs.setBoolPref("network.webtransport.enabled", true);
  Services.prefs.setBoolPref("network.proxy.allow_hijacking_localhost", true);
  Services.prefs.setBoolPref("network.dns.disableIPv6", true);
  Services.prefs.setCharPref("network.dns.localDomains", HOST);

  let certdb = Cc["@mozilla.org/security/x509certdb;1"].getService(
    Ci.nsIX509CertDB
  );
  addCertFromFile(certdb, "http2-ca.pem", "CTu,u,u");

  socksServer = new NodeSocks5ForwardServer();
  await socksServer.start();

  registerCleanupFunction(async () => {
    setSocksProxy(false);
    await socksServer.stop();
    Services.prefs.clearUserPref("network.http.http3.enable");
    Services.prefs.clearUserPref("network.webtransport.enabled");
    Services.prefs.clearUserPref("network.webtransport.http2.enabled");
    Services.prefs.clearUserPref("network.proxy.allow_hijacking_localhost");
    Services.prefs.clearUserPref("network.dns.disableIPv6");
    Services.prefs.clearUserPref("network.dns.localDomains");
    Services.prefs.clearUserPref("network.http.happy_eyeballs_enabled");
    Services.prefs.clearUserPref("network.http.happy_eyeballs_proxy_enabled");
    Services.prefs.clearUserPref("network.http.happy_eyeballs_upgrade_enabled");
  });
});

function connectWebTransport() {
  let listener = new WebTransportListener().QueryInterface(
    Ci.WebTransportSessionEventListener
  );
  let webTransport = NetUtil.newWebTransport();
  let outcome = new Promise(resolve => {
    listener.ready = () => resolve(true);
    listener.closed = () => resolve(false);
  });
  webTransport.asyncConnect(
    NetUtil.newURI(`https://${HOST}:${h3Port}/success`),
    true,
    [],
    Services.scriptSecurityManager.getSystemPrincipal(),
    Ci.nsILoadInfo.SEC_ALLOW_CROSS_ORIGIN_SEC_CONTEXT_IS_NULL,
    listener
  );
  return outcome.then(ready => {
    if (ready) {
      webTransport.closeSession(0, "");
    }
    return ready;
  });
}

async function check_webtransport_fails_over_socks(happyEyeballs, http2) {
  setHappyEyeballs(happyEyeballs);
  Services.prefs.setBoolPref("network.webtransport.http2.enabled", http2);
  setSocksProxy(false);
  resetConnections();

  Assert.ok(
    await connectWebTransport(),
    "Without a proxy the WebTransport session is established over HTTP/3"
  );

  setSocksProxy(true);
  resetConnections();
  let connectsBefore = (await socksServer.connectedHostnames()).length;

  Assert.ok(
    !(await connectWebTransport()),
    "With a SOCKS proxy the WebTransport session fails"
  );

  let connects = (await socksServer.connectedHostnames()).slice(connectsBefore);
  if (http2) {
    Assert.greater(connects.length, 0, "The HTTP/2 attempt goes via SOCKS");
    Assert.ok(
      connects.every(name => name == HOST),
      `Every SOCKS CONNECT is for ${HOST}`
    );
  } else {
    Assert.deepEqual(connects, [], "No SOCKS CONNECT without HTTP/2");
  }

  setSocksProxy(false);
}

add_task(async function test_webtransport_h3_only_happy_eyeballs() {
  await check_webtransport_fails_over_socks(true, false);
});

add_task(async function test_webtransport_h3_only_legacy() {
  await check_webtransport_fails_over_socks(false, false);
});

add_task(async function test_webtransport_h2_allowed_happy_eyeballs() {
  await check_webtransport_fails_over_socks(true, true);
});

add_task(async function test_webtransport_h2_allowed_legacy() {
  await check_webtransport_fails_over_socks(false, true);
});
