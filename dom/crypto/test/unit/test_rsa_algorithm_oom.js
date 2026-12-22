/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Bug 2024443: an exception while creating publicExponent was overwritten by a
// second one.
add_task(async function test_rsa_algorithm_oom() {
  const { publicKey } = await crypto.subtle.generateKey(
    {
      name: "RSA-PSS",
      modulusLength: 1024,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    false,
    ["sign", "verify"]
  );

  const { oomAtAllocation, resetOOMFailure } = Cu.getJSTestingFunctions();
  let failures = 0;
  for (let i = 1, failed = true; failed; i++) {
    // The algorithm getter is [Cached], so use a new key every time.
    const key = structuredClone(publicKey);
    oomAtAllocation(i);
    try {
      key.algorithm;
    } catch {}
    failed = resetOOMFailure();
    failures += failed;
  }

  Assert.greater(failures, 0, "Simulated at least one OOM");
  Assert.equal(publicKey.algorithm.name, "RSA-PSS");
});
