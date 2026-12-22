/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const { SiteDataTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/SiteDataTestUtils.sys.mjs"
);
const { PermissionTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/PermissionTestUtils.sys.mjs"
);

const oneHour = 3600000000;

add_task(async function sanitizeWithExceptionsOnShutdown() {
  info(
    "Test that cookies that are marked as allowed from the user do not get \
    cleared when cleaning on shutdown is done"
  );

  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.sanitizer.loglevel", "All"],
      ["privacy.sanitize.sanitizeOnShutdown", true],
    ],
  });

  // Clean up before start
  await new Promise(resolve => {
    Services.clearData.deleteData(Ci.nsIClearDataService.CLEAR_ALL, resolve);
  });

  let originALLOW = "https://mozilla.org";
  PermissionTestUtils.add(
    originALLOW,
    "persist-data-on-shutdown",
    Services.perms.ALLOW_ACTION
  );

  let originDENY = "https://example123.com";
  PermissionTestUtils.add(
    originDENY,
    "cookie",
    Ci.nsICookiePermission.ACCESS_DENY
  );

  SiteDataTestUtils.addToCookies({ origin: originALLOW });
  ok(
    SiteDataTestUtils.hasCookies(originALLOW),
    "We have cookies for " + originALLOW
  );

  SiteDataTestUtils.addToCookies({ origin: originDENY });
  ok(
    SiteDataTestUtils.hasCookies(originDENY),
    "We have cookies for " + originDENY
  );

  await Sanitizer.runSanitizeOnShutdown();

  ok(
    SiteDataTestUtils.hasCookies(originALLOW),
    "We should have cookies for " + originALLOW
  );

  ok(
    !SiteDataTestUtils.hasCookies(originDENY),
    "We should not have cookies for " + originDENY
  );
});

add_task(async function sanitizeNoExceptionsInTimeRange() {
  info(
    "Test that no exceptions are made when not clearing on shutdown, e.g. clearing within a range"
  );

  // Clean up before start
  await new Promise(resolve => {
    Services.clearData.deleteData(Ci.nsIClearDataService.CLEAR_ALL, resolve);
  });

  let originALLOW = "https://mozilla.org";
  PermissionTestUtils.add(
    originALLOW,
    "cookie",
    Ci.nsICookiePermission.ACCESS_ALLOW
  );

  let originDENY = "https://bar123.com";
  PermissionTestUtils.add(
    originDENY,
    "cookie",
    Ci.nsICookiePermission.ACCESS_DENY
  );

  SiteDataTestUtils.addToCookies({ origin: originALLOW });
  ok(
    SiteDataTestUtils.hasCookies(originALLOW),
    "We have cookies for " + originALLOW
  );

  SiteDataTestUtils.addToCookies({ origin: originDENY });
  ok(
    SiteDataTestUtils.hasCookies(originDENY),
    "We have cookies for " + originDENY
  );

  let to = Date.now() * 1000;
  let from = to - oneHour;
  await Sanitizer.sanitize(["cookies"], { range: [from, to] });

  ok(
    !SiteDataTestUtils.hasCookies(originALLOW),
    "We should not have cookies for " + originALLOW
  );

  ok(
    !SiteDataTestUtils.hasCookies(originDENY),
    "We should not have cookies for " + originDENY
  );
});

add_task(async function sanitizeWithExceptionsOnStartup() {
  info(
    "Test that cookies that are marked as allowed from the user do not get \
    cleared when cleaning on startup is done, for example after a crash"
  );

  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.sanitizer.loglevel", "All"],
      ["privacy.sanitize.sanitizeOnShutdown", true],
    ],
  });

  // Clean up before start
  await new Promise(resolve => {
    Services.clearData.deleteData(Ci.nsIClearDataService.CLEAR_ALL, resolve);
  });

  let originALLOW = "https://mozilla.org";
  PermissionTestUtils.add(
    originALLOW,
    "persist-data-on-shutdown",
    Services.perms.ALLOW_ACTION
  );

  let originDENY = "https://example123.com";
  PermissionTestUtils.add(
    originDENY,
    "cookie",
    Ci.nsICookiePermission.ACCESS_DENY
  );

  SiteDataTestUtils.addToCookies({ origin: originALLOW });
  ok(
    SiteDataTestUtils.hasCookies(originALLOW),
    "We have cookies for " + originALLOW
  );

  SiteDataTestUtils.addToCookies({ origin: originDENY });
  ok(
    SiteDataTestUtils.hasCookies(originDENY),
    "We have cookies for " + originDENY
  );

  let pendingSanitizations = [
    {
      id: "shutdown",
      itemsToClear: ["cookies"],
      options: {},
    },
  ];
  Services.prefs.setBoolPref(Sanitizer.PREF_SANITIZE_ON_SHUTDOWN, true);
  Services.prefs.setStringPref(
    Sanitizer.PREF_PENDING_SANITIZATIONS,
    JSON.stringify(pendingSanitizations)
  );

  await Sanitizer.onStartup();

  ok(
    SiteDataTestUtils.hasCookies(originALLOW),
    "We should have cookies for " + originALLOW
  );

  ok(
    !SiteDataTestUtils.hasCookies(originDENY),
    "We should not have cookies for " + originDENY
  );
});

add_task(async function sanitizeWithSessionExceptionsOnShutdown() {
  info(
    "Test that a persist-data-on-shutdown DENY origin is cleared when sanitizeOnShutdown is false"
  );

  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.sanitizer.loglevel", "All"],
      ["privacy.sanitize.sanitizeOnShutdown", false],
    ],
  });

  // Clean up before start
  await new Promise(resolve => {
    Services.clearData.deleteData(Ci.nsIClearDataService.CLEAR_ALL, resolve);
  });

  let originAllowSession = "https://mozilla.org";
  PermissionTestUtils.add(
    originAllowSession,
    "persist-data-on-shutdown",
    Services.perms.DENY_ACTION
  );

  SiteDataTestUtils.addToCookies({ origin: originAllowSession });
  ok(
    SiteDataTestUtils.hasCookies(originAllowSession),
    "We have cookies for " + originAllowSession
  );

  await Sanitizer.runSanitizeOnShutdown();

  ok(
    !SiteDataTestUtils.hasCookies(originAllowSession),
    "We should not have cookies for " + originAllowSession
  );
});

add_task(async function sanitizeWithManySessionExceptionsOnShutdown() {
  info(
    "Test that lots of persist-data-on-shutdown DENY origins are cleared when sanitizeOnShutdown is false"
  );

  await SpecialPowers.pushPrefEnv({
    set: [
      ["privacy.sanitize.sanitizeOnShutdown", false],
      ["dom.quotaManager.backgroundTask.enabled", true],
    ],
  });

  // Clean up before start
  await new Promise(resolve => {
    Services.clearData.deleteData(Ci.nsIClearDataService.CLEAR_ALL, resolve);
  });

  info("Setting cookies");

  const origins = new Array(300)
    .fill(0)
    .map((v, i) => `https://mozilla${i}.org`);

  // EXPIRE_SESSION keeps these permissions out of permissions.sqlite: the
  // sanitizer ignores the expire type, and 300 separate database writes delay
  // every later clearData call waiting for the permission manager's thread.
  for (const origin of origins) {
    PermissionTestUtils.add(
      origin,
      "persist-data-on-shutdown",
      Services.perms.DENY_ACTION,
      Services.perms.EXPIRE_SESSION
    );
    SiteDataTestUtils.addToCookies({ origin });
  }

  ok(
    origins.every(origin => SiteDataTestUtils.hasCookies(origin)),
    "All origins have cookies"
  );

  info("Running sanitization");

  await Sanitizer.runSanitizeOnShutdown();

  ok(
    origins.every(origin => !SiteDataTestUtils.hasCookies(origin)),
    "All origins lost cookies"
  );
});

// Bug 2065902: clearing on shutdown moved from cookie SESSION to
// persist-data-on-shutdown DENY. A leftover cookie SESSION permission no longer
// overrides a persist-data-on-shutdown ALLOW.
add_task(async function cookieSessionIgnoredWithAllowExceptionOnShutdown() {
  info(
    "Cookie SESSION does not override persist-data-on-shutdown ALLOW when sanitizeOnShutdown is true"
  );

  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.sanitizer.loglevel", "All"],
      ["privacy.sanitize.sanitizeOnShutdown", true],
    ],
  });

  await new Promise(resolve => {
    Services.clearData.deleteData(Ci.nsIClearDataService.CLEAR_ALL, resolve);
  });

  let origin = "https://mozilla.org";
  PermissionTestUtils.add(
    origin,
    "cookie",
    Ci.nsICookiePermission.ACCESS_SESSION
  );
  PermissionTestUtils.add(
    origin,
    "persist-data-on-shutdown",
    Services.perms.ALLOW_ACTION
  );

  SiteDataTestUtils.addToCookies({ origin });
  ok(SiteDataTestUtils.hasCookies(origin), "We have cookies for " + origin);

  await Sanitizer.runSanitizeOnShutdown();

  ok(
    SiteDataTestUtils.hasCookies(origin),
    "persist-data-on-shutdown ALLOW keeps cookies for " + origin
  );

  PermissionTestUtils.remove(origin, "cookie");
  PermissionTestUtils.remove(origin, "persist-data-on-shutdown");
});

// A persist-data-on-shutdown DENY on the principal forces clearing even when
// an ALLOW exists on a parent base domain. The permission on the exact
// principal is found first during the ancestor walk.
add_task(async function childDenyWinsOverParentException() {
  info(
    "persist-data-on-shutdown DENY on principal beats an ALLOW on a parent domain"
  );

  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.sanitizer.loglevel", "All"],
      ["privacy.sanitize.sanitizeOnShutdown", true],
    ],
  });

  await new Promise(resolve => {
    Services.clearData.deleteData(Ci.nsIClearDataService.CLEAR_ALL, resolve);
  });

  let parent = "https://mozilla.org";
  let child = "https://sub.mozilla.org";

  PermissionTestUtils.add(
    parent,
    "persist-data-on-shutdown",
    Services.perms.ALLOW_ACTION
  );
  PermissionTestUtils.add(
    child,
    "persist-data-on-shutdown",
    Services.perms.DENY_ACTION
  );

  SiteDataTestUtils.addToCookies({ origin: child });
  ok(SiteDataTestUtils.hasCookies(child), "We have cookies for " + child);

  await Sanitizer.runSanitizeOnShutdown();

  ok(
    !SiteDataTestUtils.hasCookies(child),
    "Child DENY wins over parent exception; cookies cleared for " + child
  );

  PermissionTestUtils.remove(parent, "persist-data-on-shutdown");
  PermissionTestUtils.remove(child, "persist-data-on-shutdown");
});

// An exception on a parent base domain protects subdomain data via the
// permission manager's built-in ancestor walk in testPermissionFromPrincipal.
// This is the natural user flow: type "example.com" in Manage Exceptions and
// expect "www.example.com" data to be preserved.
add_task(async function parentExceptionProtectsSubdomainData() {
  info("Exception on parent base domain protects subdomain data");

  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.sanitizer.loglevel", "All"],
      ["privacy.sanitize.sanitizeOnShutdown", true],
    ],
  });

  await new Promise(resolve => {
    Services.clearData.deleteData(Ci.nsIClearDataService.CLEAR_ALL, resolve);
  });

  let parent = "https://mozilla.org";
  let child = "https://www.mozilla.org";

  PermissionTestUtils.add(
    parent,
    "persist-data-on-shutdown",
    Services.perms.ALLOW_ACTION
  );

  SiteDataTestUtils.addToCookies({ origin: child });
  ok(SiteDataTestUtils.hasCookies(child), "We have cookies for " + child);

  await Sanitizer.runSanitizeOnShutdown();

  ok(
    SiteDataTestUtils.hasCookies(child),
    "Parent exception preserves subdomain cookies for " + child
  );

  PermissionTestUtils.remove(parent, "persist-data-on-shutdown");
});

add_task(async function shutdownExceptionIsPerCookieJar() {
  info(
    "Shutdown exception for mozilla.org covers its cookie jar but not mozilla.org data in other cookie jars"
  );

  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.sanitizer.loglevel", "All"],
      ["privacy.sanitize.sanitizeOnShutdown", true],
    ],
  });

  await new Promise(resolve => {
    Services.clearData.deleteData(Ci.nsIClearDataService.CLEAR_ALL, resolve);
  });

  PermissionTestUtils.add(
    "https://sub.mozilla.org",
    "persist-data-on-shutdown",
    Services.perms.ALLOW_ACTION
  );

  // 1. first party cookie in mozilla.org cookie jar
  SiteDataTestUtils.addToCookies({
    host: "sub.mozilla.org",
    originAttributes: {},
    name: "first_party",
  });
  // 2. third-party cookie in mozilla.org cookie jar.
  SiteDataTestUtils.addToCookies({
    host: "example.com",
    originAttributes: { partitionKey: "(https,mozilla.org)" },
    name: "in_moz_partition",
  });
  // 3. first party cookie in mozilla.org cookie jar on a different subdomain
  SiteDataTestUtils.addToCookies({
    host: "alt.mozilla.org",
    originAttributes: {},
    name: "first_party",
  });
  // 4. mozilla.org as a third party under example.com's (not in mozilla.org cookie jar)
  SiteDataTestUtils.addToCookies({
    host: "sub.mozilla.org",
    originAttributes: { partitionKey: "(https,example.com)" },
    name: "moz_in_example_partition",
  });
  // 5. Unrelated first-party example.com with no exception.
  SiteDataTestUtils.addToCookies({
    host: "example.com",
    originAttributes: {},
    name: "unrelated_first_party",
  });

  await Sanitizer.runSanitizeOnShutdown();

  ok(
    SiteDataTestUtils.hasCookies("https://sub.mozilla.org"),
    "sub.mozilla.org first-party preserved (exception covers own jar)"
  );
  ok(
    SiteDataTestUtils.hasCookies("https://example.com", null, {
      partitionKey: "(https,mozilla.org)",
    }),
    "example.com in mozilla.org partition preserved (inside excepted jar)"
  );
  ok(
    !SiteDataTestUtils.hasCookies("https://alt.mozilla.org"),
    "alt.mozilla.org first-party removed (exception only specific to origin within jar)"
  );
  ok(
    !SiteDataTestUtils.hasCookies("https://mozilla.org", null, {
      partitionKey: "(https,example.com)",
    }),
    "mozilla.org in example.com partition cleared (not mozilla.org's jar)"
  );
  ok(
    !SiteDataTestUtils.hasCookies("https://example.com"),
    "example.com first-party cleared (no exception)"
  );

  PermissionTestUtils.remove(
    "https://sub.mozilla.org",
    "persist-data-on-shutdown"
  );
});

// With privacy.sanitize.sanitizeOnShutdown=false, the user can still mark
// individual sites to be cleared on shutdown via persist-data-on-shutdown DENY.
// Those sites must be cleared on shutdown; all other sites must be preserved
// because the user has not opted into general clear-on-shutdown.
add_task(
  async function sessionOnlyCookiesClearedWithoutGeneralSanitizeOnShutdown() {
    info(
      "Off-pref + DENY on one site only clears that site, leaves others alone"
    );

    await SpecialPowers.pushPrefEnv({
      set: [
        ["browser.sanitizer.loglevel", "All"],
        ["privacy.sanitize.sanitizeOnShutdown", false],
      ],
    });

    await new Promise(resolve => {
      Services.clearData.deleteData(Ci.nsIClearDataService.CLEAR_ALL, resolve);
    });

    let sessionOrigin = "https://mozilla.org";
    let preservedOrigin = "https://example.com";

    PermissionTestUtils.add(
      sessionOrigin,
      "persist-data-on-shutdown",
      Services.perms.DENY_ACTION
    );

    SiteDataTestUtils.addToCookies({ origin: sessionOrigin });
    SiteDataTestUtils.addToCookies({ origin: preservedOrigin });

    await Sanitizer.runSanitizeOnShutdown();

    ok(
      !SiteDataTestUtils.hasCookies(sessionOrigin),
      "DENY origin is cleared even without general sanitizeOnShutdown"
    );
    ok(
      SiteDataTestUtils.hasCookies(preservedOrigin),
      "Untagged origin is preserved when general sanitizeOnShutdown is off"
    );

    PermissionTestUtils.remove(sessionOrigin, "persist-data-on-shutdown");
  }
);

add_task(async function shutdownExceptionAppliesToAllContainers() {
  info(
    "Exception on a parent domain protects subdomain data in every container, even with permission isolation by container"
  );

  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.sanitizer.loglevel", "All"],
      ["privacy.sanitize.sanitizeOnShutdown", true],
      ["permissions.isolateBy.userContext", true],
    ],
  });

  for (let exceptionUserContextId of [0, 1]) {
    await new Promise(resolve => {
      Services.clearData.deleteData(Ci.nsIClearDataService.CLEAR_ALL, resolve);
    });

    let exceptionPrincipal =
      Services.scriptSecurityManager.createContentPrincipal(
        Services.io.newURI("https://mozilla.org"),
        { userContextId: exceptionUserContextId }
      );
    Services.perms.addFromPrincipal(
      exceptionPrincipal,
      "persist-data-on-shutdown",
      Services.perms.ALLOW_ACTION
    );

    for (let userContextId of [0, 1, 2]) {
      for (let host of ["mozilla.org", "www.mozilla.org", "example.com"]) {
        SiteDataTestUtils.addToCookies({
          host,
          originAttributes: { userContextId },
        });
      }
    }

    await Sanitizer.runSanitizeOnShutdown();

    for (let userContextId of [0, 1, 2]) {
      for (let host of ["mozilla.org", "www.mozilla.org"]) {
        ok(
          SiteDataTestUtils.hasCookies(`https://${host}`, null, {
            userContextId,
          }),
          `Exception set in container ${exceptionUserContextId} preserves ${host} cookies in container ${userContextId}`
        );
      }
      ok(
        !SiteDataTestUtils.hasCookies("https://example.com", null, {
          userContextId,
        }),
        `example.com cookies cleared in container ${userContextId}`
      );
    }

    Services.perms.removeFromPrincipal(
      exceptionPrincipal,
      "persist-data-on-shutdown"
    );
  }

  await SpecialPowers.popPrefEnv();
});

add_task(async function shutdownExceptionWithoutContainerIsolation() {
  info(
    "Without permission isolation by container, an exception protects the data of every container"
  );

  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.sanitizer.loglevel", "All"],
      ["privacy.sanitize.sanitizeOnShutdown", true],
      ["permissions.isolateBy.userContext", false],
    ],
  });

  await new Promise(resolve => {
    Services.clearData.deleteData(Ci.nsIClearDataService.CLEAR_ALL, resolve);
  });

  let exceptionPrincipal =
    Services.scriptSecurityManager.createContentPrincipal(
      Services.io.newURI("https://mozilla.org"),
      { userContextId: 1 }
    );
  Services.perms.addFromPrincipal(
    exceptionPrincipal,
    "persist-data-on-shutdown",
    Services.perms.ALLOW_ACTION
  );

  for (let userContextId of [0, 1, 2]) {
    for (let host of ["www.mozilla.org", "example.com"]) {
      SiteDataTestUtils.addToCookies({
        host,
        originAttributes: { userContextId },
      });
    }
  }

  await Sanitizer.runSanitizeOnShutdown();

  for (let userContextId of [0, 1, 2]) {
    ok(
      SiteDataTestUtils.hasCookies("https://www.mozilla.org", null, {
        userContextId,
      }),
      `www.mozilla.org cookies preserved in container ${userContextId}`
    );
    ok(
      !SiteDataTestUtils.hasCookies("https://example.com", null, {
        userContextId,
      }),
      `example.com cookies cleared in container ${userContextId}`
    );
  }

  Services.perms.removeFromPrincipal(
    exceptionPrincipal,
    "persist-data-on-shutdown"
  );
  await SpecialPowers.popPrefEnv();
});

add_task(async function sanitizeWithBlockExceptionWhenCookiesNotCleared() {
  info(
    "Test that a persist-data-on-shutdown BLOCK origin is cleared when sanitizeOnShutdown is true but cookies and site data are not cleared by default"
  );

  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.sanitizer.loglevel", "All"],
      ["privacy.sanitize.sanitizeOnShutdown", true],
      ["privacy.clearOnShutdown_v2.cookiesAndStorage", false],
      ["privacy.clearOnShutdown_v2.cache", false],
      ["privacy.clearOnShutdown_v2.browsingHistoryAndDownloads", true],
    ],
  });

  // Clean up before start
  await new Promise(resolve => {
    Services.clearData.deleteData(Ci.nsIClearDataService.CLEAR_ALL, resolve);
  });

  let originBlock = "https://mozilla.org";
  let originOther = "https://example123.com";
  PermissionTestUtils.add(
    originBlock,
    "persist-data-on-shutdown",
    Services.perms.DENY_ACTION
  );

  SiteDataTestUtils.addToCookies({ origin: originBlock });
  SiteDataTestUtils.addToCookies({ origin: originOther });

  await Sanitizer.runSanitizeOnShutdown();

  ok(
    !SiteDataTestUtils.hasCookies(originBlock),
    "We should not have cookies for " + originBlock
  );
  ok(
    SiteDataTestUtils.hasCookies(originOther),
    "We should still have cookies for " + originOther
  );

  PermissionTestUtils.remove(originBlock, "persist-data-on-shutdown");
});
