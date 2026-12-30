/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * The canvas permission and the per-site overrides, including grants and
 * revocations while the page is open.
 */

/* import-globals-from head.js */
/* import-globals-from canvas_suites.js */

"use strict";

Services.scriptloader.loadSubScript(CANVAS_ROOT + "canvas_suites.js", this);

requestLongerTimeout(6);

const PERMISSION_FAMILIES = ["2d-readback", "encode"];
const PERMISSION_GLOBALS = ["window", "dedicated-worker"];
const PERMISSION_CONFIGS = ["efficient", "randomization"];
const TOP_ORIGIN = "https://example.com";
const FRAME_ORIGIN = "https://test1.example.com";

function canvasPermission(origin, allow) {
  return [{ type: "canvas", allow, context: origin }];
}

// How each permission state is set up and undone, and which document the
// cases run in.
const PERMISSION_STATES = {
  "allow-top-level": {
    push: () =>
      SpecialPowers.pushPermissions(canvasPermission(TOP_ORIGIN, true)),
    pop: () => SpecialPowers.popPermissions(),
  },
  "allow-frame-only": {
    document: "same-site-frame",
    push: () =>
      SpecialPowers.pushPermissions(canvasPermission(FRAME_ORIGIN, true)),
    pop: () => SpecialPowers.popPermissions(),
  },
  deny: {
    push: () =>
      SpecialPowers.pushPermissions(
        canvasPermission(TOP_ORIGIN, Ci.nsIPermissionManager.DENY_ACTION)
      ),
    pop: () => SpecialPowers.popPermissions(),
  },
  "granular-override": {
    push: () => pushGranularOverride("-EfficientCanvasRandomization"),
    pop: () => popGranularOverride(),
  },
  "remote-override": {
    push: () => pushRemoteOverride("-EfficientCanvasRandomization"),
    pop: () => popRemoteOverride(),
  },
};

/**
 * The document the cases of a permission state run in: the top-level host
 * page, or a same-site frame in it.
 */
async function documentFor(host, document) {
  if (document == "same-site-frame") {
    return addHostFrame(host, FRAME_ORIGIN);
  }
  return host;
}

for (const [permission, state] of Object.entries(PERMISSION_STATES)) {
  add_task(async function test_permission_state() {
    info(`Permission state: ${permission}`);
    const docKind = state.document || "top-level";
    for (const config of PERMISSION_CONFIGS) {
      const cases = representativeCases(
        PERMISSION_FAMILIES,
        PERMISSION_GLOBALS,
        {
          config,
          permission,
          document: docKind,
        }
      );
      const originals = await collectOriginals(cases);
      await pushCanvasConfig(config);
      await state.push();
      const host = await openHostAt(TOP_ORIGIN);
      try {
        const target = await documentFor(host, docKind);
        await checkCasesAt(
          target.browsingContext,
          cases,
          originals,
          target.base
        );
      } finally {
        await host.close();
        await state.pop();
        await SpecialPowers.popPrefEnv();
      }
    }
  });
}

/**
 * Runs cases in an open page before and after a permission change, without
 * reloading.
 */
async function checkAcrossChange({
  initially,
  change,
  permissionAfter,
  timing,
}) {
  for (const config of PERMISSION_CONFIGS) {
    const before = representativeCases(
      PERMISSION_FAMILIES,
      PERMISSION_GLOBALS,
      {
        config,
        permission: initially ? "allow-top-level" : "none",
      }
    );
    const after = before.map(c => ({
      ...c,
      permission: permissionAfter,
      timing,
    }));
    const originals = await collectOriginals(before);
    await pushCanvasConfig(config);
    if (initially) {
      await SpecialPowers.pushPermissions(canvasPermission(TOP_ORIGIN, true));
    }
    const host = await openHostAt(TOP_ORIGIN);
    let granted = initially;
    try {
      await checkCasesAt(host.browsingContext, before, originals);
      granted = await change();
      await checkCasesAt(host.browsingContext, after, originals);
    } finally {
      await host.close();
      if (granted) {
        await SpecialPowers.popPermissions();
      }
      await SpecialPowers.popPrefEnv();
    }
  }
}

add_task(async function test_grant_mid_session() {
  await checkAcrossChange({
    initially: false,
    change: async () => {
      await SpecialPowers.pushPermissions(canvasPermission(TOP_ORIGIN, true));
      return true;
    },
    permissionAfter: "allow-top-level",
    timing: "after-grant",
  });
});

add_task(async function test_revoke_mid_session() {
  await checkAcrossChange({
    initially: true,
    change: async () => {
      await SpecialPowers.popPermissions();
      return false;
    },
    permissionAfter: "none",
    timing: "after-revoke",
  });
});
