/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Unit tests for the NEL policy cache and report generation.

const { HttpServer } = ChromeUtils.importESModule(
  "resource://testing-common/httpd.sys.mjs"
);
const { NetworkErrorLogging, failureType } = ChromeUtils.importESModule(
  "resource://gre/modules/NetworkErrorLogging.sys.mjs"
);

let httpServer;
let port;

function handler(metadata, response) {
  let params = new URLSearchParams(metadata.queryString);
  response.setStatusLine(
    metadata.httpVersion,
    parseInt(params.get("status") || "200"),
    "Status"
  );
  if (params.has("nel")) {
    response.setHeader("NEL", params.get("nel"), false);
  }
  response.setHeader("Cache-Control", "no-store", false);
  response.write("ok");
}

add_setup(function () {
  Services.prefs.setCharPref(
    "network.dns.localDomains",
    "example.com,sub.example.com"
  );
  Services.prefs.setCharPref(
    "dom.securecontext.allowlist",
    "example.com,sub.example.com"
  );
  httpServer = new HttpServer();
  httpServer.registerPathHandler("/", handler);
  httpServer.start(-1);
  port = httpServer.identity.primaryPort;
  httpServer.identity.add("http", "example.com", port);
  httpServer.identity.add("http", "sub.example.com", port);

  registerCleanupFunction(async () => {
    Services.prefs.clearUserPref("network.dns.localDomains");
    Services.prefs.clearUserPref("dom.securecontext.allowlist");
    await httpServer.stop();
  });
});

function makeURL(host, params = {}) {
  let query = new URLSearchParams(params).toString();
  return `http://${host}:${port}/?${query}`;
}

async function load(
  url,
  { topLevel, userContextId, isPrivate, expectFailure, cancelWith } = {}
) {
  let chan = NetUtil.newChannel({
    uri: url,
    loadUsingSystemPrincipal: true,
  }).QueryInterface(Ci.nsIHttpChannel);
  if (userContextId) {
    chan.loadInfo.originAttributes = { userContextId };
  }
  if (isPrivate) {
    chan.loadInfo.originAttributes = { privateBrowsingId: 1 };
    chan.QueryInterface(Ci.nsIPrivateBrowsingChannel).setPrivate(true);
  }
  if (topLevel) {
    let cjs = Cc["@mozilla.org/cookieJarSettings;1"].createInstance(
      Ci.nsICookieJarSettings
    );
    cjs.initWithURI(Services.io.newURI(topLevel), false);
    chan.loadInfo.cookieJarSettings = cjs;
  }
  await new Promise(resolve => {
    chan.asyncOpen(
      new ChannelListener(
        resolve,
        null,
        expectFailure || cancelWith ? CL_EXPECT_FAILURE : CL_ALLOW_UNKNOWN_CL
      )
    );
    if (cancelWith) {
      chan.cancel(cancelWith);
    }
  });
  return chan;
}

function policyHeader(extra = {}) {
  return JSON.stringify({
    report_to: "group",
    max_age: 1000,
    success_fraction: 1.0,
    ...extra,
  });
}

async function registerPolicy(nel, host, extra, options) {
  let chan = await load(makeURL(host, { nel: policyHeader(extra) }), options);
  nel.registerPolicy(chan);
  return chan;
}

async function reportFor(nel, url, options) {
  let chan = await load(url, options);
  let report = nel.generateNELReport(chan);
  return report && { ...report, body: JSON.parse(report.body) };
}

add_task(async function test_report() {
  let nel = new NetworkErrorLogging();
  await registerPolicy(nel, "example.com");

  let report = await reportFor(nel, makeURL("example.com"));
  ok(report, "A request covered by a policy generates a report");
  equal(report.group, "group");
  equal(report.body.type, "ok");
  equal(report.body.phase, "application");
  equal(report.body.status_code, 200);
});

add_task(async function test_success_report() {
  let nel = new NetworkErrorLogging();
  await registerPolicy(nel, "example.com");

  let report = await reportFor(nel, makeURL("example.com", { status: 201 }));
  ok(report, "A 201 response generates a report");
  equal(report.group, "group");
  equal(report.body.type, "ok", "201 is a successful request");
  equal(report.body.phase, "application");
  equal(report.body.status_code, 201);
  equal(report.body.method, "GET");
  equal(report.body.server_ip, "", "The server address is never reported");
  equal(typeof report.body.elapsed_time, "number");
  Assert.greaterOrEqual(report.body.elapsed_time, 0);
  equal(report.body.referrer, "");
});

add_task(async function test_max_age_zero_removes_policy() {
  let nel = new NetworkErrorLogging();
  await registerPolicy(nel, "example.com");
  ok(await reportFor(nel, makeURL("example.com")), "Policy is registered");

  await registerPolicy(nel, "example.com", { max_age: 0 });
  ok(
    !(await reportFor(nel, makeURL("example.com"))),
    "max_age: 0 removes the policy"
  );
});

add_task(async function test_failure_sampling_rate() {
  let nel = new NetworkErrorLogging();
  await registerPolicy(nel, "example.com", {
    success_fraction: 0.0,
    failure_fraction: 1.0,
  });
  ok(
    !(await reportFor(nel, makeURL("example.com"))),
    "Successful requests use the successful sampling rate"
  );
  let report = await reportFor(nel, makeURL("example.com", { status: 404 }));
  ok(report, "Failed requests use the failure sampling rate");
  equal(report.body.type, "http.error");
  equal(report.body.status_code, 404);
  equal(report.body.sampling_fraction, 1.0);

  await registerPolicy(nel, "example.com", {
    success_fraction: 1.0,
    failure_fraction: 0.0,
  });
  ok(
    !(await reportFor(nel, makeURL("example.com", { status: 500 }))),
    "A failure_fraction of 0 disables failure reports"
  );
});

add_task(async function test_invalid_policies() {
  let nel = new NetworkErrorLogging();
  for (let header of [
    "not json",
    "[]",
    JSON.stringify({ report_to: "group" }),
    JSON.stringify({ report_to: "group", max_age: "1000" }),
    JSON.stringify({ max_age: 1000 }),
    policyHeader({ success_fraction: 2 }),
    policyHeader({ failure_fraction: 2 }),
    policyHeader({ failure_fraction: "1" }),
  ]) {
    let chan = await load(makeURL("example.com", { nel: header }));
    nel.registerPolicy(chan);
    ok(
      !(await reportFor(nel, makeURL("example.com"))),
      `Invalid policy ${header} is ignored`
    );
  }
});

add_task(async function test_subdomains_flag() {
  let nel = new NetworkErrorLogging();
  await registerPolicy(nel, "example.com");
  ok(
    !(await reportFor(nel, makeURL("sub.example.com"))),
    "A policy without include_subdomains does not apply to subdomains"
  );

  await registerPolicy(nel, "example.com", { include_subdomains: true });
  ok(
    !(await reportFor(nel, makeURL("sub.example.com"))),
    "include_subdomains policies only report DNS failures for subdomains"
  );
});

add_task(async function test_network_partition_key() {
  let nel = new NetworkErrorLogging();
  let siteA = { topLevel: "https://a.test/" };
  let siteB = { topLevel: "https://b.test/" };

  await registerPolicy(nel, "example.com", {}, siteA);
  ok(await reportFor(nel, makeURL("example.com"), siteA), "Same partition");
  ok(
    !(await reportFor(nel, makeURL("example.com"), siteB)),
    "The policy is not used from another network partition"
  );
  ok(
    !(await reportFor(nel, makeURL("example.com"), { userContextId: 1 })),
    "The policy is not used from another container"
  );

  await registerPolicy(nel, "example.com", {}, siteB);
  await registerPolicy(nel, "example.com", { max_age: 0 }, siteB);
  ok(
    await reportFor(nel, makeURL("example.com"), siteA),
    "Clearing a policy in another partition keeps this one"
  );
  ok(
    !(await reportFor(nel, makeURL("example.com"), siteB)),
    "Clearing a policy removes it from its partition"
  );
});

add_task(async function test_clear_data() {
  let nel = new NetworkErrorLogging();

  await registerPolicy(nel, "example.com");
  await registerPolicy(nel, "sub.example.com");
  Services.obs.notifyObservers(null, "reporting:purge-host", "example.com");
  ok(!(await reportFor(nel, makeURL("example.com"))), "purge-host");
  ok(
    !(await reportFor(nel, makeURL("sub.example.com"))),
    "purge-host clears subdomains"
  );

  await registerPolicy(
    nel,
    "sub.example.com",
    {},
    {
      topLevel: "https://other.test/",
    }
  );
  Services.obs.notifyObservers(null, "reporting:purge-host", "other.test");
  ok(
    !(await reportFor(nel, makeURL("sub.example.com"), {
      topLevel: "https://other.test/",
    })),
    "purge-host clears policies partitioned under the host"
  );

  await registerPolicy(nel, "example.com");
  await registerPolicy(nel, "example.com", {}, { userContextId: 2 });
  Services.obs.notifyObservers(
    null,
    "clear-origin-attributes-data",
    JSON.stringify({ userContextId: 2 })
  );
  ok(
    !(await reportFor(nel, makeURL("example.com"), { userContextId: 2 })),
    "clear-origin-attributes-data clears matching policies"
  );
  ok(
    await reportFor(nel, makeURL("example.com")),
    "clear-origin-attributes-data keeps other policies"
  );

  Services.obs.notifyObservers(null, "reporting:purge-all");
  ok(!(await reportFor(nel, makeURL("example.com"))), "purge-all");
});

add_task(async function test_private_browsing() {
  let nel = new NetworkErrorLogging();
  let chan = await load(makeURL("example.com", { nel: policyHeader() }), {
    isPrivate: true,
  });
  nel.registerPolicy(chan);
  ok(
    !(await reportFor(nel, makeURL("example.com"), { isPrivate: true })),
    "Policies are not stored in private browsing"
  );
});

add_task(async function test_connection_refused() {
  let nel = new NetworkErrorLogging();
  let server = new HttpServer();
  server.registerPathHandler("/", handler);
  server.start(-1);
  let serverPort = server.identity.primaryPort;
  server.identity.add("http", "example.com", serverPort);
  let url = `http://example.com:${serverPort}/`;

  let chan = await load(`${url}?nel=${encodeURIComponent(policyHeader())}`);
  nel.registerPolicy(chan);
  await server.stop();

  let report = await reportFor(nel, url, { expectFailure: true });
  ok(report, "A connection failure generates a report");
  equal(report.body.type, "tcp.failed", "TCP errors are not detailed");
  equal(report.body.phase, "connection");
  ok(!("status_code" in report.body), "No status code in connection phase");
  ok(!("method" in report.body), "No method in connection phase");
  equal(report.url, url, "The path and query are removed");
});

add_task(async function test_client_side_failures_are_not_reported() {
  let nel = new NetworkErrorLogging();
  await registerPolicy(nel, "example.com");

  for (let status of [
    Cr.NS_BINDING_ABORTED,
    Cr.NS_ERROR_ABORT,
    Cr.NS_ERROR_CONTENT_BLOCKED,
    Cr.NS_ERROR_BLOCKED_BY_POLICY,
  ]) {
    ok(
      !(await reportFor(nel, makeURL("example.com"), { cancelWith: status })),
      `No report for a request that failed with ${ChromeUtils.getXPCOMErrorName(
        status
      )}`
    );
  }
});

add_task(function test_failure_types() {
  let nss = Cc["@mozilla.org/nss_errors_service;1"].getService(
    Ci.nsINSSErrorsService
  );
  const SEC_ERROR_UNKNOWN_ISSUER = -0x2000 + 13;
  const SSL_ERROR_NO_CYPHER_OVERLAP = -0x3000 + 2;
  const MOZILLA_PKIX_ERROR_KEY_PINNING_FAILURE = -0x4000 + 0;
  const MOZILLA_PKIX_ERROR_MITM_DETECTED = -0x4000 + 15;

  let expected = [
    [Cr.NS_ERROR_UNKNOWN_HOST, "dns.name_not_resolved"],
    [Cr.NS_ERROR_NET_TIMEOUT, "tcp.failed"],
    [Cr.NS_ERROR_CONNECTION_REFUSED, "tcp.failed"],
    [Cr.NS_ERROR_NET_RESET, "tcp.failed"],
    [Cr.NS_ERROR_NET_INTERRUPT, "tcp.failed"],
    [Cr.NS_ERROR_NET_PARTIAL_TRANSFER, "http.failed"],
    [Cr.NS_ERROR_REDIRECT_LOOP, "http.response.redirect_loop"],
    [nss.getXPCOMFromNSSError(SEC_ERROR_UNKNOWN_ISSUER), "tls.failed"],
    [nss.getXPCOMFromNSSError(SSL_ERROR_NO_CYPHER_OVERLAP), "tls.failed"],
    [
      nss.getXPCOMFromNSSError(MOZILLA_PKIX_ERROR_KEY_PINNING_FAILURE),
      "tls.failed",
    ],
    [nss.getXPCOMFromNSSError(MOZILLA_PKIX_ERROR_MITM_DETECTED), "tls.failed"],
    // Failures caused or decided by the client are not reported.
    [Cr.NS_BINDING_ABORTED, null],
    [Cr.NS_ERROR_ABORT, null],
    [Cr.NS_ERROR_OFFLINE, null],
    [Cr.NS_ERROR_TRACKING_URI, null],
    [Cr.NS_ERROR_PHISHING_URI, null],
    [Cr.NS_ERROR_CONTENT_BLOCKED, null],
    [Cr.NS_ERROR_BLOCKED_BY_POLICY, null],
    [Cr.NS_ERROR_LOCAL_NETWORK_ACCESS_DENIED, null],
    [Cr.NS_ERROR_PROXY_CONNECTION_REFUSED, null],
    [Cr.NS_ERROR_UNKNOWN_PROXY_HOST, null],
    [Cr.NS_ERROR_FAILURE, null],
  ];
  for (let [status, type] of expected) {
    equal(
      failureType({ status }),
      type,
      `Type of ${ChromeUtils.getXPCOMErrorName(status)}`
    );
  }
  equal(
    failureType({ status: Cr.NS_OK, responseStatus: 500 }),
    "http.error",
    "HTTP errors are reported"
  );
});

add_task(async function test_address_changed() {
  let nel = new NetworkErrorLogging();
  await registerPolicy(nel, "example.com");
  // Pretend the policy was received from another server.
  for (let policy of nel.policyCache.values()) {
    policy.ip_address = "192.0.2.1";
  }

  let report = await reportFor(nel, makeURL("example.com"));
  ok(report, "A report is generated");
  equal(report.body.phase, "dns", "The report is downgraded to the dns phase");
  equal(report.body.type, "dns.address_changed");
  equal(report.body.server_ip, "", "The new address is not reported");
  ok(!("status_code" in report.body), "No status code");
  ok(!("method" in report.body), "No method");
  equal(report.url, makeURL("example.com").split("?")[0], "No path or query");
});

add_task(async function test_proxied_requests() {
  let nel = new NetworkErrorLogging();
  await registerPolicy(nel, "example.com", { failure_fraction: 1.0 });
  ok(
    await reportFor(nel, makeURL("example.com", { status: 404 })),
    "A failure is reported without a proxy"
  );

  Services.prefs.setIntPref("network.proxy.type", 1);
  Services.prefs.setCharPref("network.proxy.http", "localhost");
  Services.prefs.setIntPref("network.proxy.http_port", port);
  registerCleanupFunction(() => {
    Services.prefs.clearUserPref("network.proxy.type");
    Services.prefs.clearUserPref("network.proxy.http");
    Services.prefs.clearUserPref("network.proxy.http_port");
  });

  let report = await reportFor(nel, makeURL("example.com"));
  ok(report, "Successful proxied requests are reported");
  equal(report.body.server_ip, "", "The proxy's address is not reported");
  ok(
    !(await reportFor(nel, makeURL("example.com", { status: 404 }))),
    "Failures of proxied requests are not reported"
  );

  let closedServer = new HttpServer();
  closedServer.start(-1);
  let closedPort = closedServer.identity.primaryPort;
  await closedServer.stop();
  Services.prefs.setIntPref("network.proxy.http_port", closedPort);
  ok(
    !(await reportFor(nel, makeURL("example.com"), { expectFailure: true })),
    "Proxy failures are not reported"
  );

  Services.prefs.clearUserPref("network.proxy.type");
});
