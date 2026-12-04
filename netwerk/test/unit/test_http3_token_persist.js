/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Tests that SSLTokensCache persists the tokens of HTTP/3 connections.

"use strict";

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs"
);

registerCleanupFunction(http3_clear_prefs);

add_setup({ skip_if: () => AppConstants.MOZ_SYSTEM_NSS }, async () => {
  // As in test_ssl_token_cache_persist.js: the head files already called
  // do_get_profile(), so fire profile-after-change to set up persistence.
  do_get_profile();
  activatePersistence();
  await new Promise(resolve => do_timeout(0, resolve));
  await http3_setup_tests("h3");
});

add_task(async function test_h3_token_persisted() {
  let { cache, testCache } = getCacheServices();
  Services.obs.notifyObservers(null, "net:cancel-all-connections");
  await sleep(1);
  await cache.asyncClearSSLExternalAndInternalSessionCache();

  let chan = makeChan("https://foo.example.com/30");
  chan.loadFlags = Ci.nsIRequest.LOAD_BYPASS_CACHE;
  let [req] = await channelOpenPromise(chan, CL_ALLOW_UNKNOWN_CL);
  Assert.equal(req.protocolVersion, "h3");
  await TestUtils.waitForCondition(
    () => testCache.countSSLTokens() == 1,
    "the h3 connection cached its token"
  );

  Services.obs.notifyObservers(null, "idle-daily");
  await waitForCacheKeys(["foo.example.com:443"]);
});
