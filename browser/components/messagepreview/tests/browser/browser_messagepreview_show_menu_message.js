"use strict";

const { AboutMessagePreviewParent } = ChromeUtils.importESModule(
  "resource:///actors/AboutWelcomeParent.sys.mjs"
);

let messageSandbox;

const TEST_PXI_MENU_MESSAGE = {
  weight: 100,
  id: "FXA_ACCOUNTS_PXIMENU_ROW_LAYOUT",
  template: "menu_message",
  content: {
    messageType: "fxa_cta",
    layout: "row",
    primaryText: "Bounce between devices",
    secondaryText:
      "Sync and encrypt your bookmarks, passwords, and more on all your devices.",
    primaryActionText: "Sign up",
    primaryAction: {
      type: "FXA_SIGNIN_FLOW",
      data: {
        where: "tab",
        extraParams: {
          utm_source: "firefox-desktop",
          utm_medium: "product",
          utm_campaign: "some-campaign",
          utm_content: "some-content",
        },
        autoClose: false,
      },
    },
    closeAction: {
      type: "BLOCK_MESSAGE",
      data: {
        id: "FXA_ACCOUNTS_APPMENU_PROTECT_BROWSING_DATA",
      },
    },
    imageURL: "chrome://browser/content/asrouter/assets/fox-with-devices.svg",
    imageVerticalBottomOffset: -32,
    imageVerticalTopOffset: -4,
    containerVerticalBottomOffset: 20,
    imageWidth: 100,
  },
  skip_in_tests: "TODO",
  trigger: {
    id: "menuOpened",
  },
  testingTriggerContext: "pxi_menu",
  provider: "panel_local_testing",
  targeting: "",
  groups: [],
};

add_setup(async function () {
  messageSandbox = sinon.createSandbox();
  registerCleanupFunction(async () => {
    // Clear pref set by the panel
    Services.prefs.clearUserPref(
      "identity.fxaccounts.toolbar.syncSetup.panelAccessed"
    );
    // Ensure panels are closed
    await hideAllPopups();
    messageSandbox.restore();
  });
});

/**
 * Hides all popups for all sources for a given window if any of them are
 * open.
 *
 * @param {DOMWindow} win
 *   The window to close popups for.
 * @returns {Promise<undefined>}
 */
async function hideAllPopups(win = window) {
  if (win.PanelUI.panel.state === "open") {
    let panelHidden = BrowserTestUtils.waitForEvent(
      win.PanelUI.panel,
      "popuphidden"
    );
    win.PanelUI.hide();
    await panelHidden;
  }
  let widgetPanel = win.document.getElementById("customizationui-widget-panel");
  // The customizationui-widget-panel is created lazily, and destroyed upon
  // closing, meaning that if we didn't find it, it's not open.
  if (widgetPanel) {
    let panelHidden = BrowserTestUtils.waitForEvent(widgetPanel, "popuphidden");
    widgetPanel.hidePopup();
    await panelHidden;
  }
}

add_task(async function test_show_pxi_menu_message() {
  let { cleanup, browser } = await openMessagePreviewTab();
  let aboutMessagePreviewActor = await getAboutMessagePreviewParent(browser);
  messageSandbox.spy(aboutMessagePreviewActor, "showMessage");

  await SpecialPowers.spawn(browser, [TEST_PXI_MENU_MESSAGE], message =>
    content.wrappedJSObject.MPShowMessage(JSON.stringify(message))
  );

  const { callCount } = aboutMessagePreviewActor.showMessage;
  Assert.greaterOrEqual(callCount, 1, "showMessage was called");

  await TestUtils.waitForCondition(
    () => selectorIsVisible("#PanelUI-fxa-menu-message"),
    "Menu message should be visible"
  );

  await cleanup();
});
