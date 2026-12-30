/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Site exemptions from canvas randomization: the
 * privacy.resistFingerprinting.exemptedDomains pref and the ETP allow list
 * (the trackingprotection permissions), on the main thread and in workers, in
 * the documents a page can reach from an exempted or a non-exempt top-level
 * site, and that the ETP allow list does not exempt from full RFP.
 */

/* import-globals-from head.js */
/* import-globals-from canvas_suites.js */
/* import-globals-from head_documents.js */
/* import-globals-from canvas_oracle_placeholder.js */

"use strict";

Services.scriptloader.loadSubScript(CANVAS_ROOT + "canvas_suites.js", this);
Services.scriptloader.loadSubScript(CANVAS_ROOT + "head_documents.js", this);
Services.scriptloader.loadSubScript(
  CANVAS_ROOT + "canvas_oracle_placeholder.js",
  this
);

requestLongerTimeout(10);

const EXEMPT_ORIGIN = "https://example.com";
const SAME_SITE_ORIGIN = "https://test1.example.com";
const CROSS_ORIGIN = "https://example.org";
const EXEMPT_BASE = canvasBaseFor(EXEMPT_ORIGIN);
const EXEMPT_PAGE = EXEMPT_BASE + "file_canvas_host.html";
const EXEMPTED_DOMAINS_PREF = "privacy.resistFingerprinting.exemptedDomains";
const EXEMPTION_CONFIGS = ["efficient", "randomization"];
const EXEMPTION_FAMILIES = ["2d-readback", "encode"];
const WINDOW_AND_WORKER = ["window", "dedicated-worker"];
// Documents with an opaque origin can only start data: workers.
const WINDOW_AND_DATA_WORKER = ["window", "data-worker"];
const PREF = "exempted-domain";
const ETP = "etp-allow-list";

const caseNameWithoutScenario = CanvasDimensions.caseName;
CanvasDimensions.caseName = c =>
  c.scenario
    ? `${caseNameWithoutScenario(c)} / ${c.scenario}`
    : caseNameWithoutScenario(c);

/**
 * Exempts example.com with `kind`, and returns a function undoing it.
 * `domains` is the exempted domains list, `type` the allow list permission.
 */
async function addExemption(
  kind,
  { domains = ["example.com"], mode = "normal", type } = {}
) {
  if (kind == PREF) {
    await SpecialPowers.pushPrefEnv({
      set: [[EXEMPTED_DOMAINS_PREF, domains.join(",")]],
    });
    return () => SpecialPowers.popPrefEnv();
  }
  const permission =
    type ||
    (mode == "private" ? "trackingprotection-pb" : "trackingprotection");
  const principal = Services.scriptSecurityManager.createContentPrincipal(
    Services.io.newURI(EXEMPT_ORIGIN),
    permission.endsWith("-pb") ? { privateBrowsingId: 1 } : {}
  );
  Services.perms.addFromPrincipal(
    principal,
    permission,
    Services.perms.ALLOW_ACTION
  );
  return async () => Services.perms.removeFromPrincipal(principal, permission);
}

async function pushFullRFP() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["privacy.resistFingerprinting", true],
      ["privacy.resistFingerprinting.pbmode", true],
      ["privacy.fingerprintingProtection", false],
      ["privacy.fingerprintingProtection.pbmode", false],
    ],
  });
}

// Runs cases of one global in a document, injecting the case library if the
// document did not load it.
async function runGroupAt(browsingContext, cases, base) {
  const source = (await canvasLibrarySource()) + EXPOSE_RUNNER;
  const json = await SpecialPowers.spawn(
    browsingContext,
    [JSON.stringify(cases), base, source],
    async (casesJSON, b, librarySource) => {
      if (!content.wrappedJSObject.CanvasCaseRunner) {
        content.eval(librarySource);
      }
      return content.wrappedJSObject.CanvasCaseRunner.runInGlobal(
        Cu.cloneInto(JSON.parse(casesJSON), content),
        b
      );
    }
  );
  return JSON.parse(json);
}

async function runInHost(host, cases) {
  const results = new Array(cases.length);
  const indexed = cases.map((c, i) => ({ c, i }));
  for (const [, group] of groupBy(indexed, e => e.c.global)) {
    const groupCases = group.map(e => e.c);
    const groupResults = host.runGroup
      ? await host.runGroup(host.browsingContext, groupCases)
      : await runGroupAt(host.browsingContext, groupCases, host.base);
    groupResults.forEach((r, k) => (results[group[k].i] = r));
  }
  return results;
}

// The hosts: each opens a document for the cases of a scenario and returns
// { browsingContext, base, close, runGroup? }, `base` being the directory
// workers load from.

function topLevelAt(origin) {
  return mode => openHostAt(origin, mode);
}

function frameIn(topOrigin, frame, base) {
  return async mode => {
    const host = await openHostAt(topOrigin, mode);
    const browsingContext = await insertFrame(host.browsingContext, frame);
    return { browsingContext, base, close: host.close };
  };
}

function parentScripted(kind) {
  return async mode => ({
    ...(await openHostAt(EXEMPT_ORIGIN, mode)),
    runGroup: parentScriptedRunIn(kind),
  });
}

/**
 * The popup that the top-level host page of `top`, or a frame of it
 * (insertFrame options), opens by evaluating `script`.
 */
function popupFrom({ top = EXEMPT_ORIGIN, opener, script, wantLoad, base }) {
  return async mode => {
    const host = await openHostAt(top, mode);
    let tab;
    try {
      const openerContext = opener
        ? await insertFrame(host.browsingContext, opener)
        : host.browsingContext;
      const newTab = BrowserTestUtils.waitForNewTab(
        host.browser.getTabBrowser(),
        wantLoad,
        true
      );
      await SpecialPowers.spawn(openerContext, [script], s => {
        content.document.notifyUserGestureActivation();
        content.wrappedJSObject.eval(s);
      });
      tab = await newTab;
    } catch (e) {
      await host.close();
      throw e;
    }
    return {
      browsingContext: tab.linkedBrowser.browsingContext,
      base,
      async close() {
        BrowserTestUtils.removeTab(tab);
        await host.close();
      },
    };
  };
}

const CROSS_SITE_FRAME = { attributes: { src: CROSS_SITE_PAGE } };

/**
 * Each scenario is a document reached from an exempted (example.com) or a
 * non-exempt (example.org) top-level page. `exempt[kind]` says whether it
 * is exempt when example.com is exempted with `kind`; scenarios without an
 * entry for a kind don't run with it.
 */
const SCENARIOS = [
  {
    name: "exempted top level",
    document: "top-level",
    globals: [...WINDOW_AND_WORKER, "service-worker"],
    exempt: { [PREF]: true, [ETP]: true },
    open: topLevelAt(EXEMPT_ORIGIN),
  },
  {
    name: "non-exempt top level",
    document: "top-level",
    globals: [...WINDOW_AND_WORKER, "service-worker"],
    exempt: { [PREF]: false, [ETP]: false },
    open: topLevelAt(CROSS_ORIGIN),
  },
  {
    // The exempted domains list names hosts, and the frame's own host is
    // checked; the allow list follows the top-level site.
    name: "same-site frame of an exempted top level",
    document: "same-site-frame",
    globals: WINDOW_AND_WORKER,
    exempt: { [PREF]: false, [ETP]: true },
    open: frameIn(
      EXEMPT_ORIGIN,
      { attributes: { src: SAME_SITE_PAGE } },
      SAME_SITE_BASE
    ),
  },
  {
    name: "cross-site frame of an exempted top level",
    document: "cross-site-frame",
    globals: WINDOW_AND_WORKER,
    exempt: { [PREF]: false, [ETP]: true },
    open: frameIn(EXEMPT_ORIGIN, CROSS_SITE_FRAME, CROSS_SITE_BASE),
  },
  {
    // Exempt because both the frame's host and its partition key (the
    // top-level site) are in the list.
    name: "exempted cross-site frame of an exempted top level",
    document: "cross-site-frame",
    globals: WINDOW_AND_WORKER,
    domains: ["example.com", "example.org"],
    exempt: { [PREF]: true },
    open: frameIn(EXEMPT_ORIGIN, CROSS_SITE_FRAME, CROSS_SITE_BASE),
  },
  {
    name: "exempted site framed by a non-exempt top level",
    document: "cross-site-frame",
    globals: WINDOW_AND_WORKER,
    exempt: { [PREF]: false, [ETP]: false },
    open: frameIn(
      CROSS_ORIGIN,
      { attributes: { src: EXEMPT_PAGE } },
      EXEMPT_BASE
    ),
  },
  {
    name: "initial about:blank frame of an exempted top level",
    document: "initial-about-blank-frame",
    globals: WINDOW_AND_WORKER,
    exempt: { [PREF]: true, [ETP]: true },
    open: parentScripted("initial-about-blank-frame"),
  },
  {
    name: "about:blank popup scripted by an exempted opener",
    document: "about-blank-popup",
    globals: WINDOW_AND_WORKER,
    exempt: { [PREF]: true, [ETP]: true },
    open: parentScripted("about-blank-popup"),
  },
  {
    // The popup is a top-level document of a site that is neither listed nor
    // allow-listed, whatever its opener's frame was.
    name: "popup opened by a cross-site frame of an exempted top level",
    document: "popup-from-cross-site-frame",
    globals: WINDOW_AND_WORKER,
    exempt: { [PREF]: false, [ETP]: false },
    open: popupFrom({
      opener: CROSS_SITE_FRAME,
      script: `window.open(${JSON.stringify(CROSS_SITE_PAGE)})`,
      wantLoad: CROSS_SITE_PAGE,
      base: CROSS_SITE_BASE,
    }),
  },
  {
    name: "blob: popup of an exempted opener",
    document: "blob-popup",
    globals: WINDOW_AND_WORKER,
    exempt: { [PREF]: true, [ETP]: true },
    open: popupFrom({
      script: `window.open(URL.createObjectURL(new Blob([${JSON.stringify(
        EMPTY_HTML
      )}], { type: "text/html" })))`,
      wantLoad: url => url.startsWith("blob:"),
      base: EXEMPT_BASE,
    }),
  },
  {
    name: "data: frame of an exempted top level",
    document: "data-frame",
    globals: WINDOW_AND_DATA_WORKER,
    exempt: { [PREF]: true, [ETP]: true },
    open: frameIn(
      EXEMPT_ORIGIN,
      {
        attributes: {
          src: "data:text/html," + encodeURIComponent(EMPTY_HTML),
        },
      },
      EXEMPT_BASE
    ),
  },
  {
    name: "javascript: URL frame of an exempted top level",
    document: "javascript-url-frame",
    globals: WINDOW_AND_WORKER,
    exempt: { [PREF]: true, [ETP]: true },
    open: frameIn(
      EXEMPT_ORIGIN,
      {
        attributes: {
          src: `javascript:'<!DOCTYPE html><body id="javascript-url"></body>'`,
        },
        bodyId: "javascript-url",
      },
      EXEMPT_BASE
    ),
  },
  {
    name: "srcdoc frame of an exempted top level",
    document: "srcdoc-frame",
    globals: WINDOW_AND_WORKER,
    exempt: { [PREF]: true, [ETP]: true },
    open: frameIn(
      EXEMPT_ORIGIN,
      { attributes: { srcdoc: EMPTY_HTML } },
      EXEMPT_BASE
    ),
  },
  {
    name: "sandboxed frame of an exempted top level",
    document: "sandboxed-frame",
    globals: WINDOW_AND_DATA_WORKER,
    exempt: { [PREF]: true, [ETP]: true },
    open: frameIn(
      EXEMPT_ORIGIN,
      { attributes: { src: EXEMPT_PAGE, sandbox: "allow-scripts" } },
      EXEMPT_BASE
    ),
  },
  {
    name: "windowless document of an exempted top level",
    document: "windowless-createHTMLDocument",
    globals: ["window"],
    exempt: { [PREF]: true, [ETP]: true },
    open: topLevelAt(EXEMPT_ORIGIN),
  },
  {
    // Under RFP a popup keeps the protection of its opener (test (G) of
    // browser/components/resistfingerprinting/test/browser/browser_canvas_popups.js);
    // the allow list follows the popup's own top-level site.
    name: "exempted site in a popup of a non-exempt page",
    document: "cross-site-popup",
    globals: WINDOW_AND_WORKER,
    exempt: { [PREF]: false, [ETP]: true },
    open: popupFrom({
      top: CROSS_ORIGIN,
      script: `window.open(${JSON.stringify(EXEMPT_PAGE)})`,
      wantLoad: EXEMPT_PAGE,
      base: EXEMPT_BASE,
    }),
  },
  {
    // Without an opener, the popup is exempt like any top-level document
    // (browser_hwconcurrency_popups_noopener.js, test (G)).
    name: "exempted site in a noopener popup of a non-exempt page",
    document: "noopener-popup",
    globals: WINDOW_AND_WORKER,
    exempt: { [PREF]: true, [ETP]: true },
    open: popupFrom({
      top: CROSS_ORIGIN,
      script: `window.open(${JSON.stringify(EXEMPT_PAGE)}, "_blank", "noopener")`,
      wantLoad: EXEMPT_PAGE,
      base: EXEMPT_BASE,
    }),
  },
];

function scenarioCases(s, kind, fields) {
  return representativeCases(EXEMPTION_FAMILIES, s.globals, {
    document: s.document,
    permission: kind,
    scenario: s.name,
    ...(s.exempt[kind] ? { expect: "exact" } : {}),
    ...fields,
  });
}

async function checkInHost(host, cases, originals) {
  const results = await runInHost(host, cases);
  for (let i = 0; i < cases.length; i++) {
    await checkCaseOrPlaceholder(
      cases[i],
      results[i],
      originals.get(caseShape(cases[i]))
    );
  }
}

/**
 * Runs the cases of a scenario under each of `configs`, with example.com
 * exempted by `kind`. `pushConfig(config)` sets the protection up,
 * `exemption` are addExemption options.
 */
async function checkScenario(
  s,
  kind,
  {
    configs = EXEMPTION_CONFIGS,
    pushConfig = pushCanvasConfig,
    mode = "normal",
    exemption = {},
    fields = {},
  } = {}
) {
  const byConfig = configs.map(config =>
    scenarioCases(s, kind, { config, mode, ...fields })
  );
  const originals = await collectOriginals(byConfig.flat());
  for (const [i, config] of configs.entries()) {
    // Private browsing permissions are removed when the last private context
    // goes away, so keep one for the whole check.
    const keeper =
      mode == "private" &&
      (await BrowserTestUtils.openNewBrowserWindow({ private: true }));
    await pushConfig(config);
    const undo = await addExemption(kind, {
      domains: s.domains,
      mode,
      ...exemption,
    });
    let host;
    try {
      host = await s.open(mode);
      await checkInHost(host, byConfig[i], originals);
    } finally {
      await host?.close();
      await undo();
      await SpecialPowers.popPrefEnv();
      if (keeper) {
        await BrowserTestUtils.closeWindow(keeper);
      }
    }
  }
}

for (const s of SCENARIOS) {
  for (const kind of [PREF, ETP]) {
    if (!(kind in s.exempt)) {
      continue;
    }
    const task = () => checkScenario(s, kind);
    Object.defineProperty(task, "name", {
      value: `test_${kind}_${s.name.replace(/\W+/g, "_")}`,
    });
    add_task(task);
  }
}

add_task(async function test_etp_allow_list_private_window() {
  const names = [
    "exempted top level",
    "same-site frame of an exempted top level",
  ];
  for (const s of SCENARIOS.filter(({ name }) => names.includes(name))) {
    await checkScenario(s, ETP, { mode: "private" });
    // The permission of normal windows doesn't apply to private ones.
    await checkScenario({ ...s, exempt: { [ETP]: false } }, ETP, {
      mode: "private",
      exemption: { type: "trackingprotection" },
    });
  }
});

add_task(async function test_full_rfp() {
  const top = SCENARIOS[0];
  // The exempted domains list predates fingerprinting protection and exempts
  // from RFP, the ETP allow list only from fingerprinting protection.
  for (const [kind, expect] of [
    [PREF, "exact"],
    [ETP, "placeholder"],
  ]) {
    await checkScenario({ ...top, globals: WINDOW_AND_WORKER }, kind, {
      configs: ["rfp"],
      pushConfig: pushFullRFP,
      fields: { expect },
    });
  }
});

// A service worker decides whether it is exempt when its ServiceWorkerPrivate
// is created, so each check registers a new one.
add_task(async function test_toggle_with_reload() {
  for (const kind of [PREF, ETP]) {
    for (const config of EXEMPTION_CONFIGS) {
      const cases = representativeCases(
        EXEMPTION_FAMILIES,
        [...WINDOW_AND_WORKER, "service-worker"],
        {
          config,
          permission: kind,
          scenario: "exemption toggled",
        }
      );
      const exempted = cases.map(c => ({
        ...c,
        expect: "exact",
        timing: "after-reload",
        scenario: "exemption added, then reload",
      }));
      const removed = cases.map(c => ({
        ...c,
        timing: "after-reload",
        scenario: "exemption removed, then reload",
      }));
      const originals = await collectOriginals(cases);
      await pushCanvasConfig(config);
      const host = await openHostAt(EXEMPT_ORIGIN);
      let undo;
      try {
        await checkInHost(host, cases, originals);
        undo = await addExemption(kind);
        await reloadHost(host);
        await checkInHost(host, exempted, originals);
        await undo();
        undo = null;
        await reloadHost(host);
        await checkInHost(host, removed, originals);
      } finally {
        await host.close();
        if (undo) {
          await undo();
        }
        await SpecialPowers.popPrefEnv();
      }
    }
  }
});
