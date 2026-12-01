/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Bug 2065902: when the data version moves to 186, cookie "Allow for Session"
 * (ACCESS_SESSION) permissions are moved to persist-data-on-shutdown DENY,
 * which clears the site's data on shutdown. The cookie permission is removed.
 * Cookie ALLOW and DENY permissions are not migrated.
 */

"use strict";

const SESSION_ORIGIN = "https://www.example.org";
const ALLOW_ORIGIN = "https://www.mozilla.org";
const DENY_ORIGIN = "https://www.google.com";

function principalFromOrigin(origin) {
  return Services.scriptSecurityManager.createContentPrincipalFromOrigin(
    origin
  );
}

function addCookiePerm(origin, capability, expireType, expireTime) {
  Services.perms.addFromPrincipal(
    principalFromOrigin(origin),
    "cookie",
    capability,
    expireType,
    expireTime
  );
}

function getCookiePerm(origin) {
  return Services.perms.testPermissionFromPrincipal(
    principalFromOrigin(origin),
    "cookie"
  );
}

function getPersistPerm(origin) {
  return Services.perms.testPermissionFromPrincipal(
    principalFromOrigin(origin),
    "persist-data-on-shutdown"
  );
}

add_task(async function test_migrateCookieSessionToPersistDataOnShutdown() {
  const { ProfileDataUpgrader } = ChromeUtils.importESModule(
    "moz-src:///browser/components/ProfileDataUpgrader.sys.mjs"
  );

  registerCleanupFunction(() => {
    Services.perms.removeAll();
  });

  addCookiePerm(SESSION_ORIGIN, Ci.nsICookiePermission.ACCESS_SESSION);
  addCookiePerm(ALLOW_ORIGIN, Ci.nsICookiePermission.ACCESS_ALLOW);
  addCookiePerm(DENY_ORIGIN, Ci.nsICookiePermission.ACCESS_DENY);

  Assert.equal(
    Services.perms.getAllByTypes(["cookie"]).length,
    3,
    "Three cookie permissions are set up"
  );
  Assert.equal(
    Services.perms.getAllByTypes(["persist-data-on-shutdown"]).length,
    0,
    "No persist-data-on-shutdown permissions yet"
  );

  ProfileDataUpgrader.upgrade(185, 186);

  Assert.equal(
    getPersistPerm(SESSION_ORIGIN),
    Services.perms.DENY_ACTION,
    "SESSION cookie origin gets a persist-data-on-shutdown DENY permission"
  );
  Assert.equal(
    getCookiePerm(SESSION_ORIGIN),
    Services.perms.UNKNOWN_ACTION,
    "SESSION cookie permission is removed"
  );

  Assert.equal(
    getCookiePerm(ALLOW_ORIGIN),
    Ci.nsICookiePermission.ACCESS_ALLOW,
    "ALLOW cookie permission is untouched"
  );
  Assert.equal(
    getPersistPerm(ALLOW_ORIGIN),
    Services.perms.UNKNOWN_ACTION,
    "ALLOW cookie origin is not migrated"
  );
  Assert.equal(
    getCookiePerm(DENY_ORIGIN),
    Ci.nsICookiePermission.ACCESS_DENY,
    "DENY cookie permission is untouched"
  );
  Assert.equal(
    getPersistPerm(DENY_ORIGIN),
    Services.perms.UNKNOWN_ACTION,
    "DENY cookie origin is not migrated"
  );

  Assert.equal(
    Services.perms.getAllByTypes(["persist-data-on-shutdown"]).length,
    1,
    "Exactly one persist-data-on-shutdown permission was added"
  );
});

add_task(async function test_expiringAndPolicySessionPermsAreNotMigrated() {
  // Only durable, user-set permissions are migrated. Permissions that expire
  // or are re-applied from an enterprise policy on every startup are left
  // alone.
  const { ProfileDataUpgrader } = ChromeUtils.importESModule(
    "moz-src:///browser/components/ProfileDataUpgrader.sys.mjs"
  );

  Services.perms.removeAll();

  const SESSION_EXPIRE_ORIGIN = "https://session.example.com";
  const TIME_EXPIRE_ORIGIN = "https://timed.example.com";
  const POLICY_ORIGIN = "https://policy.example.com";

  addCookiePerm(
    SESSION_EXPIRE_ORIGIN,
    Ci.nsICookiePermission.ACCESS_SESSION,
    Services.perms.EXPIRE_SESSION
  );
  addCookiePerm(
    TIME_EXPIRE_ORIGIN,
    Ci.nsICookiePermission.ACCESS_SESSION,
    Services.perms.EXPIRE_TIME,
    Date.now() + 24 * 60 * 60 * 1000
  );
  addCookiePerm(
    POLICY_ORIGIN,
    Ci.nsICookiePermission.ACCESS_SESSION,
    Services.perms.EXPIRE_POLICY
  );

  Assert.equal(
    Services.perms.getAllByTypes(["cookie"]).length,
    3,
    "Three expiring or policy-set cookie permissions are set up"
  );

  ProfileDataUpgrader.upgrade(185, 186);

  for (let origin of [
    SESSION_EXPIRE_ORIGIN,
    TIME_EXPIRE_ORIGIN,
    POLICY_ORIGIN,
  ]) {
    Assert.equal(
      getPersistPerm(origin),
      Services.perms.UNKNOWN_ACTION,
      `${origin} is not migrated`
    );
    Assert.equal(
      getCookiePerm(origin),
      Ci.nsICookiePermission.ACCESS_SESSION,
      `${origin} keeps its cookie permission`
    );
  }
  Assert.equal(
    Services.perms.getAllByTypes(["persist-data-on-shutdown"]).length,
    0,
    "No persist-data-on-shutdown permissions were added"
  );

  Services.perms.removeAll();
});

add_task(async function test_runningTwiceIsIdempotent() {
  const { ProfileDataUpgrader } = ChromeUtils.importESModule(
    "moz-src:///browser/components/ProfileDataUpgrader.sys.mjs"
  );

  Services.perms.removeAll();
  addCookiePerm(SESSION_ORIGIN, Ci.nsICookiePermission.ACCESS_SESSION);

  ProfileDataUpgrader.upgrade(185, 186);
  ProfileDataUpgrader.upgrade(185, 186);

  Assert.equal(
    Services.perms.getAllByTypes(["persist-data-on-shutdown"]).length,
    1,
    "Re-running the migration does not add duplicates"
  );
  Assert.equal(
    getPersistPerm(SESSION_ORIGIN),
    Services.perms.DENY_ACTION,
    "The migrated permission is still DENY"
  );

  Services.perms.removeAll();
});
