// Any copyright is dedicated to the Public Domain.
// http://creativecommons.org/publicdomain/zero/1.0/
"use strict";

// Tests that a server certificate sent as a truncated brotli stream fails the
// handshake and is counted as a brotli decoding failure.  Together with
// test_cert_compression_brotli.js this shows that the server compresses its
// certificate and that the client decodes it.

// NSS reports a compressed certificate that fails to decode as malformed.
const SSL_ERROR_RX_MALFORMED_CERTIFICATE = SSL_ERROR_BASE + 30;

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

  Services.env.set("MOZ_TLS_SERVER_CERT_COMPRESSION", "brotli-truncated");
  add_tls_server_setup("BadCertAndPinningServer", "bad_certs");

  add_connection_test(
    "expired.example.com",
    SSL_ERROR_RX_MALFORMED_CERTIFICATE
  );

  add_task(async function brotli_failure_recorded() {
    Assert.equal(
      await Glean.certCompression.failures.brotli.testGetValue(),
      1,
      "One brotli certificate decoding failure should be recorded"
    );
  });

  run_next_test();
}
