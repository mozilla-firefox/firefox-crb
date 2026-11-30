/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/* import-globals-from ../head.js */
Services.scriptloader.loadSubScript(
  new URL("../head.js", getRootDirectory(gTestPath)).href,
  this
);

const { MockEngineManager } = ChromeUtils.importESModule(
  "resource://testing-common/AIWindowTestUtils.sys.mjs"
);

let win;

add_setup(async function () {
  win = await openSharedAIWindow();
});

describe("The chat browser in the tab order", () => {
  let restoreSignIn;
  let mockEngineManager;

  beforeEach(() => {
    restoreSignIn = skipSignIn();
    mockEngineManager = new MockEngineManager();
  });

  afterEach(async () => {
    await mockEngineManager.rejectAllRequests();
    mockEngineManager.cleanupMocks();
    restoreSignIn();
  });

  describe("in the full page", () => {
    let aiWindow;

    beforeEach(async () => {
      aiWindow = await openOnlyAIWindowTab(win);
    });

    // Empty Smart Window in fullpage mode previously left the embedded chat
    // <browser> as a 0-height tab stop between the New Chat button and the
    // smartbar. Verify it is now skipped while no chat is active.
    it("is skipped while no chat is active", async () => {
      const aichatBrowser = await TestUtils.waitForCondition(
        () => aiWindow.shadowRoot?.querySelector("#aichat-browser"),
        "Wait for #aichat-browser"
      );

      Assert.ok(
        !aiWindow.classList.contains("chat-active"),
        "chat-active should not be set on a fresh Smart Window load"
      );
      Assert.equal(
        aichatBrowser.getAttribute("tabindex"),
        "-1",
        "#aichat-browser should be removed from tab order while chat is inactive"
      );
    });

    // Once a chat starts and chat-active is applied, the embedded browser
    // should rejoin tab order so its content (assistant message footer
    // buttons, links, etc.) is reachable by keyboard.
    it("rejoins once a chat starts", async () => {
      const browser = win.gBrowser.selectedBrowser;
      await typeInSmartbar(browser, "start a chat");

      await submitSmartbar(browser);
      await mockEngineManager.respondTo({
        purpose: "chat",
        response: "Hello from mock.",
      });

      await TestUtils.waitForCondition(
        () => aiWindow.classList.contains("chat-active"),
        "chat-active should be applied after submitting a prompt"
      );
      Assert.equal(
        aiWindow.shadowRoot
          .querySelector("#aichat-browser")
          .getAttribute("tabindex"),
        null,
        "#aichat-browser should rejoin tab order while chat is active"
      );
    });
  });

  describe("in the sidebar", () => {
    let originalRegion;
    let sidebarBrowser;

    beforeEach(async () => {
      originalRegion = Region.home;
      Region._setHomeRegion("US", false);
      await SpecialPowers.pushPrefEnv({
        set: [
          ["browser.smartwindow.agent.enabled", true],
          [
            "browser.smartwindow.agent.supportedRegions",
            JSON.stringify([["US", ["en-*"]]]),
          ],
        ],
      });
      await openOnlyAIWindowTab(win);
      ({ sidebarBrowser } = await openAIWindowSidebar(win));
    });

    afterEach(async () => {
      if (AIWindowUI.isSidebarOpen(win)) {
        AIWindowUI.toggleSidebar(win);
        await waitForSidebarClosed(win);
      }
      await SpecialPowers.popPrefEnv();
      Region._setHomeRegion(originalRegion, false);
    });

    // An agent command (e.g. /watch) renders the monitor card inside the chat
    // browser, so it too must switch the layout to chat-active and put the
    // browser back in the tab order. Previously this only happened in
    // fullpage, so in the sidebar the whole "Create a task" panel was skipped
    // by Tab/Shift+Tab until a click focused it (bug 2073449).
    it("rejoins after an agent command runs", async () => {
      await SpecialPowers.spawn(sidebarBrowser, [], async () => {
        const aiWindow = content.document.querySelector("ai-window");
        Assert.ok(
          !aiWindow.classList.contains("chat-active"),
          "Sidebar starts without the chat layout active"
        );
        const aichatBrowser = await ContentTaskUtils.waitForCondition(
          () => aiWindow.shadowRoot?.querySelector("#aichat-browser"),
          "Wait for #aichat-browser"
        );
        Assert.equal(
          aichatBrowser.getAttribute("tabindex"),
          "-1",
          "#aichat-browser is out of tab order before a command runs"
        );
      });
      await typeInSmartbar(sidebarBrowser, "/watch");
      await waitForPanelOpen(sidebarBrowser);

      await SpecialPowers.spawn(sidebarBrowser, [], async () => {
        const aiWindow = content.document.querySelector("ai-window");
        const smartbar = aiWindow.shadowRoot.querySelector(
          "#ai-window-smartbar"
        );
        smartbar.inputField.view.focus();
        EventUtils.synthesizeKey("KEY_Enter", {}, content);

        await ContentTaskUtils.waitForCondition(
          () => aiWindow.classList.contains("chat-active"),
          "Running /watch switches the sidebar into the chat view"
        );
        Assert.equal(
          aiWindow.shadowRoot
            .querySelector("#aichat-browser")
            .getAttribute("tabindex"),
          null,
          "#aichat-browser rejoins tab order so keyboard users can reach the task panel"
        );
      });
    });
  });
});
