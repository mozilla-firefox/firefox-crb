// Any copyright is dedicated to the Public Domain.
// http://creativecommons.org/publicdomain/zero/1.0/
"use strict";

// Tests that PSM decodes a server certificate compressed with brotli
// (RFC 8879).  The client offers only brotli, and the test server compresses
// its certificate with it when the MOZ_TLS_SERVER_CERT_COMPRESSION environment
// variable is "brotli".

function run_test() {
  do_get_profile();
  Services.fog.initializeFOG();

  Services.prefs.setBoolPref(
    "security.tls.enable_certificate_compression_zlib",
    false
  );
  Services.prefs.setBoolPref(
    "security.tls.enable_certificate_compression_zstd",
    false
  );
  Services.prefs.setBoolPref(
    "security.tls.enable_certificate_compression_brotli",
    true
  );
  registerCleanupFunction(() => {
    Services.prefs.clearUserPref(
      "security.tls.enable_certificate_compression_zlib"
    );
    Services.prefs.clearUserPref(
      "security.tls.enable_certificate_compression_zstd"
    );
    Services.prefs.clearUserPref(
      "security.tls.enable_certificate_compression_brotli"
    );
  });

  // Validation is not the subject, only the handshake.
  let certOverrideService = Cc[
    "@mozilla.org/security/certoverride;1"
  ].getService(Ci.nsICertOverrideService);
  certOverrideService.setDisableAllSecurityChecksAndLetAttackersInterceptMyData(
    true
  );
  registerCleanupFunction(() => {
    certOverrideService.setDisableAllSecurityChecksAndLetAttackersInterceptMyData(
      false
    );
  });

  Services.env.set("MOZ_TLS_SERVER_CERT_COMPRESSION", "brotli");
  add_tls_server_setup("BadCertAndPinningServer", "bad_certs");

  // Certificate compression exists only in TLS 1.3, and without the client's
  // offer the server sends the certificate uncompressed, so a successful
  // handshake alone would pass either way.  The truncated variant of this test
  // fails only if the brotli decoder ran, which shows the server compresses.
  add_connection_test(
    "expired.example.com",
    PRErrorCodeSuccess,
    null,
    securityInfo => {
      Assert.equal(
        securityInfo.protocolVersion,
        Ci.nsITransportSecurityInfo.TLS_VERSION_1_3,
        "The connection should use TLS 1.3"
      );
    }
  );

  run_next_test();
}
