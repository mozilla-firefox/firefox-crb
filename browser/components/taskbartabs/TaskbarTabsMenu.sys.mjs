/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

let lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  CustomizableUI:
    "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs",
  PanelMultiView:
    "moz-src:///browser/components/customizableui/PanelMultiView.sys.mjs",
  TaskbarTabs: "moz-src:///browser/components/taskbartabs/TaskbarTabs.sys.mjs",
  TaskbarTabsUtils:
    "moz-src:///browser/components/taskbartabs/TaskbarTabsUtils.sys.mjs",
  updateZoomUI: "resource:///modules/ZoomUI.sys.mjs",
});

XPCOMUtils.defineLazyServiceGetters(lazy, {
  WindowsUIUtils: ["@mozilla.org/windows-ui-utils;1", Ci.nsIWindowsUIUtils],
});

// Items moved from the regular app menu into the Firefox submenu. Their
// commands are still handled by PanelUI (or gProfiles for the profiles item).
const kFirefoxItems = [
  "appMenu-profiles-button",
  "appMenu-history-button",
  "appMenu-passwords-button",
  "appMenu-settings-button",
  "appMenu-more-button2",
  "appMenu-help-button2",
  "appMenu-referrals-button",
];

// Menu items that only show when the page supports them, keyed by the header
// icon whose visibility already tracks that.
const kConditionalItems = {
  "taskbar-tabs-menu-translate": "translations-button",
  "taskbar-tabs-menu-reader-view": "reader-mode-button",
  "taskbar-tabs-menu-picture-in-picture": "picture-in-picture-button",
};

/**
 * The Taskbar Tab app menu ("···"). It takes over the extensions button, so
 * extension popups and the attention dot keep anchoring to the same element.
 */
export const TaskbarTabsMenu = {
  /**
   * @param {Window} aWindow
   */
  init(aWindow) {
    const document = aWindow.document;
    const button = document.getElementById("unified-extensions-button");
    document.l10n.setAttributes(button, "taskbar-tab-menu-button");

    const updateBadge = () => {
      const badged = [
        ...document.querySelectorAll(
          ".unified-extensions-item-action-button[badge]"
        ),
      ].some(node => node.getAttribute("badge"));
      button.toggleAttribute("taskbartab-badge", badged);
    };
    new aWindow.MutationObserver(updateBadge).observe(
      document.documentElement,
      { attributes: true, attributeFilter: ["badge"], subtree: true }
    );

    // Unpinned extensions only get buttons once the extensions panel exists.
    aWindow.delayedStartupPromise.then(() => {
      if (!aWindow.closed && aWindow.gUnifiedExtensions.panel) {
        updateBadge();
      }
    });
  },

  /**
   * Opens or closes the menu.
   *
   * @param {Window} aWindow
   * @param {Event} [aEvent] - The event that triggered the toggle.
   */
  toggle(aWindow, aEvent) {
    const panel = ensurePanel(aWindow);
    if (panel.state == "open" || panel.state == "showing") {
      lazy.PanelMultiView.hidePopup(panel);
      return;
    }
    panel.hidden = false;
    lazy.PanelMultiView.openPopup(panel, aWindow.gUnifiedExtensions.button, {
      position: "bottomright topright",
      triggerEvent: aEvent,
    }).catch(console.error);
  },
};

function ensurePanel(aWindow) {
  const document = aWindow.document;
  let panel = document.getElementById("taskbar-tabs-menu-panel");
  if (panel) {
    return panel;
  }

  const template = document.getElementById("taskbar-tabs-menu-template");
  template.replaceWith(template.content);
  panel = document.getElementById("taskbar-tabs-menu-panel");
  lazy.CustomizableUI.addPanelCloseListeners(panel);

  // Reuse the regular app menu's zoom row and Firefox-wide items, so their
  // existing behavior and updates carry over.
  document
    .getElementById("taskbar-tabs-menu-page-tools-separator")
    .after(lazy.PanelMultiView.getViewNode(document, "appMenu-zoom-controls"));
  const firefoxItems = kFirefoxItems.map(id =>
    lazy.PanelMultiView.getViewNode(document, id)
  );
  for (const item of firefoxItems) {
    if (
      !["appMenu-more-button2", "appMenu-referrals-button"].includes(item.id)
    ) {
      item.classList.add("subviewbutton-iconic");
    }
  }
  document
    .getElementById("taskbar-tabs-menu-firefox-body")
    .append(...firefoxItems);

  panel.addEventListener("command", aEvent => onCommand(aWindow, aEvent));
  document
    .getElementById("taskbar-tabs-menu-main-view")
    .addEventListener("ViewShowing", aEvent =>
      onMainViewShowing(aWindow, aEvent.target)
    );
  document
    .getElementById("taskbar-tabs-menu-firefox-view")
    .addEventListener("ViewShowing", aEvent =>
      aWindow.PanelUI._ensureShortcutsShown(aEvent.target)
    );
  document
    .getElementById("taskbar-tabs-menu-send-to-device-view")
    .addEventListener("ViewShowing", () => populateSendToDevice(aWindow));

  return panel;
}

function onMainViewShowing(aWindow, aView) {
  const document = aWindow.document;
  const browser = aWindow.gBrowser.selectedBrowser;
  aWindow.PanelUI._ensureShortcutsShown(aView);

  document.getElementById("taskbar-tabs-menu-app-icon").src =
    document.getElementById("taskbar-tabs-favicon").src;
  document.getElementById("taskbar-tabs-menu-app-name").value =
    document.getElementById("taskbar-tabs-site-name").textContent;
  let host = "";
  try {
    host = Services.io.createExposableURI(browser.currentURI).displayHostPort;
  } catch {}
  document.getElementById("taskbar-tabs-menu-app-origin").value = host;

  for (const [itemId, iconId] of Object.entries(kConditionalItems)) {
    document.getElementById(itemId).hidden =
      document.getElementById(iconId)?.hidden ?? true;
  }

  const muted = aWindow.gBrowser.selectedTab.muted;
  const muteItem = document.getElementById("taskbar-tabs-menu-mute");
  muteItem.toggleAttribute("muted", muted);
  document.l10n.setAttributes(
    muteItem,
    muted ? "taskbar-tab-menu-unmute-site" : "taskbar-tab-menu-mute-site"
  );

  lazy.updateZoomUI(browser);
}

function onCommand(aWindow, aEvent) {
  const { target } = aEvent;
  const document = aWindow.document;
  const browser = aWindow.gBrowser.selectedBrowser;

  if (target.id.startsWith("appMenu-")) {
    aWindow.PanelUI.onCommand(aEvent);
    return;
  }

  switch (target.id) {
    case "taskbar-tabs-menu-copy-link":
      // Shares the Ctrl+L handler, which copies the link and confirms it.
      document.getElementById("Browser:OpenLocation").doCommand();
      break;
    case "taskbar-tabs-menu-open-in-firefox":
      // Tabs opened from a Taskbar Tab land in a regular window.
      aWindow.openTrustedLinkIn(browser.currentURI.spec, "tab", {
        userContextId: browser.contentPrincipal.userContextId,
      });
      break;
    case "taskbar-tabs-menu-share":
      lazy.WindowsUIUtils.shareUrl(
        Services.io.createExposableURI(browser.currentURI).displaySpec,
        browser.contentTitle
      );
      break;
    case "taskbar-tabs-menu-send-to-device":
      aWindow.PanelUI.showSubView(
        "taskbar-tabs-menu-send-to-device-view",
        target
      );
      break;
    case "taskbar-tabs-menu-extensions":
      aWindow.gUnifiedExtensions.showListAsSubView(target);
      break;
    case "taskbar-tabs-menu-firefox":
      aWindow.PanelUI.showSubView("taskbar-tabs-menu-firefox-view", target);
      break;
    case "taskbar-tabs-menu-remove":
      removeFromTaskbar(aWindow).catch(console.error);
      break;
  }
}

function populateSendToDevice(aWindow) {
  const document = aWindow.document;
  const browser = aWindow.gBrowser.selectedBrowser;
  aWindow.gSync.populateSendTabToDevicesMenu(
    document.getElementById("taskbar-tabs-menu-send-to-device-body"),
    browser.currentURI,
    browser.contentTitle,
    {
      createDeviceNodeFn: (aTargetId, aName) => {
        if (!aName) {
          return document.createXULElement("toolbarseparator");
        }
        const item = document.createXULElement("toolbarbutton");
        item.classList.add("subviewbutton");
        return item;
      },
    }
  );
}

async function removeFromTaskbar(aWindow) {
  const id = lazy.TaskbarTabsUtils.getTaskbarTabIdFromWindow(aWindow);
  await lazy.TaskbarTabs.ejectWindow(aWindow);
  if (!(await lazy.TaskbarTabs.getCountForId(id))) {
    await lazy.TaskbarTabs.removeTaskbarTab(id);
  }
}
