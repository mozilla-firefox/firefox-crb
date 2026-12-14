/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const AUTOSTART_MESSAGE_ID = "ip-protection-auto-on-confirmation-hint";
const EXCLUDED_MESSAGE_ID =
  "confirmation-hint-ipprotection-navigated-to-excluded-site";
const SITE = "https://example.com";
const SITE_2 = "https://example.net";
const EXCLUDED_SITE = "https://example.org";

/**
 * Stubs the proxy manager as if the browser just launched. The startup
 * getter is replaced with one that only answers true once, like the real one
 * does for the lifetime of the process, so tests don't depend on each other.
 *
 * @param {object} sandbox
 * @param {object} options
 * @param {string} [options.state]
 * @param {boolean} [options.autoStart]
 * @param {string} [options.includedSite]
 *  Origin that has an inclusion rule.
 */
function stubLaunch(
  sandbox,
  { state = IPPProxyStates.ACTIVE, autoStart = true, includedSite = null } = {}
) {
  let consumed = false;
  sandbox.stub(IPPProxyManager, "state").value(state);
  // A tab's initial about:blank has no default mode active, like the real
  // browser before the VPN is up, so it doesn't use up the startup hint.
  sandbox
    .stub(IPPProxyManager, "mode")
    .get(() =>
      gBrowser.currentURI.spec === "about:blank" ? null : IPPMode.MODE_FULL
    );
  sandbox.stub(IPPProxyManager, "showConfirmationForBrowserStartup").get(() => {
    if (consumed || !IPPProxyManager.isDefaultModeActive) {
      return false;
    }
    consumed = true;
    return autoStart;
  });
  sandbox.stub(IPPSiteRuleManager, "getRule").callsFake(principal => {
    if (principal?.origin === EXCLUDED_SITE) {
      return IPPPrincipalRules.EXCLUDED;
    }
    if (includedSite && principal?.origin === includedSite) {
      return IPPPrincipalRules.INCLUDED;
    }
    return IPPPrincipalRules.DEFAULT;
  });
}

async function loadInTab(tab, url) {
  BrowserTestUtils.startLoadingURIString(tab.linkedBrowser, url);
  await BrowserTestUtils.browserLoaded(tab.linkedBrowser);
}

/**
 * Tests that the first page loaded after launch shows the autostart hint,
 * and that it is only shown once.
 */
add_task(async function test_autostart_hint_first_page_only() {
  const sandbox = sinon.createSandbox();
  stubLaunch(sandbox);
  let showConfirmationHintSpy = sandbox.spy(window.ConfirmationHint, "show");

  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, SITE);
  Assert.equal(
    showConfirmationHintSpy.callCount,
    1,
    "ConfirmationHint.show() should be called for the first page"
  );
  Assert.equal(
    showConfirmationHintSpy.lastCall.args[1],
    AUTOSTART_MESSAGE_ID,
    "The autostart message should be shown"
  );

  await loadInTab(tab, SITE_2);
  let secondTab = await BrowserTestUtils.openNewForegroundTab(gBrowser, SITE);
  Assert.equal(
    showConfirmationHintSpy.callCount,
    1,
    "ConfirmationHint.show() should not be called again after the first page"
  );

  BrowserTestUtils.removeTab(secondTab);
  BrowserTestUtils.removeTab(tab);
  sandbox.restore();
});

/**
 * Tests that no hint is shown when autostart is not enabled.
 */
add_task(async function test_autostart_hint_autostart_disabled() {
  const sandbox = sinon.createSandbox();
  stubLaunch(sandbox, { autoStart: false });
  let showConfirmationHintSpy = sandbox.spy(window.ConfirmationHint, "show");

  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, SITE);
  Assert.ok(
    !showConfirmationHintSpy.called,
    "ConfirmationHint.show() should not be called when autostart is disabled"
  );

  BrowserTestUtils.removeTab(tab);
  sandbox.restore();
});

/**
 * Tests that no hint is shown when the VPN is in an error state on launch.
 */
add_task(async function test_autostart_hint_vpn_error() {
  const sandbox = sinon.createSandbox();
  stubLaunch(sandbox, { state: IPPProxyStates.ERROR });
  let showConfirmationHintSpy = sandbox.spy(window.ConfirmationHint, "show");

  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, SITE);
  Assert.ok(
    !showConfirmationHintSpy.called,
    "ConfirmationHint.show() should not be called when the VPN has an error"
  );

  BrowserTestUtils.removeTab(tab);
  sandbox.restore();
});

/**
 * Tests that an excluded first page shows the exclusion hint rather than the
 * autostart one.
 */
add_task(async function test_autostart_hint_excluded_first_page() {
  const sandbox = sinon.createSandbox();
  stubLaunch(sandbox);
  let showConfirmationHintSpy = sandbox.spy(window.ConfirmationHint, "show");

  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    EXCLUDED_SITE
  );
  Assert.ok(
    !showConfirmationHintSpy
      .getCalls()
      .some(call => call.args[1] === AUTOSTART_MESSAGE_ID),
    "The autostart hint should not be shown for an excluded first page"
  );
  Assert.equal(
    showConfirmationHintSpy.callCount,
    1,
    "Only the exclusion hint should be shown"
  );
  Assert.equal(
    showConfirmationHintSpy.lastCall.args[1],
    EXCLUDED_MESSAGE_ID,
    "The exclusion message should be shown"
  );

  await loadInTab(tab, SITE);
  let secondTab = await BrowserTestUtils.openNewForegroundTab(gBrowser, SITE);
  Assert.equal(
    showConfirmationHintSpy.callCount,
    1,
    "ConfirmationHint.show() should not be called again after the first page"
  );

  BrowserTestUtils.removeTab(tab);
  BrowserTestUtils.removeTab(secondTab);
  sandbox.restore();
});

/**
 * Tests that the hint is shown on the home page.
 */
add_task(async function test_autostart_hint_home_page() {
  const sandbox = sinon.createSandbox();
  stubLaunch(sandbox);
  let showConfirmationHintSpy = sandbox.spy(window.ConfirmationHint, "show");

  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, "about:home");
  Assert.equal(
    showConfirmationHintSpy.callCount,
    1,
    "ConfirmationHint.show() should be called for the new tab page"
  );
  Assert.equal(
    showConfirmationHintSpy.lastCall.args[1],
    AUTOSTART_MESSAGE_ID,
    "The autostart message should be shown"
  );
  BrowserTestUtils.removeTab(tab);
  sandbox.restore();
});

/**
 * Tests that the hint is shown when the first page is about:preferences.
 */
add_task(async function test_autostart_hint_preferences_page() {
  const sandbox = sinon.createSandbox();
  stubLaunch(sandbox);
  let showConfirmationHintSpy = sandbox.spy(window.ConfirmationHint, "show");

  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "about:preferences"
  );
  Assert.equal(
    showConfirmationHintSpy.callCount,
    1,
    "ConfirmationHint.show() should be called for about:preferences"
  );
  Assert.equal(
    showConfirmationHintSpy.lastCall.args[1],
    AUTOSTART_MESSAGE_ID,
    "The autostart message should be shown"
  );

  BrowserTestUtils.removeTab(tab);
  sandbox.restore();
});

/**
 * Tests that the autostart hint is shown, instead of the included site one,
 * when the first page is an included site.
 */
add_task(async function test_autostart_hint_included_first_page() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.ipProtection.features.siteInclusions", true]],
  });
  const sandbox = sinon.createSandbox();
  stubLaunch(sandbox, { includedSite: SITE_2 });
  let showConfirmationHintSpy = sandbox.spy(window.ConfirmationHint, "show");

  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, SITE_2);
  Assert.equal(
    showConfirmationHintSpy.callCount,
    1,
    "ConfirmationHint.show() should be called for an included first page"
  );
  Assert.equal(
    showConfirmationHintSpy.lastCall.args[1],
    AUTOSTART_MESSAGE_ID,
    "The autostart message should be shown"
  );

  await loadInTab(tab, SITE);
  let secondTab = await BrowserTestUtils.openNewForegroundTab(gBrowser, SITE);
  Assert.equal(
    showConfirmationHintSpy.callCount,
    1,
    "ConfirmationHint.show() should not be called again after the first page"
  );

  BrowserTestUtils.removeTab(tab);
  BrowserTestUtils.removeTab(secondTab);
  sandbox.restore();
  await SpecialPowers.popPrefEnv();
});

/**
 * Tests that turning autostart on mid-session does not show the hint when the
 * VPN was off for the first page and is turned on afterwards.
 *
 * It uses the real startup getter, which only answers once per process, so it
 * must run last and needs a browser that has not yet shown a startup hint.
 */
add_task(async function test_autostart_hint_pref_enabled_after_vpn_off() {
  const sandbox = sinon.createSandbox();
  let proxyState = IPPProxyStates.READY;
  sandbox.stub(IPPProxyManager, "state").get(() => proxyState);
  sandbox.stub(IPPProxyManager, "mode").value(IPPMode.MODE_FULL);
  sandbox
    .stub(IPPSiteRuleManager, "getRule")
    .returns(IPPPrincipalRules.DEFAULT);
  await SpecialPowers.pushPrefEnv({
    set: [["browser.ipProtection.autoStartEnabled", false]],
  });
  let showConfirmationHintSpy = sandbox.spy(window.ConfirmationHint, "show");

  let tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, SITE);

  await SpecialPowers.pushPrefEnv({
    set: [["browser.ipProtection.autoStartEnabled", true]],
  });
  proxyState = IPPProxyStates.ACTIVE;
  IPPProxyManager.dispatchEvent(
    new CustomEvent("IPPProxyManager:StateChanged")
  );
  await loadInTab(tab, SITE_2);
  Assert.ok(
    !showConfirmationHintSpy.called,
    "ConfirmationHint.show() should not be called when autostart is turned on mid-session"
  );

  BrowserTestUtils.removeTab(tab);
  sandbox.restore();
  await SpecialPowers.popPrefEnv();
  await SpecialPowers.popPrefEnv();
});
