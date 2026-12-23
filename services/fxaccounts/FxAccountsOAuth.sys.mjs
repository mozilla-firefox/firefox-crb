/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  jwcrypto: "moz-src:///services/crypto/modules/jwcrypto.sys.mjs",
});

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "USE_REFRESH_TOKEN",
  "identity.fxaccounts.use_refresh_token",
  false
);

import {
  ERROR_AUTH_ERROR,
  ERROR_FORBIDDEN,
  ERROR_UNKNOWN,
  OAUTH_CLIENT_ID,
  SCOPE_APP_SYNC,
  log,
  scopesForBrowser,
  scopesForService,
} from "resource://gre/modules/FxAccountsCommon.sys.mjs";

export const ERROR_INVALID_STATE = "INVALID_STATE";
export const ERROR_SYNC_SCOPE_NOT_GRANTED = "ERROR_SYNC_SCOPE_NOT_GRANTED";
export const ERROR_NO_KEYS_JWE = "ERROR_NO_KEYS_JWE";
export const ERROR_OAUTH_FLOW_ABANDONED = "ERROR_OAUTH_FLOW_ABANDONED";
export const ERROR_INVALID_SCOPED_KEYS = "ERROR_INVALID_SCOPED_KEYS";

/**
 * Handles all logic and state related to initializing, and completing OAuth flows
 * with FxA
 * It's possible to start multiple OAuth flow, but only one can be completed, and once one flow is completed
 * all the other in-flight flows will be concluded, and attempting to complete those flows will result in errors.
 */
export class FxAccountsOAuth {
  #flow;
  #fxaClient;
  #fxaKeys;
  /**
   * Creates a new FxAccountsOAuth
   *
   * @param {object} fxaClient: The fxa client used to send http request to the oauth server
   */
  constructor(fxaClient, fxaKeys) {
    this.#flow = {};
    this.#fxaClient = fxaClient;
    this.#fxaKeys = fxaKeys;
  }

  /**
   * Stores a flow in-memory
   *
   * @param { string } state: A base-64 URL-safe string represnting a random value created at the start of the flow
   * @param {object} value: The data needed to complete a flow, once the oauth code is available.
   * in practice, `value` is:
   *  - `verifier`: A base=64 URL-safe string representing the PKCE code verifier
   *  - `key`: The private key need to decrypt the JWE we recieve from the auth server
   *  - `requestedScopes`: The scopes the caller requested, meant to be compared against the scopes the server authorized
   */
  addFlow(state, value) {
    this.#flow[state] = value;
  }

  /**
   * Clears all started flows
   */
  clearAllFlows() {
    this.#flow = {};
  }

  /**
   * Gets a stored flow
   *
   * @param { string } state: The base-64 URL-safe state string that was created at the start of the flow
   * @returns {object}: The values initially stored when startign th eoauth flow
   * in practice, the return value is:
   *  - `verifier`: A base=64 URL-safe string representing the PKCE code verifier
   *  - `key`: The private key need to decrypt the JWE we recieve from the auth server
   *  - ``requestedScopes`: The scopes the caller requested, meant to be compared against the scopes the server authorized
   */
  getFlow(state) {
    return this.#flow[state];
  }

  /* Returns the number of flows, used by tests
   *
   */
  numOfFlows() {
    return Object.keys(this.#flow).length;
  }

  /**
   * Begins an OAuth flow, to be completed with a an OAuth code and state.
   *
   * This function stores needed information to complete the flow. You must call `completeOAuthFlow`
   * on the same instance of `FxAccountsOAuth`, otherwise the completing of the oauth flow will fail.
   *
   * @param { string[] } scopes: The OAuth scopes the client should request from FxA
   *
   * @returns {object}: Returns an object representing the query parameters that should be
   *     added to the FxA authorization URL to initialize an oAuth flow.
   *     In practice, the query parameters are:
   *       - `client_id`: The OAuth client ID for Firefox Desktop
   *       - `scope`: The scopes given by the caller, space seperated
   *       - `action`: This will always be `email`
   *       - `response_type`: This will always be `code`
   *       - `access_type`: This will always be `offline`
   *       - `state`: A URL-safe base-64 string randomly generated
   *       - `code_challenge`: A URL-safe base-64 string representing the PKCE challenge
   *       - `code_challenge_method`: This will always be `S256`
   *          For more informatio about PKCE, read https://datatracker.ietf.org/doc/html/rfc7636
   *       - `keys_jwk`: A URL-safe base-64 representing a JWK to be used as a public key by the server
   *          to generate a JWE
   */
  async beginOAuthFlow(scopes) {
    const queryParams = {
      client_id: OAUTH_CLIENT_ID,
      action: "email",
      response_type: "code",
      access_type: "offline",
      scope: scopes.join(" "),
    };

    // Generate a random, 16 byte value to represent a state that we verify
    // once we complete the oauth flow, to ensure that we only conclude
    // an oauth flow that we started
    const state = new Uint8Array(16);
    crypto.getRandomValues(state);
    const stateB64 = ChromeUtils.base64URLEncode(state, { pad: false });
    queryParams.state = stateB64;

    // Generate a 43 byte code verifier for PKCE, in accordance with
    // https://datatracker.ietf.org/doc/html/rfc7636#section-7.1 which recommends a
    // 43-octet URL safe string
    // The byte array is 32 bytes
    const codeVerifier = new Uint8Array(32);
    crypto.getRandomValues(codeVerifier);
    // When base64 encoded, it is 43 bytes
    const codeVerifierB64 = ChromeUtils.base64URLEncode(codeVerifier, {
      pad: false,
    });
    const challenge = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(codeVerifierB64)
    );
    const challengeB64 = ChromeUtils.base64URLEncode(challenge, { pad: false });
    queryParams.code_challenge = challengeB64;
    queryParams.code_challenge_method = "S256";

    // Generate a public, private key pair to be used during the oauth flow
    // to encrypt scoped-keys as they roundtrip through the auth server
    const ECDH_KEY = { name: "ECDH", namedCurve: "P-256" };
    const key = await crypto.subtle.generateKey(ECDH_KEY, false, [
      "deriveBits",
    ]);
    const publicKey = await crypto.subtle.exportKey("jwk", key.publicKey);
    const privateKey = key.privateKey;

    // We encode the public key as URL-safe base64 to be included in the query parameters
    const encodedPublicKey = ChromeUtils.base64URLEncode(
      new TextEncoder().encode(JSON.stringify(publicKey)),
      { pad: false }
    );
    queryParams.keys_jwk = encodedPublicKey;

    // We store the state in-memory, to verify once the oauth flow is completed
    this.addFlow(stateB64, {
      key: privateKey,
      verifier: codeVerifierB64,
      requestedScopes: scopes.join(" "),
    });
    return queryParams;
  }

  /**
   * Completes an OAuth flow and invalidates any other ongoing flows
   *
   * @param { string } sessionTokenHex: The session token encoded in hexadecimal
   * @param { string } code: OAuth authorization code provided by running an OAuth flow
   * @param { string } state: The state first provided by `beginOAuthFlow`, then roundtripped through the server
   *
   * @returns {object}: Returns an object representing the result of completing the oauth flow.
   *   The object includes the following:
   *     - 'scopedKeys': The encryption keys provided by the server, already decrypted
   *     - 'refreshToken': The refresh token provided by the server
   *     - 'accessToken': The access token provided by the server
   *     - 'scope': The scopes the server actually granted, space separated
   */
  async completeOAuthFlow(sessionTokenHex, code, state) {
    const flow = this.getFlow(state);
    if (!flow) {
      throw new Error(ERROR_INVALID_STATE);
    }
    const { key, verifier, requestedScopes } = flow;
    const { keys_jwe, refresh_token, access_token, scope } =
      await this.#fxaClient.oauthToken(
        sessionTokenHex,
        code,
        verifier,
        OAUTH_CLIENT_ID
      );
    const requestedSync = requestedScopes.includes(SCOPE_APP_SYNC);
    const grantedSync = scope.includes(SCOPE_APP_SYNC);
    // This is not necessarily unexpected as the user could be using
    // third-party auth but sent the sync scope, we shouldn't error here
    if (requestedSync && !grantedSync) {
      log.info("Requested Sync scope but was not granted sync!");
    }
    let scopedKeys;
    if (keys_jwe) {
      scopedKeys = JSON.parse(
        new TextDecoder().decode(await lazy.jwcrypto.decryptJWE(keys_jwe, key))
      );
      if (!this.#fxaKeys.validScopedKeys(scopedKeys)) {
        throw new Error(ERROR_INVALID_SCOPED_KEYS);
      }
    }

    // We make sure no other flow snuck in, and completed before we did
    if (!this.getFlow(state)) {
      throw new Error(ERROR_OAUTH_FLOW_ABANDONED);
    }

    // Clear all flows, so any in-flight or future flows trigger an error as the browser
    // would have been signed in
    this.clearAllFlows();
    return {
      scopedKeys,
      refreshToken: refresh_token,
      accessToken: access_token,
      scope,
    };
  }

  /**
   * Grants an OAuth authorization code for another client.
   *
   * This is the counterpart to `beginOAuthFlow`: where that starts a flow for
   * this browser to complete, this authorizes the parameters some *other*
   * client produced by running its own `beginOAuthFlow`. It is used by the
   * pairing authority, which is already signed in and so holds both the session
   * token and the scoped keys the connecting client is asking for.
   *
   * If the caller supplied a `keys_jwk`, the requested scoped keys are wrapped
   * into a `keys_jwe` so they can be delivered to that client through the auth
   * server without the server itself being able to read them.
   *
   * @param { string } sessionToken: The session token encoded in hexadecimal
   * @param {object} options: The OAuth parameters to authorize
   *   - `client_id`: The OAuth client ID of the client being granted the code
   *   - `state`: The state created by the other client's `beginOAuthFlow`
   *   - `scope`: Space separated scopes being requested
   *   - `access_type`: Typically `offline`
   *   - `code_challenge`: The PKCE challenge
   *   - `code_challenge_method`: The PKCE challenge method, ie `S256`
   *   - `keys_jwk`: Optional public JWK to encrypt scoped keys to
   *
   * @returns {Promise<object>}: Object containing "code" and "state" properties.
   */
  async authorizeOAuthCode(sessionToken, options) {
    const params = { ...options };
    if (params.keys_jwk) {
      const jwk = JSON.parse(
        new TextDecoder().decode(
          ChromeUtils.base64URLDecode(params.keys_jwk, { padding: "reject" })
        )
      );
      params.keys_jwe = await this.#createKeysJWE(
        sessionToken,
        params.client_id,
        params.scope,
        jwk
      );
      delete params.keys_jwk;
    }
    return this.#fxaClient.oauthAuthorize(sessionToken, params);
  }

  /**
   * Create a JWE to deliver keys to another client via the OAuth scoped-keys flow.
   *
   * This is used to transfer key material to another client, by providing an
   * appropriately-encrypted value for the `keys_jwe` OAuth response parameter.
   * Since we're transferring keys from one client to another, two things must be
   * true:
   *
   *   * This client must actually have the key.
   *   * The other client must be allowed to request that key.
   *
   * @param {string} sessionToken the sessionToken to use when fetching key metadata
   * @param {string} clientId the client requesting access to our keys
   * @param {string} scopes Space separated requested scopes being requested
   * @param {object} jwk Ephemeral JWK provided by the client for secure key transfer
   */
  async #createKeysJWE(sessionToken, clientId, scopes, jwk) {
    // This checks with the FxA server about what scopes the client is allowed.
    // Note that we pass the requesting client_id here, not our own client_id.
    const clientKeyData = await this.#fxaClient.getScopedKeyData(
      sessionToken,
      clientId,
      scopes
    );
    const scopedKeys = {};
    for (const scope of Object.keys(clientKeyData)) {
      const key = await this.#fxaKeys.getKeyForScope(scope);
      if (!key) {
        throw new Error(`Key not available for scope "${scope}"`);
      }
      scopedKeys[scope] = key;
    }
    return lazy.jwcrypto.generateJWE(
      jwk,
      new TextEncoder().encode(JSON.stringify(scopedKeys))
    );
  }

  /**
   * Obtain an OAuth access token for the given scopes.
   *
   * When `identity.fxaccounts.use_refresh_token` is false it's minted from the
   * session token, after disposing of any stored refresh token.
   *
   * Otherwise it's minted from the stored refresh token, which is first:
   *  - created from the session token if we don't have one (the migration);
   *  - upgraded via token exchange if it doesn't cover the scopes. If that's
   *    declined we throw `ERROR_FORBIDDEN` so the caller can start an OAuth flow.
   *
   * Caching and in-flight de-duplication are handled by the caller
   * (`FxAccountsInternal.getOAuthToken`).
   *
   * @param {object} accountState: The current AccountState
   * @param {string[]|string} scopes: The requested scopes
   * @param {number} [ttl]: Optional token time-to-live
   * @returns {Promise<{token: string, expiresAt: number|null}>}
   */
  async getAccessToken(accountState, scopes, ttl) {
    if (!lazy.USE_REFRESH_TOKEN) {
      await this.#maybeDisposeRefreshToken(accountState);
      return this.#getAccessTokenWithSessionToken(accountState, scopes, ttl);
    }

    const requested = this.#normalizeScopes(scopes);
    let refreshToken = await this.#ensureRefreshToken(accountState);

    const missing = requested.filter(s => !refreshToken.scopes.includes(s));
    if (missing.length) {
      refreshToken = await this.#upgradeRefreshTokenScopes(
        accountState,
        missing
      );
    }

    if (!requested.every(s => refreshToken.scopes.includes(s))) {
      log.info(
        "failed to silently exchange refresh token for new scopes, user auth will be required"
      );
      throw new Error(ERROR_FORBIDDEN);
    }

    let result;
    log.info(`asking server for access token for scopes '${requested}'`);
    try {
      result = await this.#fxaClient.accessTokenWithRefreshToken(
        refreshToken.token,
        OAUTH_CLIENT_ID,
        requested,
        ttl
      );
    } catch (err) {
      log.info(
        `failed to obtain an access token with scopes '${requested}' - ${err}`
      );
      throw err;
    }
    log.trace(`successfull access token request for '${requested}'`);
    return {
      token: result.access_token,
      expiresAt: result.expires_in
        ? Math.floor(Date.now() / 1000) + result.expires_in
        : null,
    };
  }

  /**
   * Persists the refresh token obtained by completing an OAuth flow, merging in
   * any scopes a previously-stored refresh token had that the new one lacks.
   *
   * When a re-login is triggered to add a scope, the server issues a refresh
   * token that only covers the newly-requested scopes. To end up with a single
   * refresh token covering everything, we use the session token to create one
   * with all the scopes, then revoke the others. Our device belongs to the
   * session token rather than a refresh token, so revoking a refresh token
   * doesn't need device re-registration.
   *
   * @param {object} accountState: The current AccountState
   * @param {string} refreshToken: The refresh token from the completed flow
   * @param {string} scope: The scopes the flow granted, space separated
   */
  async mergeAndPersistRefreshToken(accountState, refreshToken, scope) {
    if (!refreshToken) {
      log.error(
        "OAuth flow completed without a refresh token; not storing one"
      );
      return;
    }
    if (!lazy.USE_REFRESH_TOKEN) {
      // We don't use the refresh token in this configuration, so be a good
      // citizen and revoke the one the flow just handed us.
      log.debug("not using refresh tokens; revoking the one from the flow");
      try {
        await this.#fxaClient.oauthDestroy(OAUTH_CLIENT_ID, refreshToken);
      } catch (err) {
        log.warn("failed to revoke the flow's refresh token", err);
      }
      return;
    }
    log.trace(
      `mergeAndPersistRefreshToken: new refresh token has scope '${scope}'`
    );
    const newScopes = this.#normalizeScopes(scope);
    await this.#withRefreshTokenLock(accountState, async () => {
      const old = await accountState.getRefreshToken();
      const missingFromNew = old
        ? old.scopes.filter(s => !newScopes.includes(s)).sort()
        : [];
      let toStore = { token: refreshToken, scopes: newScopes };
      if (missingFromNew.length) {
        try {
          log.info(
            `scope-merge missing scopes ${missingFromNew}, creating a merged token`
          );
          toStore = await this.#createRefreshTokenWithSessionToken(
            accountState,
            [...newScopes, ...missingFromNew]
          );
          this.#revokeRefreshToken(refreshToken);
        } catch (err) {
          log.error(
            "scope-merge failed to create a merged token; storing the un-merged token",
            err
          );
        }
      }
      await accountState.setRefreshToken(toStore);
      if (old) {
        this.#revokeRefreshToken(old.token);
      }
    });
  }

  /**
   * Obtain an OAuth access token from the session token (the legacy path).
   *
   * @param {object} accountState: The current AccountState
   * @param {string[]|string} scopes: The requested scopes
   * @param {number} [ttl]: Optional token time-to-live
   * @returns {Promise<{token: string, expiresAt: number|null}>}
   */
  async #getAccessTokenWithSessionToken(accountState, scopes, ttl) {
    const data = await accountState.getUserAccountData(["sessionToken"]);
    if (!data || !data.sessionToken) {
      throw new Error(ERROR_AUTH_ERROR);
    }
    const scopeString = this.#normalizeScopes(scopes).join(" ");
    const result = await this.#fxaClient.accessTokenWithSessionToken(
      data.sessionToken,
      OAUTH_CLIENT_ID,
      scopeString,
      ttl
    );
    return {
      token: result.access_token,
      expiresAt: result.expires_in
        ? Math.floor(Date.now() / 1000) + result.expires_in
        : null,
    };
  }

  /**
   * Revoke and remove any refresh token stored by a previous run with the pref
   * enabled. The local copy is removed even if revocation fails.
   */
  async #maybeDisposeRefreshToken(accountState) {
    const existing = await accountState.getRefreshToken();
    if (!existing || !existing.token) {
      return;
    }
    log.info("disposing of the stored refresh token (pref disabled)");
    await accountState.updateUserAccountData({ refreshToken: null });
    // do the revocation in the background.
    this.#fxaClient.oauthDestroy(OAUTH_CLIENT_ID, existing.token).catch(err => {
      log.warn("failed to revoke the stored refresh token", err);
    });
  }

  /**
   * Returns the stored refresh token, creating one from the session token if we
   * don't have one yet (the migration path). Concurrent callers share a single
   * migration via the account state's refresh-token mutation lock.
   */
  async #ensureRefreshToken(accountState) {
    const existing = await accountState.getRefreshToken();
    if (existing && existing.token) {
      log.trace(
        `ensureRefreshToken: already have one with scopes '${existing.scopes}'`
      );
      return existing;
    }

    log.trace(`ensureRefreshToken: no refresh token, need to migrate`);
    return this.#withRefreshTokenLock(accountState, async () => {
      // A concurrent migration may have completed while we waited for the lock.
      const current = await accountState.getRefreshToken();
      if (current && current.token) {
        return current;
      }
      return this.#migrateToRefreshToken(accountState);
    });
  }

  async #migrateToRefreshToken(accountState) {
    const data = await accountState.getUserAccountData(["sessionToken"]);
    if (!data || !data.sessionToken) {
      // Should be impossible; an auth error starts the normal reauth flow.
      log.error(
        "migration: can't migrate to a refresh token - no session token?"
      );
      throw new Error(ERROR_AUTH_ERROR);
    }
    const scopes = await this.#detectMigrationScopes();
    log.info(`creating new refresh token with scopes ${scopes}`);
    const resp = await this.#fxaClient.createRefreshTokenWithSessionToken(
      data.sessionToken,
      OAUTH_CLIENT_ID,
      scopes
    );
    if (!resp.refresh_token) {
      log.error(
        "refresh token response worked but there's no refresh token in the response"
      );
      throw new Error(ERROR_UNKNOWN);
    }
    await accountState.setRefreshToken({
      token: resp.refresh_token,
      scopes: this.#normalizeScopes(resp.scope),
    });
    log.info("successfully created new refresh token");
    return await accountState.getRefreshToken();
  }

  /**
   * Creates a refresh token for `scopes` using the session token, to merge the
   * scopes of an OAuth flow's refresh token with those of the one we hold.
   *
   * We'd prefer to exchange the flow's token for the merged scopes via
   * `exchangeRefreshTokenForScope`, as we do when upgrading for an access
   * token, but the server can't grant some scopes, such as Sync's, by exchange.
   * So, like application-services, we use the session token instead, and the
   * caller revokes the tokens this one replaces.
   *
   * @returns {Promise<{token: string, scopes: string[]}>}
   */
  async #createRefreshTokenWithSessionToken(accountState, scopes) {
    const data = await accountState.getUserAccountData(["sessionToken"]);
    if (!data?.sessionToken) {
      throw new Error(ERROR_AUTH_ERROR);
    }
    const resp = await this.#fxaClient.createRefreshTokenWithSessionToken(
      data.sessionToken,
      OAUTH_CLIENT_ID,
      this.#normalizeScopes(scopes)
    );
    if (!resp.refresh_token) {
      log.error("created a refresh token but there's none in the response");
      throw new Error(ERROR_UNKNOWN);
    }
    return {
      token: resp.refresh_token,
      scopes: this.#normalizeScopes(resp.scope),
    };
  }

  // Revokes a refresh token we no longer hold, in the background.
  #revokeRefreshToken(token) {
    this.#fxaClient.oauthDestroy(OAUTH_CLIENT_ID, token).catch(err => {
      log.warn("failed to revoke a replaced refresh token", err);
    });
  }

  /**
   * Returns the scopes the migrated refresh token should request. Each service
   * inspects a local signal (typically a preference) to decide whether it might
   * ever ask for its scopes, and if so contributes every scope it needs. We check
   * if a service/feature has been *used* here. Services not deteted as being
   * used will be forced to attempt a token exchange (so server might silently grant it)
   * or the user being asked to authorize.
   *
   * @returns {Promise<string[]>} the normalized scopes to request.
   */
  async #detectMigrationScopes() {
    let scopes = new Set(scopesForBrowser());
    const detected = service => {
      log.info(`migration: requesting scopes for service '${service}'`);
      scopes = scopes.union(new Set(scopesForService(service)));
    };
    // sync is requested if we have the keys, regardless of whether it's currently enabled.
    if (await this.#fxaKeys.hasKeysForScope(SCOPE_APP_SYNC)) {
      detected("sync");
    }
    // 3 services the user opts into - smartwindow, relay and vpn.
    if (
      Services.prefs.getIntPref("browser.smartwindow.tos.consentTime", 0) != 0
    ) {
      detected("smartwindow");
    }
    if (
      Services.prefs.getStringPref(
        "signon.firefoxRelay.feature",
        "available"
      ) === "enabled"
    ) {
      detected("relay");
    }
    if (
      Services.prefs.getStringPref("browser.ipProtection.entitlementCache", "")
    ) {
      detected("vpn");
    }
    // old 'monitor' integration, last used about 2023 or so, isn't migrated.
    // todo: new monitor integration might land before this and need migration?
    return this.#normalizeScopes([...scopes]);
  }

  /**
   * Upgrades the stored refresh token to cover additional scopes via token
   * exchange. Returns the (possibly upgraded) refresh token.
   */
  async #upgradeRefreshTokenScopes(accountState, missing) {
    return this.#withRefreshTokenLock(accountState, async () => {
      const current = await accountState.getRefreshToken();
      // Another upgrade may have added some of these while we waited.
      const stillMissing = this.#normalizeScopes(missing).filter(
        s => !current.scopes.includes(s)
      );
      if (!stillMissing.length) {
        // Unlikely, and if it wasn't a race something odd has happened.
        log.info("upgradeRefreshTokenScopes - already have all the scopes");
        return current;
      }
      let resp;
      try {
        log.info(
          `upgradeRefreshTokenScopes - trying exchange to get '${stillMissing}' scopes`
        );
        resp = await this.#fxaClient.exchangeRefreshTokenForScope(
          current.token,
          stillMissing
        );
      } catch (err) {
        // Declined for these scopes (403) or for our client ID (400/111);
        // either way the caller must run an interactive OAuth flow.
        if (err?.code == 403 || (err?.code == 400 && err?.errno == 111)) {
          log.info(
            `FORBIDDEN response attempting exchange to get scopes '${stillMissing}'`
          );
          throw new Error(ERROR_FORBIDDEN);
        }
        log.info(
          `upgradeRefreshTokenScopes - exchange attempting to get scopes '${stillMissing}' failed`,
          err
        );
        throw err;
      }
      if (resp.refresh_token) {
        await accountState.setRefreshToken({
          token: resp.refresh_token,
          scopes: this.#normalizeScopes(resp.scope),
        });
        log.info(
          `upgradeRefreshTokenScopes - got a new token with scopes '${resp.scope}'`
        );
        return await accountState.getRefreshToken();
      }
      log.error("token exchange succeeded but returned no refresh token");
      return current;
    });
  }

  // Serializes refresh-token mutations (migration, scope upgrades and merges)
  // per account state so they can't race; a failure doesn't poison later ones.
  // Rules:
  //  - Readers don't take the lock, so may use a stale token. That only fails
  //    that request, as checkAccountStatus re-checks the current token.
  //  - Mutations must re-read the token inside the lock, never using one
  //    obtained outside the lock.
  //  - Remove the local token before revoking it on the server.
  #withRefreshTokenLock(accountState, fn) {
    const prev = accountState._refreshTokenOp || Promise.resolve();
    const result = prev.then(
      () => fn(),
      () => fn()
    );
    accountState._refreshTokenOp = result.then(
      () => {},
      () => {}
    );
    return result;
  }

  // Normalizes scopes (accepting a space-separated string or an array) to a
  // sorted, de-duplicated, lower-cased array.
  #normalizeScopes(scopes) {
    const arr = typeof scopes === "string" ? scopes.split(/\s+/) : scopes;
    const set = new Set(arr.filter(Boolean).map(s => s.toLowerCase()));
    return [...set].sort();
  }
}
