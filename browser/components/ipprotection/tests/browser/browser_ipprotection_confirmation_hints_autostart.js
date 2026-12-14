/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const AUTOSTART_MESSAGE_ID = "confirmation-hint-ipprotection-autostart-enabled";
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
 */
function stubLaunch(
  sandbox,
  { state = IPPProxyStates.ACTIVE, autoStart = true } = {}
) {
  let consumed = false;
  sandbox.stub(IPPProxyManager, "state").value(state);
  // sandbox.stub(IPPProxyManager, "mode").value(IPPMode.MODE_FULL);
  sandbox
    .stub(IPPProxyManager, "showConfirmationForBrowserStartup")
    .get(() => {
      if (consumed) {
        return false;
      }
      consumed = true;
      return autoStart;
    });
  sandbox
    .stub(IPPSiteRuleManager, "getRule")
    .callsFake(principal =>
      principal?.origin === EXCLUDED_SITE
        ? IPPPrincipalRules.EXCLUDED
        : IPPPrincipalRules.DEFAULT
    );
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
