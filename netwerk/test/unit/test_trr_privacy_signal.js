/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Tests the EDNS(0) PRIVACY option from
// draft-fernandez-dnsop-client-side-adox-signal on TRR queries.

trr_test_setup();
registerCleanupFunction(async () => {
  trr_clear_prefs();
  Services.prefs.clearUserPref("network.trr.secure_transport_signal");
});

let trrServer = null;
add_task(async function setup() {
  trrServer = new TRRServer();
  registerCleanupFunction(async () => {
    await trrServer.stop();
  });
  await trrServer.start();

  Services.prefs.setCharPref(
    "network.trr.uri",
    `https://foo.example.com:${trrServer.port()}/dns-query`
  );
  Services.prefs.setIntPref("network.trr.mode", Ci.nsIDNSService.MODE_TRRONLY);
});

async function resolveWithSignal(domain, signal, responseOptions = []) {
  Services.prefs.setIntPref("network.trr.secure_transport_signal", signal);
  await trrServer.registerDoHAnswers(domain, "A", {
    answers: [
      {
        name: domain,
        ttl: 55,
        type: "A",
        flush: false,
        data: "1.2.3.4",
      },
    ],
    additionals: [
      {
        name: ".",
        type: "OPT",
        udpPayloadSize: 4096,
        options: responseOptions,
      },
    ],
  });
  await new TRRDNSListener(domain, { expectedAnswer: "1.2.3.4" });
  return trrServer.lastPrivacyOption(domain, "A");
}

add_task(async function test_no_signal() {
  equal(await resolveWithSignal("none.example.com", 0), null);
});

add_task(async function test_request_values() {
  const expected = [
    [1, 1], // OPPORTUNISTIC
    [2, 2], // OPPORTUNISTIC-NO-FALLBACK
    [3, 3], // STRICT
    [7, 3], // Out of range values are clamped to STRICT
  ];
  for (let [signal, request] of expected) {
    deepEqual(await resolveWithSignal(`req${signal}.example.com`, signal), {
      privacyRequest: request,
      privacyResponse: 0,
      authenticated: false,
    });
  }
});

add_task(async function test_response_option_is_accepted() {
  for (let [response, authenticated] of [
    [0, false], // CLEARTEXT
    [1, true], // ENCRYPTED
    [2, true], // CACHED
  ]) {
    let privacy = await resolveWithSignal(`rsp${response}.example.com`, 1, [
      {
        code: "PRIVACY",
        privacyRequest: 1,
        privacyResponse: response,
        authenticated,
      },
    ]);
    equal(privacy.privacyRequest, 1);
  }
});
