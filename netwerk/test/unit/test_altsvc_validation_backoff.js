/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// A failed Alt-Svc validation must not be repeated for every response that
// carries the same Alt-Svc header. It is retried after
// network.http.altsvc.validation_retry_base_delay seconds, then after twice
// that, and right away after a network change.
//
// The alternate is a plain TCP server that closes every connection, so each
// validation shows up as one accepted connection and fails quickly.

const { NodeHTTP2Server } = ChromeUtils.importESModule(
  "resource://testing-common/NodeServer.sys.mjs"
);
const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

const override = Cc["@mozilla.org/network/native-dns-override;1"].getService(
  Ci.nsINativeDNSResolverOverride
);

const HOST = "foo.example.com";
const BASE_DELAY_S = 3;

let h2Server;
let altServer;
let altConnections = 0;

function sleep(ms) {
  // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
  return new Promise(resolve => do_timeout(ms, resolve));
}

add_setup(async function () {
  do_get_profile();
  let certdb = Cc["@mozilla.org/security/x509certdb;1"].getService(
    Ci.nsIX509CertDB
  );
  addCertFromFile(certdb, "http2-ca.pem", "CTu,u,u");

  Services.prefs.setBoolPref("network.http.altsvc.enabled", true);
  // With Happy Eyeballs, an h2 Alt-Svc header is not validated at all (see
  // AltSvcMapping::ProcessHeader). The backoff does not depend on it.
  Services.prefs.setBoolPref("network.http.happy_eyeballs_enabled", false);
  Services.prefs.setIntPref(
    "network.http.altsvc.validation_retry_base_delay",
    BASE_DELAY_S
  );
  override.addIPOverride(HOST, "127.0.0.1");

  h2Server = new NodeHTTP2Server();
  await h2Server.start();
  await h2Server.registerPathHandler("/altsvc", (req, resp) => {
    resp.setHeader("Alt-Svc", "h2=" + req.headers["x-altsvc"]);
    resp.writeHead(200, { "Content-Type": "text/plain" });
    resp.end("ok");
  });

  altServer = Cc["@mozilla.org/network/server-socket;1"].createInstance(
    Ci.nsIServerSocket
  );
  altServer.init(-1, true, -1);
  altServer.asyncListen({
    onSocketAccepted(_server, transport) {
      altConnections++;
      transport.close(Cr.NS_BINDING_ABORTED);
    },
    onStopListening() {},
  });

  registerCleanupFunction(async () => {
    Services.prefs.clearUserPref("network.http.altsvc.enabled");
    Services.prefs.clearUserPref("network.http.happy_eyeballs_enabled");
    Services.prefs.clearUserPref(
      "network.http.altsvc.validation_retry_base_delay"
    );
    override.clearOverrides();
    altServer.close();
    await h2Server.stop();
  });
});

// Loads a response that advertises the alternate.
async function loadWithAltSvc() {
  let chan = NetUtil.newChannel({
    uri: `https://${HOST}:${h2Server.port()}/altsvc`,
    loadUsingSystemPrincipal: true,
  }).QueryInterface(Ci.nsIHttpChannel);
  chan.loadFlags = Ci.nsIRequest.LOAD_BYPASS_CACHE;
  chan.setRequestHeader("x-altsvc", `":${altServer.port}"`, false);
  await new Promise(resolve => {
    chan.asyncOpen(new ChannelListener(resolve, null, CL_ALLOW_UNKNOWN_CL));
  });
}

// Waits for the validation to reach the alternate and fail.
async function expectValidation(aConnections, aMessage) {
  await loadWithAltSvc();
  await TestUtils.waitForCondition(
    () => altConnections >= aConnections,
    aMessage
  );
  Assert.equal(altConnections, aConnections, aMessage);
  // Let the failure be recorded.
  await sleep(500);
}

async function expectNoValidation(aMessage) {
  let before = altConnections;
  await loadWithAltSvc();
  await sleep(1000);
  Assert.equal(altConnections, before, aMessage);
}

add_task(async function test_failed_validation_backs_off() {
  await expectValidation(1, "the first Alt-Svc header starts a validation");
  await expectNoValidation("a failed validation is not repeated right away");

  await sleep(BASE_DELAY_S * 1000);
  await expectValidation(2, "the validation is retried after the backoff");
  await expectNoValidation("the next backoff is longer");

  Services.obs.notifyObservers(null, "network:link-status-changed", "changed");
  await sleep(500);
  await expectValidation(3, "a network change allows another validation");
});
