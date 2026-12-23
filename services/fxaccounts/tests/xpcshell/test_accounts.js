/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { FxAccounts, ERROR_INVALID_ACCOUNT_STATE } = ChromeUtils.importESModule(
  "resource://gre/modules/FxAccounts.sys.mjs"
);
const { FxAccountsClient } = ChromeUtils.importESModule(
  "resource://gre/modules/FxAccountsClient.sys.mjs"
);
const { FxAccountsOAuth } = ChromeUtils.importESModule(
  "resource://gre/modules/FxAccountsOAuth.sys.mjs"
);
const {
  CLIENT_IS_THUNDERBIRD,
  ERRNO_INVALID_AUTH_TOKEN,
  ERROR_NO_ACCOUNT,
  OAUTH_CLIENT_ID,
  ONLOGOUT_NOTIFICATION,
  DEPRECATED_SCOPE_ECOSYSTEM_TELEMETRY,
  SCOPE_PROFILE,
  SCOPE_PROFILE_WRITE,
  SCOPE_PROFILE_UID,
  allServiceScopes,
  scopesForService,
} = ChromeUtils.importESModule(
  "resource://gre/modules/FxAccountsCommon.sys.mjs"
);

// We grab some additional stuff via the system global.
var { AccountState } = ChromeUtils.importESModule(
  "resource://gre/modules/FxAccounts.sys.mjs"
);

const MOCK_TOKEN_RESPONSE = {
  access_token:
    "43793fdfffec22eb39fc3c44ed09193a6fde4c24e5d6a73f73178597b268af69",
  token_type: "bearer",
  scope: SCOPE_APP_SYNC,
  expires_in: 21600,
  auth_at: 1589579900,
};

initTestLogging("Trace");

var log = Log.repository.getLogger("Services.FxAccounts.test");
log.level = Log.Level.Debug;

// See verbose logging from FxAccounts.sys.mjs and jwcrypto.sys.mjs.
Services.prefs.setStringPref("identity.fxaccounts.loglevel", "Trace");
Log.repository.getLogger("FirefoxAccounts").level = Log.Level.Trace;
Services.prefs.setStringPref("services.crypto.jwcrypto.log.level", "Debug");

// This suite exercises the refresh-token behavior, which is gated behind a pref.
Services.prefs.setBoolPref("identity.fxaccounts.use_refresh_token", true);

// The about:protections services are detected from prefs which ship enabled or
// disabled rather than from anything the user did, so the migration tests below
// pin both off to get a deterministic baseline, and the tests which care turn
// them on individually.
Services.prefs.setBoolPref("browser.vpn_promo.enabled", false);
Services.prefs.setBoolPref(
  "browser.contentblocking.report.monitor.enabled",
  false
);

/*
 * The FxAccountsClient communicates with the remote Firefox
 * Accounts auth server.  Mock the server calls, with a little
 * lag time to simulate some latency.
 *
 * We add the _verified attribute to mock the change in verification
 * state on the FXA server.
 */

function MockStorageManager() {}

MockStorageManager.prototype = {
  promiseInitialized: Promise.resolve(),

  initialize(accountData) {
    this.accountData = accountData;
  },

  finalize() {
    return Promise.resolve();
  },

  getAccountData(fields = null) {
    let result;
    if (!this.accountData) {
      result = null;
    } else if (fields == null) {
      // can't use cloneInto as the keys get upset...
      result = {};
      for (let field of Object.keys(this.accountData)) {
        result[field] = this.accountData[field];
      }
    } else {
      if (!Array.isArray(fields)) {
        fields = [fields];
      }
      result = {};
      for (let field of fields) {
        result[field] = this.accountData[field];
      }
    }
    return Promise.resolve(result);
  },

  updateAccountData(updatedFields) {
    if (!this.accountData) {
      return Promise.resolve();
    }
    for (let [name, value] of Object.entries(updatedFields)) {
      if (value == null) {
        delete this.accountData[name];
      } else {
        this.accountData[name] = value;
      }
    }
    return Promise.resolve();
  },

  deleteAccountData() {
    this.accountData = null;
    return Promise.resolve();
  },
};

function MockFxAccountsClient() {
  this._email = "nobody@example.com";
  this._verified = false;
  this._deletedOnServer = false; // for our accountStatus mock

  // mock calls up to the auth server to determine whether the
  // user account has been verified
  this.recoveryEmailStatus = async function () {
    // simulate a call to /recovery_email/status
    return {
      email: this._email,
      verified: this._verified,
    };
  };

  this.accountStatus = async function (uid) {
    return !!uid && !this._deletedOnServer;
  };

  this.sessionStatus = async function () {
    // If the sessionStatus check says an account is OK, we typically will not
    // end up calling accountStatus - so this must return false if accountStatus
    // would.
    return !this._deletedOnServer;
  };

  this.checkRefreshTokenStatus = async function () {
    // Mirror sessionStatus: a "deleted" account has an inactive refresh token.
    return { active: !this._deletedOnServer };
  };

  this.accountKeys = function () {
    return new Promise(resolve => {
      do_timeout(50, () => {
        resolve({
          kA: expandBytes("11"),
          wrapKB: expandBytes("22"),
        });
      });
    });
  };

  this.getScopedKeyData = function (sessionToken, client_id, scopes) {
    Assert.ok(sessionToken);
    Assert.equal(client_id, OAUTH_CLIENT_ID);
    Assert.equal(scopes, SCOPE_APP_SYNC);
    return new Promise(resolve => {
      do_timeout(50, () => {
        resolve({
          [SCOPE_APP_SYNC]: {
            identifier: SCOPE_APP_SYNC,
            keyRotationSecret:
              "0000000000000000000000000000000000000000000000000000000000000000",
            keyRotationTimestamp: 1234567890123,
          },
        });
      });
    });
  };

  this.resendVerificationEmail = function (sessionToken) {
    // Return the session token to show that we received it in the first place
    return Promise.resolve(sessionToken);
  };

  this.signOut = () => Promise.resolve();

  this.oauthDestroy = () => Promise.resolve();

  FxAccountsClient.apply(this);
}
MockFxAccountsClient.prototype = {};
Object.setPrototypeOf(
  MockFxAccountsClient.prototype,
  FxAccountsClient.prototype
);
/*
 * We need to mock the FxAccounts module's interfaces to external
 * services, such as storage and the FxAccounts client.  We also
 * mock the now() method, so that we can simulate the passing of
 * time and verify that signatures expire correctly.
 */
function MockFxAccounts() {
  let result = new FxAccounts({
    VERIFICATION_POLL_TIMEOUT_INITIAL: 100, // 100ms

    _getCertificateSigned_calls: [],
    _d_signCertificate: Promise.withResolvers(),
    _now_is: new Date(),
    now() {
      return this._now_is;
    },
    newAccountState(newCredentials) {
      // we use a real accountState but mocked storage.
      let storage = new MockStorageManager();
      storage.initialize(newCredentials);
      return new AccountState(storage);
    },
    fxAccountsClient: new MockFxAccountsClient(),
    observerPreloads: [],
    device: {
      _registerOrUpdateDevice() {},
      _checkRemoteCommandsUpdateNeeded: async () => false,
    },
    profile: {
      getProfile() {
        return null;
      },
    },
  });
  // and for convenience so we don't have to touch as many lines in this test
  // when we refactored FxAccounts.sys.mjs :)
  result.setSignedInUser = function (creds) {
    return result._internal.setSignedInUser(creds);
  };
  return result;
}

/*
 * Some tests want a "real" fxa instance - however, we still mock the storage
 * to keep the tests fast on b2g.
 */
async function MakeFxAccounts({ internal = {}, credentials } = {}) {
  if (!internal.newAccountState) {
    // we use a real accountState but mocked storage.
    internal.newAccountState = function (newCredentials) {
      let storage = new MockStorageManager();
      storage.initialize(newCredentials);
      return new AccountState(storage);
    };
  }
  if (!internal._signOutServer) {
    internal._signOutServer = () => Promise.resolve();
  }
  if (internal.device) {
    if (!internal.device._registerOrUpdateDevice) {
      internal.device._registerOrUpdateDevice = () => Promise.resolve();
      internal.device._checkRemoteCommandsUpdateNeeded = async () => false;
    }
  } else {
    internal.device = {
      _registerOrUpdateDevice() {},
      _checkRemoteCommandsUpdateNeeded: async () => false,
    };
  }
  if (!internal.observerPreloads) {
    internal.observerPreloads = [];
  }
  let result = new FxAccounts(internal);

  if (credentials) {
    await result._internal.setSignedInUser(credentials);
  }
  return result;
}

add_task(async function test_get_signed_in_user_initially_unset() {
  _("Check getSignedInUser initially and after signout reports no user");
  let account = await MakeFxAccounts();
  let credentials = {
    email: "foo@example.com",
    uid: "1234567890abcdef1234567890abcdef",
    sessionToken: "dead",
    verified: true,
    ...MOCK_ACCOUNT_KEYS,
  };
  let result = await account.getSignedInUser();
  Assert.equal(result, null);

  await account._internal.setSignedInUser(credentials);

  // getSignedInUser only returns a subset.
  result = await account.getSignedInUser();
  Assert.deepEqual(result.email, credentials.email);
  Assert.deepEqual(result.scopedKeys, undefined);

  // for the sake of testing, use the low-level function to check it's all there
  result = await account._internal.currentAccountState.getUserAccountData();
  Assert.deepEqual(result.email, credentials.email);
  Assert.deepEqual(result.scopedKeys, credentials.scopedKeys);

  // sign out
  let localOnly = true;
  await account.signOut(localOnly);

  // user should be undefined after sign out
  result = await account.getSignedInUser();
  Assert.equal(result, null);
});

add_task(async function test_set_signed_in_user_signs_out_previous_account() {
  _("Check setSignedInUser signs out the previous account.");
  let signOutServerCalled = false;
  let credentials = {
    email: "foo@example.com",
    uid: "1234567890abcdef1234567890abcdef",
    sessionToken: "dead",
    verified: true,
    ...MOCK_ACCOUNT_KEYS,
  };
  let account = await MakeFxAccounts({ credentials });

  account._internal._signOutServer = () => {
    signOutServerCalled = true;
    return Promise.resolve(true);
  };

  await account._internal.setSignedInUser(credentials);
  Assert.ok(signOutServerCalled);
});

add_task(async function test_sign_out_destroys_pending_session() {
  let credentials = {
    email: "foo@example.com",
    uid: "1234567890abcdef1234567890abcdef",
    sessionToken: "dead",
    pendingSessionToken: "pending",
    verified: true,
    ...MOCK_ACCOUNT_KEYS,
  };
  const signOutServer = Promise.withResolvers();
  let account = await MakeFxAccounts({
    credentials,
    internal: {
      _signOutServer(...args) {
        signOutServer.resolve(args);
        return Promise.resolve();
      },
    },
  });
  await account.signOut();
  const signOutServerArgs = await signOutServer.promise;
  Assert.equal(signOutServerArgs[0], "dead");
  Assert.equal(signOutServerArgs[3], "pending");

  account = await MakeFxAccounts({ credentials });
  let destroyed = [];
  let internal = account._internal;
  // Use the real implementation, not MakeFxAccounts' mock.
  delete internal._signOutServer;
  Object.defineProperty(internal, "fxaPushService", {
    value: { unsubscribe: () => Promise.resolve() },
  });
  internal.fxAccountsClient.signOut = token => {
    destroyed.push(token);
    return Promise.resolve();
  };
  await internal._signOutServer("dead", null, null, "pending");
  Assert.deepEqual(destroyed, ["dead", "pending"]);
});

add_task(async function test_update_account_data() {
  _("Check updateUserAccountData does the right thing.");
  let credentials = {
    email: "foo@example.com",
    uid: "1234567890abcdef1234567890abcdef",
    sessionToken: "dead",
    verified: true,
    ...MOCK_ACCOUNT_KEYS,
  };
  let account = await MakeFxAccounts({ credentials });

  let newCreds = {
    email: credentials.email,
    uid: credentials.uid,
    sessionToken: "alive",
  };
  await account._internal.updateUserAccountData(newCreds);
  Assert.equal(
    (await account._internal.getUserAccountData()).sessionToken,
    "alive",
    "new field value was saved"
  );

  // but we should fail attempting to change the uid.
  newCreds = {
    email: credentials.email,
    uid: "11111111111111111111222222222222",
    sessionToken: "alive",
  };
  await Assert.rejects(
    account._internal.updateUserAccountData(newCreds),
    /The specified credentials aren't for the current user/
  );

  // should fail without the uid.
  newCreds = {
    sessionToken: "alive",
  };
  await Assert.rejects(
    account._internal.updateUserAccountData(newCreds),
    /The specified credentials have no uid/
  );

  // and should fail with a field name that's not known by storage.
  newCreds = {
    email: credentials.email,
    uid: "11111111111111111111222222222222",
    foo: "bar",
  };
  await Assert.rejects(
    account._internal.updateUserAccountData(newCreds),
    /The specified credentials aren't for the current user/
  );
});

// Sanity-check that our mocked client is working correctly
add_test(function test_client_mock() {
  let fxa = new MockFxAccounts();
  let client = fxa._internal.fxAccountsClient;
  Assert.equal(client._verified, false);
  Assert.equal(typeof client.signIn, "function");

  // The recoveryEmailStatus function eventually fulfills its promise
  client.recoveryEmailStatus().then(response => {
    Assert.equal(response.verified, false);
    run_next_test();
  });
});

add_test(function test_getKeyForScope() {
  let fxa = new MockFxAccounts();
  let user = getTestUser("eusebius");

  // Once email has been verified, we will be able to get keys
  user.verified = true;

  fxa.setSignedInUser(user).then(() => {
    fxa._internal.getUserAccountData().then(user2 => {
      // Before getKeyForScope, we have no keys
      Assert.equal(!!user2.scopedKeys, false);
      // And we still have a key-fetch token and unwrapBKey to use
      Assert.equal(!!user2.keyFetchToken, true);
      Assert.equal(!!user2.unwrapBKey, true);

      fxa.keys.getKeyForScope(SCOPE_APP_SYNC).then(() => {
        fxa._internal.getUserAccountData().then(user3 => {
          // Now we should have keys
          Assert.equal(!!user3.verified, true);
          Assert.notEqual(null, user3.scopedKeys);
          Assert.equal(user3.keyFetchToken, undefined);
          Assert.equal(user3.unwrapBKey, undefined);
          run_next_test();
        });
      });
    });
  });
});

add_task(async function test_oauth_verification() {
  let fxa = new MockFxAccounts();
  let user = getTestUser("eusebius");
  user.verified = false;

  await fxa.setSignedInUser(user);
  let fetched = await fxa.getSignedInUser();
  Assert.ok(!fetched.verified);

  fxa._withCurrentAccountState(state => {
    state.updateUserAccountData({ scopedKeys: { test: { foo: "bar" } } });
  });

  fetched = await fxa.getSignedInUser();
  Assert.ok(!fetched.verified);

  // Simulate the follow-up login message that marks the account verified.
  await fxa._internal.updateUserAccountData({
    uid: user.uid,
    verified: true,
  });

  fetched = await fxa.getSignedInUser();
  Assert.ok(fetched.verified);
});

// Tests for hasKeysForScope - checking if sync keys exist locally
add_task(async function test_hasKeysForScope_not_signed_in() {
  const fxa = await MakeFxAccounts();
  // Should return false when no user is signed in
  Assert.ok(!(await fxa.keys.hasKeysForScope(SCOPE_APP_SYNC)));
});

add_task(async function test_hasKeysForScope_not_verified() {
  const credentials = {
    email: "foo@example.com",
    uid: "1234567890abcdef1234567890abcdef",
    sessionToken: "dead",
    verified: false, // Not verified
    ...MOCK_ACCOUNT_KEYS,
  };
  const fxa = await MakeFxAccounts({ credentials });
  // Should return true even keys exist locally
  // (Keys are provided during OAuth before the account is marked verified)
  Assert.ok(await fxa.keys.hasKeysForScope(SCOPE_APP_SYNC));
});

add_task(async function test_hasKeysForScope_no_keys() {
  const credentials = {
    email: "foo@example.com",
    uid: "1234567890abcdef1234567890abcdef",
    sessionToken: "dead",
    verified: true,
    // NO scopedKeys - third party auth scenario
  };
  const fxa = await MakeFxAccounts({ credentials });
  // Should return false when user has no sync keys (third-party auth)
  Assert.ok(!(await fxa.keys.hasKeysForScope(SCOPE_APP_SYNC)));
});

add_task(async function test_hasKeysForScope_with_keys() {
  const credentials = {
    email: "foo@example.com",
    uid: "1234567890abcdef1234567890abcdef",
    sessionToken: "dead",
    verified: true,
    ...MOCK_ACCOUNT_KEYS, // Has sync keys
  };
  const fxa = await MakeFxAccounts({ credentials });
  // Should return true when user has sync keys
  Assert.ok(await fxa.keys.hasKeysForScope(SCOPE_APP_SYNC));
});

add_task(async function test_hasKeysForScope_wrong_scope() {
  const credentials = {
    email: "foo@example.com",
    uid: "1234567890abcdef1234567890abcdef",
    sessionToken: "dead",
    verified: true,
    ...MOCK_ACCOUNT_KEYS,
  };
  const fxa = await MakeFxAccounts({ credentials });
  // Should return false for a scope we don't have keys for
  Assert.ok(
    !(await fxa.keys.hasKeysForScope(
      "https://identity.mozilla.com/apps/unknown"
    ))
  );
});

add_task(
  async function test_getKeyForScope_scopedKeys_migration_removes_deprecated_high_level_keys() {
    let fxa = new MockFxAccounts();
    let user = getTestUser("eusebius");

    user.verified = true;

    // An account state with the deprecated kinto extension sync keys...
    user.kExtSync =
      "f5ccd9cfdefd9b1ac4d02c56964f59239d8dfa1ca326e63696982765c1352cdc" +
      "5d78a5a9c633a6d25edfea0a6c221a3480332a49fd866f311c2e3508ddd07395";
    user.kExtKbHash =
      "6192f1cc7dce95334455ba135fa1d8fca8f70e8f594ae318528de06f24ed0273";
    user.scopedKeys = {
      ...MOCK_ACCOUNT_KEYS.scopedKeys,
    };

    await fxa.setSignedInUser(user);
    // getKeyForScope will run the migration
    await fxa.keys.getKeyForScope(SCOPE_APP_SYNC);
    let newUser = await fxa._internal.getUserAccountData();
    // Then, the deprecated keys will be removed
    Assert.strictEqual(newUser.kExtSync, undefined);
    Assert.strictEqual(newUser.kExtKbHash, undefined);
  }
);

add_task(
  async function test_getKeyForScope_scopedKeys_migration_removes_deprecated_scoped_keys() {
    let fxa = new MockFxAccounts();
    let user = getTestUser("eusebius");
    const DEPRECATED_SCOPE_WEBEXT_SYNC = "sync:addon_storage";
    const EXTRA_SCOPE = "an unknown, but non-deprecated scope";
    user.verified = true;
    user.ecosystemUserId = "ecoUserId";
    user.ecosystemAnonId = "ecoAnonId";
    user.scopedKeys = {
      ...MOCK_ACCOUNT_KEYS.scopedKeys,
      [DEPRECATED_SCOPE_ECOSYSTEM_TELEMETRY]:
        MOCK_ACCOUNT_KEYS.scopedKeys[SCOPE_APP_SYNC],
      [DEPRECATED_SCOPE_WEBEXT_SYNC]:
        MOCK_ACCOUNT_KEYS.scopedKeys[SCOPE_APP_SYNC],
      [EXTRA_SCOPE]: MOCK_ACCOUNT_KEYS.scopedKeys[SCOPE_APP_SYNC],
    };

    await fxa.setSignedInUser(user);
    await fxa.keys.getKeyForScope(SCOPE_APP_SYNC);
    let newUser = await fxa._internal.getUserAccountData();
    // It should have removed the deprecated ecosystem_telemetry key,
    // and the old kinto extension sync key
    // but left the other keys intact.
    const expectedScopedKeys = {
      ...MOCK_ACCOUNT_KEYS.scopedKeys,
      [EXTRA_SCOPE]: MOCK_ACCOUNT_KEYS.scopedKeys[SCOPE_APP_SYNC],
    };
    Assert.deepEqual(newUser.scopedKeys, expectedScopedKeys);
    Assert.equal(newUser.ecosystemUserId, null);
    Assert.equal(newUser.ecosystemAnonId, null);
  }
);

// Test vectors from
// https://wiki.mozilla.org/Identity/AttachedServices/KeyServerProtocol#Test_Vectors
add_task(async function test_getKeyForScope_oldsync() {
  let fxa = new MockFxAccounts();
  let client = fxa._internal.fxAccountsClient;
  client.getScopedKeyData = () =>
    Promise.resolve({
      [SCOPE_APP_SYNC]: {
        identifier: SCOPE_APP_SYNC,
        keyRotationSecret:
          "0000000000000000000000000000000000000000000000000000000000000000",
        keyRotationTimestamp: 1510726317123,
      },
    });

  // We mock the server returning the wrapKB from our test vectors
  client.accountKeys = async () => {
    return {
      wrapKB: CommonUtils.hexToBytes(
        "404142434445464748494a4b4c4d4e4f505152535455565758595a5b5c5d5e5f"
      ),
    };
  };

  // We set the user to have the keyFetchToken and unwrapBKey from our test vectors
  let user = {
    ...getTestUser("eusebius"),
    uid: "aeaa1725c7a24ff983c6295725d5fc9b",
    keyFetchToken:
      "808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f",
    unwrapBKey:
      "6ea660be9c89ec355397f89afb282ea0bf21095760c8c5009bbcc894155bbe2a",
    sessionToken: "mock session token, used in metadata request",
    verified: true,
  };
  await fxa.setSignedInUser(user);

  // We derive, persist and return the sync key
  const key = await fxa.keys.getKeyForScope(SCOPE_APP_SYNC);

  // We verify the key returned matches what we would expect from the test vectors
  // kb = 2ee722fdd8ccaa721bdeb2d1b76560efef705b04349d9357c3e592cf4906e075 (from test vectors)
  //
  // kid can be verified by "${keyRotationTimestamp}-${sha256(kb)[0:16]}"
  //
  // k can be verified by HKDF(kb, undefined, "identity.mozilla.com/picl/v1/oldsync", 64)
  Assert.deepEqual(key, {
    scope: SCOPE_APP_SYNC,
    kid: "1510726317123-BAik7hEOdpGnPZnPBSdaTg",
    k: "fwM5VZu0Spf5XcFRZYX2zk6MrqZP7zvovCBcvuKwgYMif3hz98FHmIVa3qjKjrW0J244Zj-P5oWaOcQbvypmpw",
    kty: "oct",
  });
});

add_task(async function test_getScopedKeys_cached_key() {
  let fxa = new MockFxAccounts();
  let user = {
    ...getTestUser("eusebius"),
    uid: "aeaa1725c7a24ff983c6295725d5fc9b",
    verified: true,
    ...MOCK_ACCOUNT_KEYS,
  };

  await fxa.setSignedInUser(user);
  let key = await fxa.keys.getKeyForScope(SCOPE_APP_SYNC);
  Assert.deepEqual(key, {
    scope: SCOPE_APP_SYNC,
    ...MOCK_ACCOUNT_KEYS.scopedKeys[SCOPE_APP_SYNC],
  });
});

add_task(async function test_getScopedKeys_unavailable_scope() {
  let fxa = new MockFxAccounts();
  let user = {
    ...getTestUser("eusebius"),
    uid: "aeaa1725c7a24ff983c6295725d5fc9b",
    verified: true,
    ...MOCK_ACCOUNT_KEYS,
  };
  await fxa.setSignedInUser(user);
  await Assert.rejects(
    fxa.keys.getKeyForScope("otherkeybearingscope"),
    /Key not available for scope/
  );
});

add_task(async function test_getScopedKeys_misconfigured_fxa_server() {
  let fxa = new MockFxAccounts();
  let client = fxa._internal.fxAccountsClient;
  client.getScopedKeyData = () =>
    Promise.resolve({
      wrongscope: {
        identifier: "wrongscope",
        keyRotationSecret:
          "0000000000000000000000000000000000000000000000000000000000000000",
        keyRotationTimestamp: 1510726331712,
      },
    });
  let user = {
    ...getTestUser("eusebius"),
    uid: "aeaa1725c7a24ff983c6295725d5fc9b",
    verified: true,
    keyFetchToken:
      "808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f",
    unwrapBKey:
      "6ea660be9c89ec355397f89afb282ea0bf21095760c8c5009bbcc894155bbe2a",
    sessionToken: "mock session token, used in metadata request",
  };
  await fxa.setSignedInUser(user);
  await Assert.rejects(
    fxa.keys.getKeyForScope(SCOPE_APP_SYNC),
    /The FxA server did not grant Firefox the sync scope/
  );
});

add_task(async function test_setScopedKeys() {
  const fxa = new MockFxAccounts();
  const user = {
    ...getTestUser("foo"),
    verified: true,
  };
  await fxa.setSignedInUser(user);
  await fxa.keys.setScopedKeys(MOCK_ACCOUNT_KEYS.scopedKeys);
  const key = await fxa.keys.getKeyForScope(SCOPE_APP_SYNC);
  Assert.deepEqual(key, {
    scope: SCOPE_APP_SYNC,
    ...MOCK_ACCOUNT_KEYS.scopedKeys[SCOPE_APP_SYNC],
  });
});

add_task(async function test_setScopedKeys_merges() {
  const fxa = new MockFxAccounts();
  await fxa.setSignedInUser({ ...getTestUser("foo"), verified: true });
  await fxa.keys.setScopedKeys(MOCK_ACCOUNT_KEYS.scopedKeys);
  const otherKey = { kid: "1-other", k: "other", kty: "oct" };
  await fxa.keys.setScopedKeys({ "other-scope": otherKey });
  Assert.ok(
    await fxa.keys.hasKeysForScope(SCOPE_APP_SYNC),
    "a flow without the sync scope keeps the sync key"
  );
  Assert.ok(await fxa.keys.hasKeysForScope("other-scope"));
  const newSyncKey = {
    ...MOCK_ACCOUNT_KEYS.scopedKeys[SCOPE_APP_SYNC],
    k: "new",
  };
  await fxa.keys.setScopedKeys({ [SCOPE_APP_SYNC]: newSyncKey });
  const { scopedKeys } = await fxa._internal.getUserAccountData(["scopedKeys"]);
  Assert.deepEqual(scopedKeys[SCOPE_APP_SYNC], newSyncKey, "new keys win");
  Assert.deepEqual(scopedKeys["other-scope"], otherKey);
});

add_task(async function test_setScopedKeys_user_not_signed_in() {
  const fxa = new MockFxAccounts();
  await Assert.rejects(
    fxa.keys.setScopedKeys(MOCK_ACCOUNT_KEYS.scopedKeys),
    /Cannot persist keys, no user signed in/
  );
});

// _fetchAndUnwrapAndDeriveKeys with no keyFetchToken should trigger signOut
// XXX - actually, it probably shouldn't - bug 1572313.
add_test(function test_fetchAndUnwrapAndDeriveKeys_no_token() {
  let fxa = new MockFxAccounts();
  let user = getTestUser("lettuce.protheroe");
  delete user.keyFetchToken;

  makeObserver(ONLOGOUT_NOTIFICATION, function () {
    log.debug("test_fetchAndUnwrapKeys_no_token observed logout");
    fxa._internal.getUserAccountData().then(() => {
      fxa._internal.abortExistingFlow().then(run_next_test);
    });
  });

  fxa
    .setSignedInUser(user)
    .then(() => {
      return fxa.keys._fetchAndUnwrapAndDeriveKeys();
    })
    .catch(() => {
      log.info("setSignedInUser correctly rejected");
    });
});

add_task(async function test_resend_email_not_signed_in() {
  let fxa = new MockFxAccounts();

  try {
    await fxa.resendVerificationEmail();
  } catch (err) {
    Assert.equal(err.message, ERROR_NO_ACCOUNT);
    return;
  }
  do_throw("Should not be able to resend email when nobody is signed in");
});

add_task(async function test_accountStatus() {
  let fxa = new MockFxAccounts();
  let alice = getTestUser("alice");

  // If we have no user, we have no account server-side
  let result = await fxa.checkAccountStatus();
  Assert.ok(!result);
  // Set a user - the fxAccountsClient mock will say "ok".
  await fxa.setSignedInUser(alice);
  result = await fxa.checkAccountStatus();
  Assert.ok(result);
  // flag the item as deleted on the server.
  fxa._internal.fxAccountsClient._deletedOnServer = true;
  result = await fxa.checkAccountStatus();
  Assert.ok(!result);
  fxa._internal.fxAccountsClient._deletedOnServer = false;
  await fxa.signOut();
});

add_task(async function test_accountStatus_refreshToken() {
  let fxa = new MockFxAccounts();
  let alice = getTestUser("alice");
  alice.refreshToken = refreshTokenWithScopes("profile");
  await fxa.setSignedInUser(alice);

  let client = fxa._internal.fxAccountsClient;
  let introspectedToken;
  client.checkRefreshTokenStatus = async token => {
    introspectedToken = token;
    return { active: true };
  };

  // An active refresh token means the account is OK.
  Assert.ok(await fxa.checkAccountStatus());
  Assert.equal(introspectedToken, "refresh-token", "introspected the token");

  // An inactive refresh token (account still exists) means "needs reauth".
  client.checkRefreshTokenStatus = async () => ({ active: false });
  Assert.ok(!(await fxa.checkAccountStatus()));
  await fxa.signOut();
});

add_task(async function test_accountStatus_noTokens() {
  let fxa = new MockFxAccounts();
  let alice = getTestUser("alice");
  await fxa.setSignedInUser(alice);
  // Drop both tokens, leaving an account with neither a session nor a refresh
  // token. We must not report such an account as OK.
  await fxa._internal.currentAccountState.updateUserAccountData({
    sessionToken: null,
    refreshToken: null,
  });

  let client = fxa._internal.fxAccountsClient;
  let sessionChecked = false;
  let refreshChecked = false;
  client.sessionStatus = async () => {
    sessionChecked = true;
    return true;
  };
  client.checkRefreshTokenStatus = async () => {
    refreshChecked = true;
    return { active: true };
  };

  Assert.ok(!(await fxa.checkAccountStatus()), "no tokens means not OK");
  Assert.ok(!sessionChecked, "no session token, so it wasn't checked");
  Assert.ok(!refreshChecked, "no refresh token, so it wasn't checked");
  await fxa.signOut();
});

add_task(async function test_resend_email_invalid_token() {
  let fxa = new MockFxAccounts();
  let sophia = getTestUser("sophia");
  Assert.notEqual(sophia.sessionToken, null);

  let client = fxa._internal.fxAccountsClient;
  client.resendVerificationEmail = () => {
    return Promise.reject({
      code: 401,
      errno: ERRNO_INVALID_AUTH_TOKEN,
    });
  };
  // This test wants the account to exist but the local session invalid.
  client.accountStatus = uid => {
    Assert.ok(uid, "got a uid to check");
    return Promise.resolve(true);
  };
  client.sessionStatus = token => {
    Assert.ok(token, "got a token to check");
    return Promise.resolve(false);
  };

  await fxa.setSignedInUser(sophia);
  let user = await fxa._internal.getUserAccountData();
  Assert.equal(user.email, sophia.email);
  Assert.equal(user.verified, false);
  log.debug("Sophia wants verification email resent");

  try {
    await fxa.resendVerificationEmail();
    Assert.ok(
      false,
      "resendVerificationEmail should reject invalid session token"
    );
  } catch (err) {
    Assert.equal(err.code, 401);
    Assert.equal(err.errno, ERRNO_INVALID_AUTH_TOKEN);
  }

  user = await fxa._internal.getUserAccountData();
  Assert.equal(user.email, sophia.email);
  Assert.equal(user.sessionToken, null);
  await fxa._internal.abortExistingFlow();
});

add_test(function test_resend_email() {
  let fxa = new MockFxAccounts();
  let alice = getTestUser("alice");

  // Alice is the user signing in; her email is unverified.
  fxa.setSignedInUser(alice).then(() => {
    log.debug("Alice signing in");

    fxa._internal.getUserAccountData().then(user => {
      Assert.equal(user.email, alice.email);
      Assert.equal(user.verified, false);
      log.debug("Alice wants verification email resent");

      fxa.resendVerificationEmail().then(result => {
        // Mock server response; ensures that the session token actually was
        // passed to the client to make the hawk call
        Assert.equal(result, "alice's session token");
        fxa._internal.abortExistingFlow();
        run_next_test();
      });
    });
  });
});

Services.prefs.setStringPref(
  "identity.fxaccounts.remote.oauth.uri",
  "https://example.com/v1"
);

// A stored refresh token covering `scopes`, so getOAuthToken mints from it
// rather than migrating.
function refreshTokenWithScopes(...scopes) {
  return { token: "refresh-token", scopes };
}

// A signed-in, verified alice; with a refresh token only if scopes are given.
async function signedInFxA(...refreshTokenScopes) {
  let fxa = new MockFxAccounts();
  let alice = getTestUser("alice");
  alice.verified = true;
  if (refreshTokenScopes.length) {
    alice.refreshToken = refreshTokenWithScopes(...refreshTokenScopes);
  }
  await fxa.setSignedInUser(alice);
  return { fxa, client: fxa._internal.fxAccountsClient };
}

add_task(async function test_getOAuthTokenWithRefreshToken() {
  let { fxa, client } = await signedInFxA("profile");
  let accessTokenCalled = false;

  client.accessTokenWithRefreshToken = async (
    refreshTokenHex,
    clientId,
    scopes,
    ttl
  ) => {
    accessTokenCalled = true;
    Assert.equal(refreshTokenHex, "refresh-token");
    Assert.equal(
      clientId,
      CLIENT_IS_THUNDERBIRD ? "8269bacd7bbc7f80" : "5882386c6d801776"
    );
    Assert.deepEqual(scopes, ["profile"]);
    Assert.equal(ttl, undefined);
    return MOCK_TOKEN_RESPONSE;
  };

  const result = await fxa.getOAuthToken({ scope: "profile" });
  Assert.ok(accessTokenCalled);
  Assert.equal(result, MOCK_TOKEN_RESPONSE.access_token);
  await fxa.signOut(true);
});

add_task(async function test_getOAuthTokenCachedWithRefreshToken() {
  let { fxa, client } = await signedInFxA("profile", "something-else");
  let numAccessTokenCalls = 0;

  client.accessTokenWithRefreshToken = async () => {
    numAccessTokenCalls++;
    return MOCK_TOKEN_RESPONSE;
  };

  let result = await fxa.getOAuthToken({
    scope: "profile",
  });
  Assert.equal(numAccessTokenCalls, 1);
  Assert.equal(result, MOCK_TOKEN_RESPONSE.access_token);

  // requesting it again should not re-fetch the token.
  result = await fxa.getOAuthToken({
    scope: "profile",
  });
  Assert.equal(numAccessTokenCalls, 1);
  Assert.equal(result, MOCK_TOKEN_RESPONSE.access_token);
  // But requesting a different (already covered) scope *will* mint a new one.
  result = await fxa.getOAuthToken({
    scope: "something-else",
  });
  Assert.equal(numAccessTokenCalls, 2);
  Assert.equal(result, MOCK_TOKEN_RESPONSE.access_token);
  await fxa.signOut(true);
});

add_task(async function test_getOAuthTokenScopedWithRefreshToken() {
  let { fxa, client } = await signedInFxA("foo", "bar");
  let numAccessTokenCalls = 0;

  client.accessTokenWithRefreshToken = async (
    _refreshTokenHex,
    _clientId,
    scopes
  ) => {
    // scopes are normalized (sorted) before the request.
    Assert.deepEqual(scopes, ["bar", "foo"]);
    numAccessTokenCalls++;
    return MOCK_TOKEN_RESPONSE;
  };

  const result = await fxa.getOAuthToken({ scope: ["foo", "bar"] });
  Assert.equal(numAccessTokenCalls, 1);
  Assert.equal(result, MOCK_TOKEN_RESPONSE.access_token);
  await fxa.signOut(true);
});

add_task(async function test_getOAuthTokenCachedScopeNormalization() {
  let { fxa, client } = await signedInFxA("foo", "bar", "etc");
  let numAccessTokenCalls = 0;

  client.accessTokenWithRefreshToken = async () => {
    numAccessTokenCalls++;
    return MOCK_TOKEN_RESPONSE;
  };

  let result = await fxa.getOAuthToken({
    scope: ["foo", "bar"],
  });
  Assert.equal(numAccessTokenCalls, 1);
  Assert.equal(result, MOCK_TOKEN_RESPONSE.access_token);

  // requesting it again with the scope array in a different order should not re-fetch the token.
  result = await fxa.getOAuthToken({
    scope: ["bar", "foo"],
  });
  Assert.equal(numAccessTokenCalls, 1);
  Assert.equal(result, MOCK_TOKEN_RESPONSE.access_token);
  // requesting it again with the scope array in different case should not re-fetch the token.
  result = await fxa.getOAuthToken({
    scope: ["Bar", "Foo"],
  });
  Assert.equal(numAccessTokenCalls, 1);
  Assert.equal(result, MOCK_TOKEN_RESPONSE.access_token);
  // But requesting with a new entry in the array does fetch one.
  result = await fxa.getOAuthToken({
    scope: ["foo", "bar", "etc"],
  });
  Assert.equal(numAccessTokenCalls, 2);
  Assert.equal(result, MOCK_TOKEN_RESPONSE.access_token);
  await fxa.signOut(true);
});

add_task(async function test_getOAuthTokenScopeUpgradeViaExchange() {
  let { fxa, client } = await signedInFxA("profile");
  let exchangeCalled = false;
  let mintScopes;

  client.exchangeRefreshTokenForScope = async (refreshTokenHex, scopes) => {
    exchangeCalled = true;
    Assert.equal(refreshTokenHex, "refresh-token");
    Assert.deepEqual(scopes, [SCOPE_APP_SYNC]); // the missing scope.
    return {
      refresh_token: "upgraded-refresh-token",
      access_token: "ignored",
      expires_in: 100,
      scope: `profile ${SCOPE_APP_SYNC}`,
    };
  };
  client.accessTokenWithRefreshToken = async (
    refreshTokenHex,
    _clientId,
    scopes
  ) => {
    Assert.equal(refreshTokenHex, "upgraded-refresh-token");
    mintScopes = scopes;
    return MOCK_TOKEN_RESPONSE;
  };
  client.oauthDestroy = () =>
    Assert.ok(false, "the prior refresh token must not be revoked on exchange");

  const result = await fxa.getOAuthToken({ scope: SCOPE_APP_SYNC });
  Assert.ok(exchangeCalled);
  Assert.deepEqual(mintScopes, [SCOPE_APP_SYNC]);
  Assert.equal(result, MOCK_TOKEN_RESPONSE.access_token);
  // The upgraded (combined) refresh token was persisted.
  const stored = await fxa._internal.currentAccountState.getRefreshToken();
  Assert.equal(stored.token, "upgraded-refresh-token");
  Assert.deepEqual(
    [...stored.scopes].sort(),
    [SCOPE_APP_SYNC, "profile"].sort()
  );
  await fxa.signOut(true);
});

add_task(async function test_getOAuthTokenScopeUpgradeDeclined() {
  let { fxa, client } = await signedInFxA("profile");

  client.exchangeRefreshTokenForScope = async () => {
    let err = new Error("scope declined");
    err.code = 403;
    throw err;
  };
  client.accessTokenWithRefreshToken = () =>
    Assert.ok(false, "must not mint when the scope upgrade was declined");

  await Assert.rejects(
    fxa.getOAuthToken({ scope: SCOPE_APP_SYNC }),
    err => err.message === "FORBIDDEN",
    "a declined scope upgrade should require an interactive OAuth flow"
  );
  // The refresh token must NOT be cleared (it's still valid for its scopes).
  Assert.ok(await fxa._internal.currentAccountState.getRefreshToken());
  await fxa.signOut(true);
});

add_task(async function test_getOAuthTokenConcurrentScopeUpgrades() {
  let { fxa, client } = await signedInFxA("profile");

  // Track each refresh token's scopes so exchange returns the union, as the
  // server would.
  let tokenScopes = { "refresh-token": ["profile"] };
  let exchangeCalls = 0;

  client.exchangeRefreshTokenForScope = async (refreshTokenHex, scopes) => {
    exchangeCalls++;
    const combined = [
      ...new Set([...(tokenScopes[refreshTokenHex] || []), ...scopes]),
    ];
    const newToken = `refresh-token-${exchangeCalls}`;
    tokenScopes[newToken] = combined;
    return {
      refresh_token: newToken,
      expires_in: 100,
      scope: combined.join(" "),
    };
  };
  client.accessTokenWithRefreshToken = async () => MOCK_TOKEN_RESPONSE;

  // Two concurrent requests for different, uncovered scopes. The refresh-token
  // mutation lock must serialize the two exchanges so they don't clobber each
  // other - the final token must cover both scopes.
  await Promise.all([
    fxa.getOAuthToken({ scope: "scope-a" }),
    fxa.getOAuthToken({ scope: "scope-b" }),
  ]);
  Assert.equal(exchangeCalls, 2);
  const stored = await fxa._internal.currentAccountState.getRefreshToken();
  Assert.ok(stored.scopes.includes("scope-a"));
  Assert.ok(stored.scopes.includes("scope-b"));
  await fxa.signOut(true);
});

add_task(async function test_mergeAndPersistWaitsForScopeUpgrade() {
  let { fxa, client } = await signedInFxA("profile");

  let upgradeStarted = Promise.withResolvers();
  let releaseUpgrade = Promise.withResolvers();

  client.exchangeRefreshTokenForScope = async (refreshTokenHex, scopes) => {
    upgradeStarted.resolve();
    await releaseUpgrade.promise;
    return {
      refresh_token: "upgraded-token",
      expires_in: 100,
      scope: ["profile", ...scopes].join(" "),
    };
  };
  client.createRefreshTokenWithSessionToken = sinon
    .stub()
    .callsFake(async (_sessionToken, _clientId, scopes) => ({
      refresh_token: "merged-token",
      scope: scopes.join(" "),
    }));
  client.accessTokenWithRefreshToken = async () => MOCK_TOKEN_RESPONSE;
  client.oauthDestroy = sinon.stub().resolves();

  // Completing an OAuth flow while a scope upgrade is in flight must not let
  // the upgrade overwrite the merged token.
  let upgrade = fxa.getOAuthToken({ scope: "scope-a" });
  await upgradeStarted.promise;
  let merge = fxa._internal.mergeAndPersistRefreshToken(
    "flow-token",
    "scope-b"
  );
  await new Promise(executeSoon);
  Assert.ok(
    client.createRefreshTokenWithSessionToken.notCalled,
    "the merge waits for the upgrade"
  );

  releaseUpgrade.resolve();
  await Promise.all([upgrade, merge]);
  Assert.ok(
    client.createRefreshTokenWithSessionToken.calledOnceWith(
      "alice's session token",
      sinon.match.any,
      ["profile", "scope-a", "scope-b"]
    )
  );
  const stored = await fxa._internal.currentAccountState.getRefreshToken();
  Assert.equal(stored.token, "merged-token");
  Assert.deepEqual(stored.scopes, ["profile", "scope-a", "scope-b"]);
  // The upgraded and the flow's tokens were replaced by the merged one.
  for (let token of ["upgraded-token", "flow-token"]) {
    Assert.ok(client.oauthDestroy.calledWith(sinon.match.any, token), token);
  }
  await fxa.signOut(true);
});

add_task(async function test_mergeAndPersistFailedMergeKeepsFlowToken() {
  let { fxa, client } = await signedInFxA("profile");
  client.createRefreshTokenWithSessionToken = sinon
    .stub()
    .rejects(new Error("no"));
  client.oauthDestroy = sinon.stub().resolves();

  await fxa._internal.mergeAndPersistRefreshToken("flow-token", "scope-b");

  const stored = await fxa._internal.currentAccountState.getRefreshToken();
  Assert.equal(stored.token, "flow-token");
  Assert.deepEqual(stored.scopes, ["scope-b"]);
  Assert.ok(
    client.oauthDestroy.calledOnceWith(sinon.match.any, "refresh-token")
  );
  await fxa.signOut(true);
});

add_task(async function test_mergeAndPersistNothingMissing() {
  let { fxa, client } = await signedInFxA("profile");
  client.createRefreshTokenWithSessionToken = () =>
    Assert.ok(false, "no merge is needed");
  client.oauthDestroy = sinon.stub().resolves();

  await fxa._internal.mergeAndPersistRefreshToken(
    "flow-token",
    "profile scope-b"
  );

  const stored = await fxa._internal.currentAccountState.getRefreshToken();
  Assert.equal(stored.token, "flow-token");
  Assert.ok(
    client.oauthDestroy.calledOnceWith(sinon.match.any, "refresh-token")
  );
  await fxa.signOut(true);
});

add_task(async function test_getOAuthTokenInvalidRefreshTokenTriggersReauth() {
  let { fxa, client } = await signedInFxA("profile");

  client.accessTokenWithRefreshToken = async () => {
    let err = new Error("invalid token");
    err.code = 401;
    err.errno = ERRNO_INVALID_AUTH_TOKEN;
    throw err;
  };
  // The refresh token introspects as inactive. Even though the session token is
  // still valid, this must force reauthentication (we must NOT silently re-mint
  // from the session token).
  client.checkRefreshTokenStatus = async () => ({ active: false });
  client.sessionStatus = async () => true;
  // The account still exists, so this is a "needs reauth" (not "deleted") case.
  client._deletedOnServer = false;

  let sawStateChange = false;
  let observer = () => {
    sawStateChange = true;
  };
  Services.obs.addObserver(observer, "fxaccounts:statechange");

  await Assert.rejects(fxa.getOAuthToken({ scope: "profile" }), () => true);

  Assert.ok(sawStateChange, "fxaccounts:statechange fired");
  let data = await fxa._internal.currentAccountState.getUserAccountData();
  Assert.equal(data.sessionToken, undefined, "session token was dropped");
  Assert.equal(data.refreshToken, undefined, "refresh token was dropped");
  Assert.equal(await fxa._internal.currentAccountState.getRefreshToken(), null);

  // A follow-up request must NOT silently re-migrate - with no session token it
  // is an auth error (the user must reauthenticate).
  await Assert.rejects(
    fxa.getOAuthToken({ scope: "profile" }),
    err => err.message === "AUTH_ERROR",
    "no silent re-migration after an invalid refresh token"
  );

  Services.obs.removeObserver(observer, "fxaccounts:statechange");
  await fxa.signOut(true);
});

add_task(async function test_getOAuthTokenInvalidRefreshTokenAccountDeleted() {
  let { fxa, client } = await signedInFxA("profile");

  client.accessTokenWithRefreshToken = async () => {
    let err = new Error("invalid token");
    err.code = 401;
    err.errno = ERRNO_INVALID_AUTH_TOKEN;
    throw err;
  };
  client._deletedOnServer = true;

  await Assert.rejects(fxa.getOAuthToken({ scope: "profile" }), () => true);
  // Account destruction signs the user out entirely.
  let data = await fxa._internal.currentAccountState.getUserAccountData();
  Assert.equal(data, null, "account data was removed after account deletion");
});

add_task(async function test_getOAuthTokenMigrationSessionInvalid() {
  // When migration (a session-token operation) fails with an invalid session
  // token, the normal session-based checkAccountStatus path applies.
  let { fxa, client } = await signedInFxA();
  // No refresh token -> migration path.

  client.createRefreshTokenWithSessionToken = async () => {
    let err = new Error("invalid token");
    err.code = 401;
    err.errno = ERRNO_INVALID_AUTH_TOKEN;
    throw err;
  };
  // Session is invalid but the account still exists -> needs reauth.
  client.sessionStatus = async () => false;
  client._deletedOnServer = false;

  await Assert.rejects(fxa.getOAuthToken({ scope: "profile" }), () => true);
  let data = await fxa._internal.currentAccountState.getUserAccountData();
  Assert.equal(data.sessionToken, undefined, "invalid session token dropped");
  await fxa.signOut(true);
});

add_task(async function test_activeSubscriptions_retries_stale_token() {
  let fxa = new MockFxAccounts();
  let tokens = ["stale", "fresh"];
  let removed = [];
  fxa.getOAuthToken = async ({ scope }) => {
    Assert.equal(scope, "https://identity.mozilla.com/account/subscriptions");
    return tokens.shift();
  };
  fxa.removeCachedOAuthToken = async ({ token }) => removed.push(token);
  fxa._internal.fxAccountsClient.activeSubscriptions = async token => {
    if (token == "stale") {
      throw Object.assign(new Error("Unauthorized"), { code: 401 });
    }
    return [{ subscriptionId: "sub-1" }];
  };

  let result = await fxa.activeSubscriptions();
  Assert.deepEqual(result, [{ subscriptionId: "sub-1" }]);
  Assert.deepEqual(removed, ["stale"]);
});

add_task(async function test_activeSubscriptions_other_errors_propagate() {
  let fxa = new MockFxAccounts();
  let tokenCalls = 0;
  fxa.getOAuthToken = async () => {
    tokenCalls++;
    return "token";
  };
  fxa._internal.fxAccountsClient.activeSubscriptions = async () => {
    throw Object.assign(new Error("Server error"), { code: 500 });
  };

  await Assert.rejects(fxa.activeSubscriptions(), err => err.code == 500);
  Assert.equal(tokenCalls, 1);
});

add_task(async function test_getOAuthToken_service_resolves_scopes() {
  let fxa = new MockFxAccounts();
  let alice = getTestUser("alice");
  alice.verified = true;
  let requested;

  fxa._internal.oauth.getAccessToken = async (_accountState, scopes) => {
    requested = scopes;
    return { token: MOCK_TOKEN_RESPONSE.access_token };
  };

  await fxa.setSignedInUser(alice);
  const result = await fxa.getOAuthToken({ service: "relay" });
  Assert.equal(result, MOCK_TOKEN_RESPONSE.access_token);
  Assert.deepEqual(
    [...requested].sort(),
    ["profile", "https://identity.mozilla.com/apps/relay"].sort(),
    "the service's scopes were resolved and requested"
  );
  await fxa.signOut(true);
});

add_task(async function test_getOAuthToken_service_and_scope() {
  let fxa = new MockFxAccounts();
  let alice = getTestUser("alice");
  alice.verified = true;
  await fxa.setSignedInUser(alice);

  // Exactly one of `service` and `scope` is required. Supplying both, or an
  // unknown service, is a caller bug, so those surface as-is rather than as one
  // of the documented error classes.
  await Assert.rejects(
    fxa.getOAuthToken({ service: "relay", scope: "profile" }),
    /Only one of the 'service' and 'scope' options/,
    "supplying both service and scope is an error"
  );
  await Assert.rejects(
    fxa.getOAuthToken({ service: "nope" }),
    /unknown FxA service 'nope'/,
    "an unknown service is an error"
  );
  await Assert.rejects(
    fxa.getOAuthToken({}),
    err => err.message === "INVALID_PARAMETER",
    "supplying neither service nor scope is an error"
  );
  await fxa.signOut(true);
});

add_task(async function test_scopes_for_unknown_service_throws() {
  // Migration relies on this to keep accidental services from sneaking in.
  Assert.throws(() => scopesForService("nope"), /unknown FxA service/);
});

add_task(
  async function test_scopes_for_unknown_service_includes_browser_scopes() {
    let scopes = scopesForService("relay");
    Assert.ok(scopes.includes("profile"));
    Assert.ok(scopes.includes("https://identity.mozilla.com/apps/relay"));
  }
);

add_task(async function test_all_service_scopes() {
  let all = allServiceScopes();
  for (let [service, scopes] of Object.entries(all)) {
    Assert.deepEqual(scopes, scopesForService(service), service);
  }
  all.relay.push("bogus");
  Assert.ok(!allServiceScopes().relay.includes("bogus"), "returns copies");
});

add_test(function test_getOAuthToken_invalid_param() {
  let fxa = new MockFxAccounts();

  fxa.getOAuthToken().catch(err => {
    Assert.equal(err.message, "INVALID_PARAMETER");
    fxa.signOut().then(run_next_test);
  });
});

add_test(function test_getOAuthToken_invalid_scope_array() {
  let fxa = new MockFxAccounts();

  fxa.getOAuthToken({ scope: [] }).catch(err => {
    Assert.equal(err.message, "INVALID_PARAMETER");
    fxa.signOut().then(run_next_test);
  });
});

add_test(function test_getOAuthToken_misconfigure_oauth_uri() {
  let fxa = new MockFxAccounts();

  const prevServerURL = Services.prefs.getStringPref(
    "identity.fxaccounts.remote.oauth.uri"
  );
  Services.prefs.deleteBranch("identity.fxaccounts.remote.oauth.uri");

  fxa.getOAuthToken().catch(err => {
    Assert.equal(err.message, "INVALID_PARAMETER");
    // revert the pref
    Services.prefs.setStringPref(
      "identity.fxaccounts.remote.oauth.uri",
      prevServerURL
    );
    fxa.signOut().then(run_next_test);
  });
});

add_test(function test_getOAuthToken_no_account() {
  let fxa = new MockFxAccounts();

  fxa._internal.currentAccountState.getUserAccountData = function () {
    return Promise.resolve(null);
  };

  fxa.getOAuthToken({ scope: "profile" }).catch(err => {
    Assert.equal(err.message, "NO_ACCOUNT");
    fxa.signOut().then(run_next_test);
  });
});

add_test(function test_getOAuthToken_unverified() {
  let fxa = new MockFxAccounts();
  let alice = getTestUser("alice");

  fxa.setSignedInUser(alice).then(() => {
    fxa.getOAuthToken({ scope: "profile" }).catch(err => {
      Assert.equal(err.message, "UNVERIFIED_ACCOUNT");
      fxa.signOut().then(run_next_test);
    });
  });
});

add_test(function test_getOAuthToken_error() {
  let fxa = new MockFxAccounts();
  let alice = getTestUser("alice");
  alice.verified = true;
  alice.refreshToken = refreshTokenWithScopes("profile");

  let client = fxa._internal.fxAccountsClient;
  client.accessTokenWithRefreshToken = () => {
    return Promise.reject("boom");
  };

  fxa.setSignedInUser(alice).then(() => {
    fxa.getOAuthToken({ scope: "profile" }).catch(err => {
      equal(err.details, "boom");
      run_next_test();
    });
  });
});

// --- Refresh-token migration (session token -> refresh token) ---

add_task(async function test_migration_creates_refresh_token() {
  let fxa = new MockFxAccounts();
  // Alice has sync keys, so the migration must request the sync scope even if not enabled.
  let alice = { ...getTestUser("alice"), ...MOCK_ACCOUNT_KEYS };
  alice.verified = true;
  // No refresh token - the migration path must create one.
  let createCalled = false;

  let client = fxa._internal.fxAccountsClient;
  client.createRefreshTokenWithSessionToken = async (
    sessionTokenHex,
    clientId,
    scopes
  ) => {
    createCalled = true;
    Assert.equal(sessionTokenHex, "alice's session token");
    Assert.equal(
      clientId,
      CLIENT_IS_THUNDERBIRD ? "8269bacd7bbc7f80" : "5882386c6d801776"
    );
    Assert.deepEqual(
      [...scopes].sort(),
      [
        "https://identity.mozilla.com/account/subscriptions",
        SCOPE_APP_SYNC,
        SCOPE_PROFILE,
        SCOPE_PROFILE_WRITE,
      ].sort()
    );
    return {
      refresh_token: "migrated-refresh-token",
      expires_in: 100,
      scope: `${SCOPE_PROFILE} ${SCOPE_PROFILE_WRITE} ${SCOPE_APP_SYNC} https://identity.mozilla.com/account/subscriptions`,
    };
  };
  client.accessTokenWithRefreshToken = async refreshTokenHex => {
    Assert.equal(refreshTokenHex, "migrated-refresh-token");
    return MOCK_TOKEN_RESPONSE;
  };

  await fxa.setSignedInUser(alice);
  const result = await fxa.getOAuthToken({ scope: SCOPE_PROFILE });
  Assert.ok(createCalled);
  Assert.equal(result, MOCK_TOKEN_RESPONSE.access_token);
  // The created refresh token was persisted with the granted scopes.
  const stored = await fxa._internal.currentAccountState.getRefreshToken();
  Assert.equal(stored.token, "migrated-refresh-token");
  Assert.ok(stored.scopes.includes(SCOPE_PROFILE));
  Assert.ok(stored.scopes.includes(SCOPE_APP_SYNC));
  await fxa.signOut(true);
});

// A minimal harness for exercising the refresh-token migration in
// FxAccountsOAuth directly, without the full FxAccounts/getOAuthToken flow.
// The fake account state has a session token but no refresh token, so the next
// getAccessToken triggers a migration; `captured.scopes` records the scope set
// the migration requested from the server.
function makeMigrationHarness({ hasSyncKeys = true, granted = null } = {}) {
  const captured = {};
  const fxaClient = {
    async createRefreshTokenWithSessionToken(sessionToken, clientId, scopes) {
      captured.scopes = scopes;
      return {
        refresh_token: "migrated-refresh-token",
        expires_in: 100,
        // Grant everything requested (so getAccessToken doesn't try to
        // upgrade) unless the test wants the server to decline some scopes.
        scope: (granted ?? scopes).join(" "),
      };
    },
    async accessTokenWithRefreshToken() {
      return MOCK_TOKEN_RESPONSE;
    },
  };
  let refreshToken = null;
  const accountState = {
    async getUserAccountData() {
      return { sessionToken: "alice's session token" };
    },
    async getRefreshToken() {
      return refreshToken;
    },
    async setRefreshToken(token) {
      refreshToken = token;
    },
  };
  const fxaKeys = {
    async hasKeysForScope(scope) {
      return hasSyncKeys && scope === SCOPE_APP_SYNC;
    },
  };
  return {
    oauth: new FxAccountsOAuth(fxaClient, fxaKeys),
    accountState,
    captured,
  };
}

add_task(async function test_migration_detects_enabled_services() {
  // Signals indicating the user previously enabled each non-sync service.
  Services.prefs.setIntPref("browser.smartwindow.tos.consentTime", 1234567890);
  Services.prefs.setStringPref("signon.firefoxRelay.feature", "enabled");
  Services.prefs.setStringPref(
    "browser.ipProtection.entitlementCache",
    "anything"
  );

  try {
    const { oauth, accountState, captured } = makeMigrationHarness();
    await oauth.getAccessToken(accountState, [SCOPE_APP_SYNC]);

    // The baseline sync/profile scopes plus one scope per detected service.
    Assert.deepEqual(
      [...captured.scopes].sort(),
      [
        SCOPE_APP_SYNC,
        SCOPE_PROFILE,
        SCOPE_PROFILE_UID,
        SCOPE_PROFILE_WRITE,
        "https://identity.mozilla.com/account/subscriptions",
        "https://identity.mozilla.com/apps/relay",
        "https://identity.mozilla.com/apps/smartwindow",
        "https://identity.mozilla.com/apps/vpn",
      ].sort()
    );
  } finally {
    Services.prefs.clearUserPref("browser.smartwindow.tos.consentTime");
    Services.prefs.clearUserPref("signon.firefoxRelay.feature");
    Services.prefs.clearUserPref("browser.ipProtection.entitlementCache");
  }
});

add_task(async function test_migration_no_services_only_baseline_scopes() {
  // With no service signals set, migration requests only the baseline scopes.
  const { oauth, accountState, captured } = makeMigrationHarness();
  await oauth.getAccessToken(accountState, [SCOPE_APP_SYNC]);

  Assert.deepEqual(
    [...captured.scopes].sort(),
    [
      SCOPE_APP_SYNC,
      SCOPE_PROFILE,
      SCOPE_PROFILE_WRITE,
      "https://identity.mozilla.com/account/subscriptions",
    ].sort()
  );
});

add_task(async function test_migration_no_sync_keys() {
  // An account which never enabled sync must not request the sync scope, but
  // must still request profile.
  const { oauth, accountState, captured } = makeMigrationHarness({
    hasSyncKeys: false,
  });
  await oauth.getAccessToken(accountState, [SCOPE_PROFILE]);

  Assert.deepEqual(
    [...captured.scopes],
    [
      "https://identity.mozilla.com/account/subscriptions",
      SCOPE_PROFILE,
      SCOPE_PROFILE_WRITE,
    ]
  );
});

add_task(async function test_migration_grants_fewer_scopes_than_requested() {
  // The user previously used the VPN, so migration asks for its scope, but the
  // server declines to grant it. We must persist what was granted, not what we
  // asked for, otherwise we'd believe we hold a scope we don't have and never
  // attempt the exchange that would obtain it.
  Services.prefs.setStringPref(
    "browser.ipProtection.entitlementCache",
    "something"
  );

  try {
    const { oauth, accountState, captured } = makeMigrationHarness({
      granted: [SCOPE_PROFILE, SCOPE_APP_SYNC],
    });
    await oauth.getAccessToken(accountState, [SCOPE_APP_SYNC]);

    Assert.ok(
      captured.scopes.includes("https://identity.mozilla.com/apps/vpn"),
      "the detected vpn scope was requested"
    );
    const stored = await accountState.getRefreshToken();
    Assert.deepEqual(
      [...stored.scopes].sort(),
      [SCOPE_APP_SYNC, SCOPE_PROFILE].sort(),
      "only the granted scopes were persisted"
    );
  } finally {
    Services.prefs.clearUserPref("browser.ipProtection.entitlementCache");
  }
});

add_task(async function test_migration_concurrent_dedup() {
  let { fxa, client } = await signedInFxA();
  let createCalls = 0;

  client.createRefreshTokenWithSessionToken = async () => {
    createCalls++;
    return {
      refresh_token: "migrated-refresh-token",
      expires_in: 100,
      scope: `${SCOPE_PROFILE} ${SCOPE_APP_SYNC}`,
    };
  };
  client.accessTokenWithRefreshToken = async () => MOCK_TOKEN_RESPONSE;

  // Concurrent requests for different scopes must share a single migration.
  await Promise.all([
    fxa.getOAuthToken({ scope: SCOPE_PROFILE }),
    fxa.getOAuthToken({ scope: SCOPE_APP_SYNC }),
  ]);
  Assert.equal(createCalls, 1);
  await fxa.signOut(true);
});

add_task(async function test_migration_persistence_failure_retries() {
  let { fxa, client } = await signedInFxA();
  let createCalls = 0;

  client.createRefreshTokenWithSessionToken = async () => {
    createCalls++;
    return {
      refresh_token: `migrated-${createCalls}`,
      expires_in: 100,
      scope: SCOPE_PROFILE,
    };
  };
  client.accessTokenWithRefreshToken = async () => MOCK_TOKEN_RESPONSE;

  // Make the first persistence attempt fail.
  let origUpdate = fxa._internal.currentAccountState.updateUserAccountData.bind(
    fxa._internal.currentAccountState
  );
  let failNext = true;
  fxa._internal.currentAccountState.updateUserAccountData = function (data) {
    if (failNext && "refreshToken" in data) {
      failNext = false;
      return Promise.reject(new Error("storage boom"));
    }
    return origUpdate(data);
  };

  await Assert.rejects(fxa.getOAuthToken({ scope: SCOPE_PROFILE }), () => true);
  // Nothing should have been cached from the half-migrated state.
  Assert.equal(await fxa._internal.currentAccountState.getRefreshToken(), null);
  // A subsequent request retries the migration and succeeds.
  const result = await fxa.getOAuthToken({ scope: SCOPE_PROFILE });
  Assert.equal(result, MOCK_TOKEN_RESPONSE.access_token);
  Assert.equal(createCalls, 2);
  await fxa.signOut(true);
});

add_task(async function test_migration_no_session_token_reauth() {
  let fxa = new MockFxAccounts();
  let alice = getTestUser("alice");
  alice.verified = true;
  delete alice.sessionToken;

  let client = fxa._internal.fxAccountsClient;
  client.createRefreshTokenWithSessionToken = () =>
    Assert.ok(false, "must not create a refresh token without a session token");

  await fxa.setSignedInUser(alice);
  await Assert.rejects(
    fxa.getOAuthToken({ scope: SCOPE_PROFILE }),
    err => err.message === "AUTH_ERROR",
    "a missing session token during migration is an auth error"
  );
  await fxa.signOut(true);
});

add_test(async function test_getOAuthTokenAndKey_errors_if_user_change() {
  const fxa = new MockFxAccounts();
  const alice = getTestUser("alice");
  const bob = getTestUser("bob");
  alice.verified = true;
  bob.verified = true;

  fxa.getOAuthToken = async () => {
    // We mock what would happen if the user got changed
    // after we got the access token
    await fxa.setSignedInUser(bob);
    return "access token";
  };
  fxa.keys.getKeyForScope = () => Promise.resolve("key!");
  await fxa.setSignedInUser(alice);
  await Assert.rejects(
    fxa.getOAuthTokenAndKey({ scope: "foo", ttl: 10 }),
    err => {
      Assert.equal(err.message, ERROR_INVALID_ACCOUNT_STATE);
      return true; // expected error
    }
  );
  run_next_test();
});

add_task(async function test_listAttachedOAuthClients() {
  const ONE_HOUR = 60 * 60 * 1000;
  const ONE_DAY = 24 * ONE_HOUR;

  const timestamp = Date.now();

  let fxa = new MockFxAccounts();
  let alice = getTestUser("alice");
  alice.verified = true;

  let client = fxa._internal.fxAccountsClient;
  client.attachedClients = async () => {
    return {
      body: [
        // This entry was previously filtered but no longer is!
        {
          clientId: "a2270f727f45f648",
          deviceId: "deadbeef",
          sessionTokenId: null,
          name: "Firefox Preview (no session token)",
          scope: ["profile", SCOPE_APP_SYNC],
          lastAccessTime: Date.now(),
        },
        {
          clientId: "802d56ef2a9af9fa",
          deviceId: null,
          sessionTokenId: null,
          name: "Firefox Monitor",
          scope: ["profile"],
          lastAccessTime: Date.now() - ONE_DAY - ONE_HOUR,
        },
        {
          clientId: "1f30e32975ae5112",
          deviceId: null,
          sessionTokenId: null,
          name: "Firefox Send",
          scope: ["profile", "https://identity.mozilla.com/apps/send"],
          lastAccessTime: Date.now() - ONE_DAY * 2 - ONE_HOUR,
        },
        // One with a future date should be impossible, but having a negative
        // result here would almost certainly confuse something!
        {
          clientId: "future-date",
          deviceId: null,
          sessionTokenId: null,
          name: "Whatever",
          lastAccessTime: Date.now() + ONE_DAY,
        },
        // A missing/null lastAccessTime should end up with a missing lastAccessedDaysAgo
        {
          clientId: "missing-date",
          deviceId: null,
          sessionTokenId: null,
          name: "Whatever",
        },
      ],
      headers: { "x-timestamp": timestamp.toString() },
    };
  };

  await fxa.setSignedInUser(alice);
  const clients = await fxa.listAttachedOAuthClients();
  Assert.deepEqual(clients, [
    {
      id: "a2270f727f45f648",
      lastAccessedDaysAgo: 0,
    },
    {
      id: "802d56ef2a9af9fa",
      lastAccessedDaysAgo: 1,
    },
    {
      id: "1f30e32975ae5112",
      lastAccessedDaysAgo: 2,
    },
    {
      id: "future-date",
      lastAccessedDaysAgo: 0,
    },
    {
      id: "missing-date",
      lastAccessedDaysAgo: null,
    },
  ]);
});

add_task(async function test_listAttachedOAuthClients_withCaching() {
  const ONE_HOUR = 60 * 60 * 1000;
  const ONE_DAY = 24 * ONE_HOUR;

  const timestamp = Date.now();

  let fxa = new MockFxAccounts();
  let alice = getTestUser("alice");
  alice.verified = true;

  let client = fxa._internal.fxAccountsClient;
  let originalResponse = {
    body: [
      {
        clientId: "a2270f727f45f648",
        deviceId: "deadbeef",
        sessionTokenId: null,
        name: "Firefox Preview (no session token)",
        scope: ["profile", SCOPE_APP_SYNC],
        lastAccessTime: Date.now(),
      },
      {
        clientId: "802d56ef2a9af9fa",
        deviceId: null,
        sessionTokenId: null,
        name: "Firefox Monitor",
        scope: ["profile"],
        lastAccessTime: Date.now() - ONE_DAY - ONE_HOUR,
      },
    ],
    headers: { "x-timestamp": timestamp.toString() },
  };

  // Mock the client method.
  client.attachedClients = async () => {
    return originalResponse;
  };

  await fxa.setSignedInUser(alice);

  // First call: should fetch from server
  const clientsFirstCall = await fxa.listAttachedOAuthClients();
  Assert.deepEqual(clientsFirstCall, [
    { id: "a2270f727f45f648", lastAccessedDaysAgo: 0 },
    { id: "802d56ef2a9af9fa", lastAccessedDaysAgo: 1 },
  ]);

  // Now modify the client so if it calls again, we would get different clients.
  const updatedResponse = {
    body: [
      {
        clientId: "updated-client",
        lastAccessTime: Date.now() - ONE_DAY * 3,
      },
    ],
    headers: { "x-timestamp": (timestamp + 1000).toString() },
  };
  client.attachedClients = async () => {
    return updatedResponse;
  };

  // Second call without forceRefresh: should return cached data, not the updated one.
  const clientsSecondCall = await fxa.listAttachedOAuthClients();
  Assert.deepEqual(
    clientsSecondCall,
    [
      { id: "a2270f727f45f648", lastAccessedDaysAgo: 0 },
      { id: "802d56ef2a9af9fa", lastAccessedDaysAgo: 1 },
    ],
    "Should return cached clients from the first call, ignoring the updated mock"
  );

  // Now force refresh
  const clientsForceRefresh = await fxa.listAttachedOAuthClients(true);
  Assert.deepEqual(
    clientsForceRefresh,
    [{ id: "updated-client", lastAccessedDaysAgo: 3 }],
    "Forcing a refresh should return the updated data"
  );
});

// test_legacy_* cover `identity.fxaccounts.use_refresh_token` being false;
// remove them with that pref.
async function withLegacyFxA(refreshTokenScopes, testFn) {
  Services.prefs.setBoolPref("identity.fxaccounts.use_refresh_token", false);
  let { fxa, client } = await signedInFxA(...refreshTokenScopes);
  client.accessTokenWithSessionToken = sinon
    .stub()
    .resolves(MOCK_TOKEN_RESPONSE);
  client.accessTokenWithRefreshToken = sinon
    .stub()
    .rejects("must not be called");
  client.createRefreshTokenWithSessionToken = sinon
    .stub()
    .rejects("must not be called");
  client.oauthDestroy = sinon.stub().resolves();
  client.sessionStatus = sinon.stub().resolves(true);
  client.checkRefreshTokenStatus = sinon.stub().resolves({ active: true });
  try {
    await testFn(fxa, client);
  } finally {
    await fxa.signOut(true);
    Services.prefs.setBoolPref("identity.fxaccounts.use_refresh_token", true);
  }
}

async function getStoredRefreshToken(fxa) {
  let data = await fxa._internal.currentAccountState.getUserAccountData([
    "refreshToken",
  ]);
  return data.refreshToken;
}

add_task(async function test_legacy_getOAuthToken_uses_session_token() {
  await withLegacyFxA([], async (fxa, client) => {
    let token = await fxa.getOAuthToken({ scope: "profile" });
    Assert.equal(token, MOCK_TOKEN_RESPONSE.access_token);
    Assert.ok(client.accessTokenWithSessionToken.calledOnce);
    Assert.ok(client.accessTokenWithRefreshToken.notCalled);
    Assert.ok(client.createRefreshTokenWithSessionToken.notCalled);
    Assert.ok(!(await getStoredRefreshToken(fxa)), "no refresh token stored");
  });
});

add_task(async function test_legacy_downgrade_disposes_refresh_token() {
  await withLegacyFxA([SCOPE_APP_SYNC], async (fxa, client) => {
    let token = await fxa.getOAuthToken({ scope: "profile" });
    Assert.equal(token, MOCK_TOKEN_RESPONSE.access_token);
    Assert.ok(client.oauthDestroy.calledWith(sinon.match.any, "refresh-token"));
    Assert.ok(!(await getStoredRefreshToken(fxa)), "refresh token disposed");
    Assert.ok(client.accessTokenWithRefreshToken.notCalled);
  });
});

add_task(async function test_drop_cached_tokens_on_switch() {
  const pref = "identity.fxaccounts.use_refresh_token.drop_cached_tokens";
  Services.prefs.setBoolPref(pref, true);
  let { fxa, client } = await signedInFxA();
  fxa._internal.currentAccountState.setCachedToken(["profile"], {
    token: "session-minted-token",
  });
  client.createRefreshTokenWithSessionToken = sinon.stub().resolves({
    refresh_token: "migrated-refresh-token",
    scope: `${SCOPE_PROFILE} ${SCOPE_APP_SYNC}`,
  });
  client.accessTokenWithRefreshToken = sinon
    .stub()
    .resolves(MOCK_TOKEN_RESPONSE);

  let token = await fxa.getOAuthToken({ scope: "profile" });
  Assert.equal(token, MOCK_TOKEN_RESPONSE.access_token);
  token = await fxa.getOAuthToken({ scope: "profile" });
  Assert.equal(token, MOCK_TOKEN_RESPONSE.access_token);
  Assert.ok(client.createRefreshTokenWithSessionToken.calledOnce);
  Assert.ok(client.accessTokenWithRefreshToken.calledOnce, "not dropped again");

  Services.prefs.clearUserPref(pref);
  await fxa.signOut(true);
});

add_task(async function test_legacy_mergeAndPersist_revokes_flow_token() {
  await withLegacyFxA([], async (fxa, client) => {
    await fxa._internal.mergeAndPersistRefreshToken("flow-token", "profile");
    Assert.ok(client.oauthDestroy.calledWith(sinon.match.any, "flow-token"));
    Assert.ok(!(await getStoredRefreshToken(fxa)), "no refresh token stored");
  });
});

add_task(async function test_legacy_checkAccountStatus_uses_session_token() {
  await withLegacyFxA([SCOPE_APP_SYNC], async (fxa, client) => {
    Assert.ok(await fxa.checkAccountStatus());
    Assert.ok(client.sessionStatus.called);
    Assert.ok(client.checkRefreshTokenStatus.notCalled);
  });
});

add_task(async function test_getSignedInUserProfile() {
  let alice = getTestUser("alice");
  alice.verified = true;

  let mockProfile = {
    getProfile() {
      return Promise.resolve({ avatar: "image" });
    },
    tearDown() {},
  };
  let fxa = new FxAccounts({
    _signOutServer() {
      return Promise.resolve();
    },
    device: {
      _registerOrUpdateDevice() {
        return Promise.resolve();
      },
    },
  });

  await fxa._internal.setSignedInUser(alice);
  fxa._internal._profile = mockProfile;
  let result = await fxa.getSignedInUser();
  Assert.ok(!!result);
  Assert.equal(result.avatar, "image");
});

add_task(async function test_getSignedInUserProfile_error_uses_account_data() {
  let fxa = new MockFxAccounts();
  let alice = getTestUser("alice");
  alice.verified = true;

  fxa._internal.getSignedInUser = function () {
    return Promise.resolve({ email: "foo@bar.com" });
  };
  fxa._internal._profile = {
    getProfile() {
      return Promise.reject("boom");
    },
    tearDown() {
      teardownCalled = true;
    },
  };

  let teardownCalled = false;
  await fxa.setSignedInUser(alice);
  let result = await fxa.getSignedInUser();
  Assert.deepEqual(result.avatar, null);
  await fxa.signOut();
  Assert.ok(teardownCalled);
});

add_task(async function test_flushLogFile() {
  _("Tests flushLogFile");
  let account = await MakeFxAccounts();
  let promiseObserved = new Promise(res => {
    log.info("Adding flush-log-file observer.");
    Services.obs.addObserver(function onFlushLogFile() {
      Services.obs.removeObserver(
        onFlushLogFile,
        "service:log-manager:flush-log-file"
      );
      res();
    }, "service:log-manager:flush-log-file");
  });
  account.flushLogFile();
  await promiseObserved;
});

/*
 * End of tests.
 * Utility functions follow.
 */

function expandHex(two_hex) {
  // Return a 64-character hex string, encoding 32 identical bytes.
  let eight_hex = two_hex + two_hex + two_hex + two_hex;
  let thirtytwo_hex = eight_hex + eight_hex + eight_hex + eight_hex;
  return thirtytwo_hex + thirtytwo_hex;
}

function expandBytes(two_hex) {
  return CommonUtils.hexToBytes(expandHex(two_hex));
}

function getTestUser(name) {
  return {
    email: name + "@example.com",
    uid: "1ad7f5024cc74ec1a209071fd2fae348",
    sessionToken: name + "'s session token",
    keyFetchToken: name + "'s keyfetch token",
    unwrapBKey: expandHex("44"),
    verified: false,
    encryptedSendTabKeys: name + "'s encrypted Send tab keys",
  };
}

function makeObserver(aObserveTopic, aObserveFunc) {
  let observer = {
    // nsISupports provides type management in C++
    // nsIObserver is to be an observer
    QueryInterface: ChromeUtils.generateQI(["nsIObserver"]),

    observe(aSubject, aTopic, aData) {
      log.debug("observed " + aTopic + " " + aData);
      if (aTopic == aObserveTopic) {
        removeMe();
        aObserveFunc(aSubject, aTopic, aData);
      }
    },
  };

  function removeMe() {
    log.debug("removing observer for " + aObserveTopic);
    Services.obs.removeObserver(observer, aObserveTopic);
  }

  Services.obs.addObserver(observer, aObserveTopic);
  return removeMe;
}
