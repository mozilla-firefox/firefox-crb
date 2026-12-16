/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

let lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  BrowserUtils: "resource://gre/modules/BrowserUtils.sys.mjs",
  TaskbarTabs: "moz-src:///browser/components/taskbartabs/TaskbarTabs.sys.mjs",
  TaskbarTabsMenu:
    "moz-src:///browser/components/taskbartabs/TaskbarTabsMenu.sys.mjs",
  TaskbarTabsUtils:
    "moz-src:///browser/components/taskbartabs/TaskbarTabsUtils.sys.mjs",
  generateName:
    "moz-src:///browser/components/taskbartabs/TaskbarTabsRegistry.sys.mjs",
});

XPCOMUtils.defineLazyServiceGetters(lazy, {
  Favicons: ["@mozilla.org/browser/favicon-service;1", Ci.nsIFaviconService],
});

XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "headerVersion",
  "browser.taskbarTabs.header.version",
  0
);

// Set up Taskbar Tabs Window Chrome.
export const TaskbarTabsChrome = {
  /**
   * Modifies the window chrome for Taskbar Tabs styling (mostly hiding elements).
   *
   * @param {Window} aWindow
   */
  init(aWindow) {
    let document = aWindow.document;
    if (!document.documentElement.hasAttribute("taskbartab")) {
      return;
    }

    // Ensure tab strip is hidden
    aWindow.TabBarVisibility.update();

    // Hide bookmark star
    document.getElementById("star-button-box").style.display = "none";

    // Hide fxa in the hamburger menu
    document.documentElement.setAttribute("fxadisabled", true);

    if (lazy.headerVersion >= 1 && AppConstants.platform === "win") {
      initSiteIdentityHeader(aWindow, Math.min(lazy.headerVersion, 2));
      if (lazy.headerVersion >= 2) {
        lazy.TaskbarTabsMenu.init(aWindow);
      }
    }

    // Create the decorative corner icon
    initCornerIcon(aWindow);

    // Add a button to control muting/unmuting
    initAudioButton(aWindow);
  },
};

/**
 * Replaces the URL field with the app icon and name, makes the rest of the
 * header a window drag region, and maps Ctrl+L to copying the page's link.
 *
 * @param {Window} aWindow
 * @param {number} aVersion - 1 for the site identity header (Slice A), 2 for
 *   it plus the app menu (Slice B).
 */
function initSiteIdentityHeader(aWindow, aVersion) {
  const document = aWindow.document;
  document.documentElement.setAttribute("taskbartabheader", aVersion);
  // Lets right-click on the drag region reach the OS window menu.
  document.getElementById("nav-bar").removeAttribute("context");

  const identity = document.createElement("div");
  identity.id = "taskbar-tabs-site-identity";
  const name = document.createElement("span");
  name.id = "taskbar-tabs-site-name";
  const origin = document.createElement("span");
  origin.id = "taskbar-tabs-site-origin";
  origin.hidden = true;
  identity.append(
    document.getElementById("taskbar-tabs-favicon"),
    name,
    origin,
    document.getElementById("userContext-icons")
  );
  document.getElementById("nav-bar-customization-target").after(identity);

  let taskbarTab = null;
  const update = () => {
    const uri = aWindow.gBrowser.currentURI;
    name.textContent = taskbarTab?.name ?? fallbackName(uri);
    const outOfScope =
      !!taskbarTab &&
      ["http", "https"].includes(uri.scheme) &&
      !isInScope(taskbarTab, uri);
    origin.hidden = !outOfScope;
    origin.textContent = outOfScope ? uri.displayHostPort : "";
  };

  const id = lazy.TaskbarTabsUtils.getTaskbarTabIdFromWindow(aWindow);
  lazy.TaskbarTabs.getTaskbarTab(id)
    .then(aTaskbarTab => {
      taskbarTab = aTaskbarTab;
      update();
    })
    .catch(() => {});

  aWindow.gBrowser.addProgressListener({
    onLocationChange(aWebProgress) {
      if (aWebProgress.isTopLevel) {
        update();
      }
    },
  });
  update();

  document
    .getElementById("Browser:OpenLocation")
    .addEventListener("command", aEvent => {
      aEvent.stopPropagation();
      const browser = aWindow.gBrowser.selectedBrowser;
      lazy.BrowserUtils.copyLink(
        Services.io.createExposableURI(browser.currentURI).displaySpec,
        browser.contentTitle
      );
      aWindow.ConfirmationHint.show(identity, "confirmation-hint-link-copied");
    });
}

function fallbackName(aUri) {
  try {
    return lazy.generateName(aUri);
  } catch {
    // e.g. about:blank, before the first page loads, has no host.
    return "";
  }
}

function isInScope(aTaskbarTab, aUri) {
  try {
    return aTaskbarTab.isScopeNavigable(aUri);
  } catch {
    // IP addresses and single-label hosts have no base domain.
    return aTaskbarTab.scopes.some(scope => scope.hostname === aUri.host);
  }
}

function initCornerIcon(aWindow) {
  const favicon = aWindow.document.getElementById("taskbar-tabs-favicon");
  const tab = aWindow.gBrowser.tabs[0];

  function updateCornerIcon() {
    const icon = aWindow.gBrowser.getIcon(tab);
    if (icon && icon === favicon.src) {
      return;
    }

    if (icon) {
      favicon.src = icon;
    } else {
      favicon.src = lazy.Favicons.defaultFavicon.spec;
    }

    if (tab.hasAttribute("triggeringprincipal")) {
      favicon.setAttribute(
        "triggeringprincipal",
        tab.getAttribute("iconloadingprincipal")
      );
    } else {
      favicon.removeAttribute("triggeringprincipal");
    }
  }

  tab.addEventListener("TabAttrModified", e => {
    if (
      !e.detail.changed.includes("image") &&
      !e.detail.changed.includes("busy")
    ) {
      return;
    }

    // This holds the icon until the next page completely finishes loading;
    // this is a bit long, but without a throbber is probably the best that
    // can be done.
    if (tab.hasAttribute("iconpending")) {
      return;
    }

    updateCornerIcon();
  });
  updateCornerIcon();
}

function initAudioButton(aWindow) {
  const audioButton = aWindow.document.getElementById("taskbar-tabs-audio");
  const tab = aWindow.gBrowser.tabs[0];

  tab.addEventListener("TabAttrModified", _ => {
    audioButton.toggleAttribute(
      "soundplaying",
      tab.hasAttribute("soundplaying")
    );

    const muted = tab.hasAttribute("muted");
    audioButton.toggleAttribute("muted", muted);
    audioButton.toggleAttribute("checked", muted);
    audioButton.setAttribute(
      "data-l10n-id",
      muted ? "taskbar-tab-audio-unmute" : "taskbar-tab-audio-mute"
    );
  });

  audioButton.addEventListener("command", _ => {
    tab.toggleMuteAudio();
  });
}
