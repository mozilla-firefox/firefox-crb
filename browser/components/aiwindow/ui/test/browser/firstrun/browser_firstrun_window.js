/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

ChromeUtils.defineLazyGetter(this, "SidebarTestUtils", () => {
  const { SidebarTestUtils: utils } = ChromeUtils.importESModule(
    "resource://testing-common/SidebarTestUtils.sys.mjs"
  );
  utils.init(this);
  return utils;
});

describe("Before first run completes", () => {
  beforeEach(async () => {
    await SpecialPowers.pushPrefEnv({
      set: [
        ["browser.smartwindow.enabled", true],
        ["browser.smartwindow.firstrun.hasCompleted", false],
      ],
    });
  });

  afterEach(async () => {
    await SpecialPowers.flushPrefEnv();
  });

  describe("launching from a Classic Window", () => {
    let restoreSignIn;
    let tab;
    let baseTabs;

    beforeEach(async () => {
      restoreSignIn = skipSignIn();
      // Ensure we start in classic mode
      document.documentElement.removeAttribute("ai-window");
      baseTabs = new Set(gBrowser.tabs);
      tab = await BrowserTestUtils.openNewForegroundTab(
        gBrowser,
        "about:blank"
      );
    });

    afterEach(() => {
      AIWindow.toggleAIWindow(window, false);
      restoreSignIn();
      for (const t of Array.from(gBrowser.tabs)) {
        if (!baseTabs.has(t)) {
          BrowserTestUtils.removeTab(t);
        }
      }
    });

    it("shows first run in the same window", async () => {
      const tabCount = gBrowser.tabs.length;
      await AIWindow.launchWindow(gBrowser.selectedBrowser);

      await TestUtils.waitForCondition(
        () => gBrowser.selectedBrowser.currentURI.spec === FIRSTRUN_URL,
        "Should navigate to firstrun.html"
      );
      Assert.equal(
        gBrowser.selectedBrowser.currentURI.spec,
        FIRSTRUN_URL,
        "launchWindow should load firstrun.html when firstrun not completed"
      );
      Assert.equal(gBrowser.selectedTab, tab, "The current tab is reused");
      Assert.equal(gBrowser.tabs.length, tabCount, "No tab is added");
    });

    for (const url of ["about:newtab", "about:home"]) {
      it(`reuses ${url} for first run from the switcher`, async () => {
        await promiseNavigateAndLoad(tab.linkedBrowser, url);
        const tabCount = gBrowser.tabs.length;

        await AIWindow.launchWindow(tab.linkedBrowser, false, "switch", {
          where: "tab",
        });

        await TestUtils.waitForCondition(
          () => tab.linkedBrowser.currentURI.spec === FIRSTRUN_URL,
          "First run loads in the existing tab"
        );
        Assert.equal(gBrowser.selectedTab, tab, "The current tab is reused");
        Assert.equal(gBrowser.tabs.length, tabCount, "No tab is added");
      });
    }

    it("reuses the configured New Tab URL for first run from the switcher", async () => {
      const { AboutNewTab } = ChromeUtils.importESModule(
        "resource:///modules/AboutNewTab.sys.mjs"
      );
      AboutNewTab.newTabURL = "https://example.com/";
      try {
        await promiseNavigateAndLoad(tab.linkedBrowser, "https://example.com/");
        const tabCount = gBrowser.tabs.length;

        await AIWindow.launchWindow(tab.linkedBrowser, false, "switch", {
          where: "tab",
        });

        await TestUtils.waitForCondition(
          () => tab.linkedBrowser.currentURI.spec === FIRSTRUN_URL,
          "First run loads in the existing tab"
        );
        Assert.equal(gBrowser.selectedTab, tab, "The current tab is reused");
        Assert.equal(gBrowser.tabs.length, tabCount, "No tab is added");
      } finally {
        AboutNewTab.resetNewTabURL();
      }
    });

    it("preserves a page matching the custom homepage when switching", async () => {
      await SpecialPowers.pushPrefEnv({
        set: [["browser.startup.homepage", "https://example.com/"]],
      });
      await promiseNavigateAndLoad(tab.linkedBrowser, "https://example.com/");
      const tabCount = gBrowser.tabs.length;

      await AIWindow.launchWindow(gBrowser.selectedBrowser, false, "switch", {
        where: "tab",
      });

      await TestUtils.waitForCondition(
        () => gBrowser.selectedBrowser.currentURI.spec === FIRSTRUN_URL,
        "Should navigate to firstrun.html"
      );
      Assert.equal(
        gBrowser.tabs.length,
        tabCount + 1,
        "First run opens in a new tab"
      );
      Assert.equal(
        tab.linkedBrowser.currentURI.spec,
        "https://example.com/",
        "The homepage tab is not replaced"
      );
    });

    it("declining sign-in from the switcher leaves the window classic", async () => {
      AuthProvider.maybeSignIn.resolves(false);
      await promiseNavigateAndLoad(tab.linkedBrowser, "https://example.com/");
      const tabCount = gBrowser.tabs.length;

      const launched = await AIWindow.launchWindow(
        gBrowser.selectedBrowser,
        false,
        "switch",
        { where: "tab" }
      );

      Assert.ok(!launched, "launchWindow resolves to false");
      Assert.ok(
        !document.documentElement.hasAttribute("ai-window"),
        "The window stays classic"
      );
      Assert.equal(gBrowser.tabs.length, tabCount, "No tab is added");
      Assert.equal(
        tab.linkedBrowser.currentURI.spec,
        "https://example.com/",
        "The current page is untouched"
      );
    });

    it("shows first run from the switcher in a new tab", async () => {
      await promiseNavigateAndLoad(tab.linkedBrowser, "https://example.com/");
      const tabCount = gBrowser.tabs.length;
      const button = document.getElementById("ai-window-toggle");
      const view = PanelMultiView.getViewNode(
        document,
        "ai-window-toggle-view"
      );
      const viewShownPromise = BrowserTestUtils.waitForEvent(view, "ViewShown");
      button.click();
      await viewShownPromise;

      view.querySelector("#ai-window-switch-ai").click();

      await TestUtils.waitForCondition(
        () => document.documentElement.hasAttribute("ai-window"),
        "Window should have ai-window attribute after switching"
      );
      await TestUtils.waitForCondition(
        () => gBrowser.selectedBrowser.currentURI.spec === FIRSTRUN_URL,
        "Should navigate to firstrun.html"
      );
      Assert.equal(
        gBrowser.selectedBrowser.currentURI.spec,
        FIRSTRUN_URL,
        "Switcher should load firstrun.html when firstrun not completed"
      );
      Assert.equal(
        gBrowser.tabs.length,
        tabCount + 1,
        "First run opens in a new tab"
      );
      Assert.notEqual(gBrowser.selectedTab, tab, "The new tab is selected");
      Assert.equal(
        tab.linkedBrowser.currentURI.spec,
        "https://example.com/",
        "The original page is preserved"
      );
      await TestUtils.waitForCondition(
        () => PanelUI.panel.state === "closed",
        "Panel should close after switching"
      );
    });

    it("shows first run in a new Smart Window", async () => {
      const hasAccess = sinon.stub(AuthProvider, "hasAccess").resolves(false);
      const newWindowPromise = BrowserTestUtils.waitForNewWindow({
        url: FIRSTRUN_URL,
      });

      let newWindow;
      try {
        await AIWindow.launchWindow(gBrowser.selectedBrowser, true);
        newWindow = await newWindowPromise;

        Assert.equal(
          newWindow.gBrowser.selectedBrowser.currentURI.spec,
          FIRSTRUN_URL,
          "launchWindow with openNewWindow=true should load firstrun.html when firstrun not completed"
        );
        Assert.equal(
          newWindow.gBrowser.tabs.length,
          1,
          "First run loads in the new window's existing tab"
        );
        await TestUtils.waitForCondition(
          () => newWindow.document.documentElement.hasAttribute("ai-window"),
          "New window should have ai-window attribute after authorization"
        );
        Assert.ok(
          newWindow.document.documentElement.hasAttribute("ai-window"),
          "New window should be in AI Window mode"
        );
      } finally {
        hasAccess.restore();
        if (newWindow) {
          await BrowserTestUtils.closeWindow(newWindow);
        }
      }
    });
  });

  describe("launching a new window without access", () => {
    let sb;
    let hasAccess;
    let maybeSignIn;
    let newWindow;

    beforeEach(() => {
      sb = sinon.createSandbox();
      hasAccess = sb.stub(AuthProvider, "hasAccess").resolves(false);
      maybeSignIn = sb.stub(AuthProvider, "maybeSignIn");
    });

    afterEach(async () => {
      sb.restore();
      if (newWindow && !newWindow.closed) {
        await BrowserTestUtils.closeWindow(newWindow);
      }
      newWindow = null;
    });

    it("closes the new window when the user declines", async () => {
      // Hold the sign-in result until the new window is ready, so the window
      // isn't closed while waitForNewWindow is still waiting for activation.
      const signIn = Promise.withResolvers();
      maybeSignIn.returns(signIn.promise);
      const newWindowPromise = BrowserTestUtils.waitForNewWindow();

      const launchPromise = AIWindow.launchWindow(
        gBrowser.selectedBrowser,
        true,
        "menu"
      );
      newWindow = await newWindowPromise;
      signIn.resolve(false);
      const launched = await launchPromise;

      Assert.ok(hasAccess.called, "Access was checked");
      Assert.ok(maybeSignIn.calledOnce, "Sign-in was attempted");
      Assert.ok(!launched, "launchWindow resolves to false");
      await TestUtils.waitForCondition(
        () => newWindow.closed,
        "The new window is closed"
      );
      Assert.ok(!window.closed, "The opener window stays open");
    });

    it("closes the new window when the user declines the ToU modal", async () => {
      await SpecialPowers.pushPrefEnv({
        set: [
          ["browser.startup.page", 1],
          ["browser.startup.homepage", "about:newtab"],
        ],
      });
      const { ToUSpotlight } = ChromeUtils.importESModule(
        "moz-src:///browser/components/aiwindow/ui/modules/ToUSpotlight.sys.mjs"
      );
      maybeSignIn.callsFake(browser => ToUSpotlight.show(browser));
      const newWindowPromise = BrowserTestUtils.waitForNewWindow();
      const dialogPromise = BrowserTestUtils.promiseAlertDialog(
        null,
        "chrome://browser/content/spotlight.html",
        {
          isSubDialog: true,
          callback: async dialogWin => {
            newWindow = await newWindowPromise;
            await TestUtils.waitForCondition(
              () =>
                newWindow.gBrowser.selectedBrowser.currentURI.spec ===
                "about:newtab",
              "The initial New Tab page has loaded"
            );
            await TestUtils.waitForCondition(
              () => dialogWin.document.querySelector("button.secondary"),
              "The decline button is ready"
            );
            dialogWin.document.querySelector("button.secondary").click();
          },
        }
      );
      Assert.ok(
        !(await AIWindow.launchWindow(gBrowser.selectedBrowser, true, "menu")),
        "Launch resolves to false"
      );
      await dialogPromise;
      await TestUtils.waitForCondition(
        () => newWindow.closed,
        "The declined window closes"
      );
    });

    it("keeps the window after cancellation when the page changes", async () => {
      const signIn = Promise.withResolvers();
      maybeSignIn.returns(signIn.promise);
      const newWindowPromise = BrowserTestUtils.waitForNewWindow();
      const launchPromise = AIWindow.launchWindow(
        gBrowser.selectedBrowser,
        true,
        "menu"
      );
      newWindow = await newWindowPromise;
      await TestUtils.waitForCondition(
        () => maybeSignIn.calledOnce,
        "Sign-in has started"
      );
      await promiseNavigateAndLoad(
        newWindow.gBrowser.selectedBrowser,
        "https://example.com/"
      );

      signIn.resolve(false);
      Assert.ok(!(await launchPromise), "Launch resolves to false");
      Assert.ok(!newWindow.closed, "The user's window stays open");
      Assert.equal(
        newWindow.gBrowser.selectedBrowser.currentURI.spec,
        "https://example.com/",
        "The user's page is preserved"
      );
    });

    it("keeps the new window classic when sign-in throws", async () => {
      maybeSignIn.rejects(new Error("sign-in failed"));
      const newWindowPromise = BrowserTestUtils.waitForNewWindow();

      const launched = await AIWindow.launchWindow(
        gBrowser.selectedBrowser,
        true,
        "menu"
      );
      newWindow = await newWindowPromise;

      Assert.ok(!launched, "launchWindow resolves to false");
      Assert.ok(!newWindow.closed, "The new window stays open");
      Assert.ok(
        !newWindow.document.documentElement.hasAttribute("ai-window"),
        "The new window stays classic"
      );
    });
  });

  describe("launching from the switcher after first run completes", () => {
    let restoreSignIn;
    let tab;

    beforeEach(async () => {
      await SpecialPowers.pushPrefEnv({
        set: [["browser.smartwindow.firstrun.hasCompleted", true]],
      });
      restoreSignIn = skipSignIn();
      document.documentElement.removeAttribute("ai-window");
      tab = await BrowserTestUtils.openNewForegroundTab(
        gBrowser,
        "about:blank"
      );
    });

    afterEach(() => {
      AIWindow.toggleAIWindow(window, false);
      restoreSignIn();
      BrowserTestUtils.removeTab(tab);
    });

    it("does not open first run in a new tab", async () => {
      const tabCount = gBrowser.tabs.length;

      const launched = await AIWindow.launchWindow(
        gBrowser.selectedBrowser,
        false,
        "switch",
        { where: "tab" }
      );

      Assert.ok(launched, "launchWindow resolves to true");
      Assert.ok(
        document.documentElement.hasAttribute("ai-window"),
        "The window switches to Smart Window"
      );
      Assert.equal(gBrowser.tabs.length, tabCount, "No tab is added");
      Assert.ok(
        Array.from(gBrowser.tabs).every(
          t => t.linkedBrowser.currentURI.spec !== FIRSTRUN_URL
        ),
        "First run is not loaded in any tab"
      );
    });
  });

  describe("in a Smart Window showing first run", () => {
    let win;

    beforeEach(async () => {
      await SpecialPowers.pushPrefEnv({
        set: [["sidebar.verticalTabs", false]],
      });
      win = await openAIWindow({ waitForTabURL: FIRSTRUN_URL });
      await BrowserTestUtils.waitForMutationCondition(
        win.document.documentElement,
        { attributes: true },
        () => win.document.documentElement.hasAttribute("aiwindow-first-run")
      );
    });

    afterEach(async () => {
      if (win) {
        await BrowserTestUtils.closeWindow(win);
        win = null;
      }
    });

    it("keeps the toggle interactive", async () => {
      const toggle = win.document.getElementById("ai-window-toggle");
      Assert.ok(
        toggle.closest("#TabsToolbar-customization-target"),
        "Toggle should live in the tabstrip in horizontal tabs mode"
      );

      const toggleStyle = win.getComputedStyle(toggle);
      Assert.notEqual(
        toggleStyle.pointerEvents,
        "none",
        "Toggle must stay clickable during first run (regression guard)"
      );
      Assert.equal(
        toggleStyle.opacity,
        "1",
        "Toggle must not be dimmed during first run"
      );

      const tabsStyle = win.getComputedStyle(
        win.document.getElementById("tabbrowser-tabs")
      );
      Assert.equal(
        tabsStyle.pointerEvents,
        "none",
        "Other tabstrip items remain dimmed during first run"
      );
    });

    describe("with a core sidebar panel open", () => {
      let root;
      let els;

      beforeEach(async () => {
        root = win.document.documentElement;
        els = getCoreSidebarEls(win);
        const browser = win.gBrowser.selectedBrowser;

        // A sidebar panel may already be open when the user is in the smart
        // window. Open one outside of first run so it loads normally, then
        // re-enter first run.
        await promiseNavigateAndLoad(browser, "https://example.com/");
        await BrowserTestUtils.waitForMutationCondition(
          root,
          { attributes: true },
          () => !root.hasAttribute("aiwindow-first-run")
        );
        await SidebarTestUtils.showPanel(win, "viewBookmarksSidebar");
        Assert.ok(
          BrowserTestUtils.isVisible(els.box),
          "Sidebar panel is visible before first run"
        );

        await promiseNavigateAndLoad(browser, FIRSTRUN_URL);
        await BrowserTestUtils.waitForMutationCondition(
          root,
          { attributes: true },
          () => root.hasAttribute("aiwindow-first-run")
        );
      });

      afterEach(() => {
        SidebarTestUtils.closePanel(win);
      });

      // In horizontal tabs mode the whole core sidebar - launcher, an open
      // panel, and both splitters - is hidden during smart window first run,
      // and comes back once first run finishes.
      it("hides it until first run finishes", async () => {
        assertCoreSidebarHidden(els, "during first run");

        // Completing first run navigates to the AI Window new tab, which keeps
        // the window in immersive view but clears the first-run state. The
        // core sidebar is gated on first run specifically, so the open panel
        // comes back even though the window is still immersive.
        await promiseNavigateAndLoad(
          win.gBrowser.selectedBrowser,
          AIWINDOW_URL
        );
        await BrowserTestUtils.waitForMutationCondition(
          root,
          { attributes: true },
          () => !root.hasAttribute("aiwindow-first-run")
        );

        Assert.ok(
          root.hasAttribute("aiwindow-immersive-view"),
          "Window is still in immersive view after first run completes"
        );
        Assert.ok(
          BrowserTestUtils.isVisible(els.box),
          "Sidebar panel is visible again after first run completes"
        );
      });

      // Aborting first run by switching back to a classic window also restores
      // the core sidebar.
      it("shows it again when switching to a Classic Window", async () => {
        Assert.ok(
          BrowserTestUtils.isHidden(els.box),
          "Sidebar panel is hidden during first run"
        );

        AIWindow.toggleAIWindow(win, false);

        Assert.ok(
          !root.hasAttribute("ai-window"),
          "Window is back in classic mode after aborting first run"
        );
        Assert.ok(
          BrowserTestUtils.isVisible(els.box),
          "Sidebar panel is visible again after aborting first run"
        );
      });
    });
  });
});

/**
 * The core (non-AI) sidebar's launcher, panel, and their splitters.
 *
 * @param {Window} win
 * @returns {Record<string, Element>}
 */
function getCoreSidebarEls(win) {
  return {
    container: win.document.getElementById("sidebar-container"),
    launcherSplitter: win.document.getElementById("sidebar-launcher-splitter"),
    box: win.document.getElementById("sidebar-box"),
    splitter: win.document.getElementById("sidebar-splitter"),
  };
}

function assertCoreSidebarHidden(els, context) {
  for (const [name, el] of Object.entries(els)) {
    Assert.ok(
      BrowserTestUtils.isHidden(el),
      `#${el.id} (${name}) is hidden ${context}`
    );
  }
}
