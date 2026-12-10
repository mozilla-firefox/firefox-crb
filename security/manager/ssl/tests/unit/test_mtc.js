/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
"use strict";

// Tests verification of Merkle Tree Certificates
// (draft-ietf-plants-merkle-tree-certs), and in particular enforcement of the
// cosigner policy. The policy under test requires a valid cosignature from the
// issuing CA, as well as valid cosignatures from cosigners belonging to at
// least two distinct operators.
//
// This test assumes the following about the verifier:
//  - MTC verification is enabled by the pref security.pki.mtc.enabled.
//  - Its lists of operators, issuers, and cosigners can be replaced by calling
//    nsIX509CertDB.setMTCConfigurationForTesting with a JSON string (see
//    setMTCConfiguration). Issuers and cosigners are given as unsigned
//    certificates whose subject is the trust anchor ID of the CA or cosigner
//    and whose subject public key is the cosigner key.
//  - An unsatisfied cosigner policy or a failed inclusion proof evaluation
//    results in SEC_ERROR_BAD_SIGNATURE, an MTCProof that can't be decoded
//    results in SEC_ERROR_BAD_DER, and a serial number in a revoked range
//    results in SEC_ERROR_REVOKED_CERTIFICATE.

do_get_profile(); // must be called before getting nsIX509CertDB
const certdb = Cc["@mozilla.org/security/x509certdb;1"].getService(
  Ci.nsIX509CertDB
);

const DEFAULT_CONFIGURATION = {
  issuers: ["ca", "ca2"],
  cosigners: {
    cosigner1: "Operator A",
    cosigner2: "Operator B",
    cosigner3: "Operator A",
    cosigner4: "Operator B",
  },
};

function base64FromFile(name) {
  return pemToBase64(readFile(do_get_file(`test_mtc/${name}.pem`, false)));
}

// issuers is a list of names of CA certificates in test_mtc/. cosigners maps
// names of cosigner certificates in test_mtc/ to the names of their operators.
function setMTCConfiguration({ issuers, cosigners }) {
  certdb.setMTCConfigurationForTesting(
    JSON.stringify({
      operators: [...new Set(Object.values(cosigners))],
      issuers: issuers.map(base64FromFile),
      cosigners: Object.entries(cosigners).map(([name, operator]) => ({
        operator,
        certificate: base64FromFile(name),
      })),
    })
  );
}

function checkEndEntity(name, expectedError) {
  return checkCertErrorGeneric(
    certdb,
    constructCertFromFile(`test_mtc/${name}.pem`),
    expectedError,
    Ci.nsIX509CertDB.verifyUsageTLSServer
  );
}

add_setup(function () {
  Services.prefs.setBoolPref("security.pki.mtc.enabled", true);
});

add_task(async function test_cosigner_policy() {
  setMTCConfiguration(DEFAULT_CONFIGURATION);

  await checkEndEntity("ee-ca-cosigner1-cosigner2", PRErrorCodeSuccess);
  await checkEndEntity(
    "ee-ca-cosigner1-cosigner2-cosigner3",
    PRErrorCodeSuccess
  );
  await checkEndEntity("ee-ca-all-cosigners", PRErrorCodeSuccess);
  // Cosignatures from unknown cosigners are ignored.
  await checkEndEntity("ee-grease-cosigner", PRErrorCodeSuccess);

  await checkEndEntity("ee-ca", SEC_ERROR_BAD_SIGNATURE);
  await checkEndEntity("ee-ca-cosigner1", SEC_ERROR_BAD_SIGNATURE);
  await checkEndEntity("ee-cosigner1-cosigner2", SEC_ERROR_BAD_SIGNATURE);
  await checkEndEntity("ee-no-cosignatures", SEC_ERROR_BAD_SIGNATURE);
  // A cosignature from a different CA doesn't stand in for one from the
  // issuing CA.
  await checkEndEntity("ee-ca2-cosignature", SEC_ERROR_BAD_SIGNATURE);
});

add_task(async function test_invalid_cosignatures() {
  setMTCConfiguration(DEFAULT_CONFIGURATION);

  // Each of these differs from ee-ca-cosigner1-cosigner2 only in that one
  // cosignature is invalid, which leaves the policy unsatisfied.
  await checkEndEntity("ee-ca-bad-signature", SEC_ERROR_BAD_SIGNATURE);
  await checkEndEntity("ee-ca-wrong-log", SEC_ERROR_BAD_SIGNATURE);
  await checkEndEntity("ee-cosigner-bad-signature", SEC_ERROR_BAD_SIGNATURE);
  await checkEndEntity("ee-cosigner-wrong-key", SEC_ERROR_BAD_SIGNATURE);
  await checkEndEntity("ee-cosigner-mldsa65", SEC_ERROR_BAD_SIGNATURE);
  await checkEndEntity("ee-cosigner-timestamp", SEC_ERROR_BAD_SIGNATURE);
  await checkEndEntity("ee-cosigner-wrong-log", SEC_ERROR_BAD_SIGNATURE);
});

add_task(async function test_malformed_proofs() {
  setMTCConfiguration(DEFAULT_CONFIGURATION);

  await checkEndEntity("ee-duplicate-cosigner", SEC_ERROR_BAD_DER);
  await checkEndEntity("ee-unsorted-cosigners", SEC_ERROR_BAD_DER);
  await checkEndEntity("ee-trailing-data", SEC_ERROR_BAD_DER);
  await checkEndEntity("ee-tampered-inclusion-proof", SEC_ERROR_BAD_SIGNATURE);
  await checkEndEntity("ee-invalid-subtree", SEC_ERROR_BAD_SIGNATURE);
  // Log number 0 gives a serial number below the CA's minSerial.
  await checkEndEntity("ee-log-number-0", SEC_ERROR_REVOKED_CERTIFICATE);
});

add_task(async function test_operator_distinctness() {
  setMTCConfiguration({
    issuers: ["ca"],
    cosigners: {
      cosigner1: "Operator A",
      cosigner2: "Operator A",
      cosigner3: "Operator B",
    },
  });

  await checkEndEntity("ee-ca-cosigner1-cosigner2", SEC_ERROR_BAD_SIGNATURE);
  await checkEndEntity(
    "ee-ca-cosigner1-cosigner2-cosigner3",
    PRErrorCodeSuccess
  );
});

add_task(async function test_unconfigured_cosigner() {
  setMTCConfiguration({
    issuers: ["ca"],
    cosigners: {
      cosigner1: "Operator A",
      cosigner3: "Operator B",
    },
  });

  await checkEndEntity("ee-ca-cosigner1-cosigner2", SEC_ERROR_BAD_SIGNATURE);
  await checkEndEntity(
    "ee-ca-cosigner1-cosigner2-cosigner3",
    PRErrorCodeSuccess
  );
});

add_task(async function test_issuers() {
  setMTCConfiguration({ ...DEFAULT_CONFIGURATION, issuers: ["ca"] });
  await checkEndEntity("ee-issuer-ca2", SEC_ERROR_UNKNOWN_ISSUER);
  await checkEndEntity("ee-ca-cosigner1-cosigner2", PRErrorCodeSuccess);

  setMTCConfiguration({ ...DEFAULT_CONFIGURATION, issuers: ["ca2"] });
  await checkEndEntity("ee-issuer-ca2", PRErrorCodeSuccess);
  await checkEndEntity("ee-ca-cosigner1-cosigner2", SEC_ERROR_UNKNOWN_ISSUER);
});

add_task(async function test_mtc_disabled() {
  setMTCConfiguration(DEFAULT_CONFIGURATION);
  Services.prefs.setBoolPref("security.pki.mtc.enabled", false);

  await checkEndEntity("ee-ca-cosigner1-cosigner2", SEC_ERROR_UNKNOWN_ISSUER);
  await checkEndEntity("ee-issuer-ca2", SEC_ERROR_UNKNOWN_ISSUER);
});
