/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

/* import-globals-from head.js */

const AITAB_PROMPT_VERSION = promptRecordVersion("aitab");

const AITAB_GENERATION_RECORDS = [
  {
    kind: "params",
    feature: "aitab",
    model: "test-model",
    service_type: "ai",
    purpose: "aitab",
    parameters: {},
    modules: [
      { name: "system-instructions", version: AITAB_PROMPT_VERSION },
      { name: "user-data", version: AITAB_PROMPT_VERSION },
    ],
    version: AITAB_PROMPT_VERSION,
    is_default: true,
  },
  {
    kind: "module",
    feature: "aitab",
    module: "system-instructions",
    model: "test-model",
    prompts: "Create a page using these components:\n{schemas}",
    version: AITAB_PROMPT_VERSION,
  },
  {
    kind: "module",
    feature: "aitab",
    module: "user-data",
    model: "test-model",
    prompts: "Focus: {focus}\n{pageContent}",
    version: AITAB_PROMPT_VERSION,
  },
];

function setupAITabGenerationMocks(context) {
  const { MockEngineManager } = ChromeUtils.importESModule(
    "resource://testing-common/AIWindowTestUtils.sys.mjs"
  );
  const { RemoteSettings } = ChromeUtils.importESModule(
    "resource://services-settings/remote-settings.sys.mjs"
  );

  context.sandbox = sinon.createSandbox();
  context.sandbox.stub(RemoteSettings("ai-window-aitab"), "get").resolves([]);
  _setRemoteClientForTesting({
    get: context.sandbox
      .stub()
      .resolves([...MOCK_RS_RECORDS, ...AITAB_GENERATION_RECORDS]),
  });
  context.restoreSignIn = skipSignIn();
  context.mockEngine = new MockEngineManager();
}

async function openAITabGenerationChat(context) {
  context.win = await openAIWindow();
  context.chatTab = context.win.gBrowser.selectedTab;
}

async function cleanupAITabGeneration(context) {
  try {
    if (context.win && !context.win.closed) {
      await BrowserTestUtils.closeWindow(context.win);
    }
  } finally {
    await context.mockEngine?.cleanupMocks();
    context.restoreSignIn?.();
    context.sandbox?.restore();
    _setRemoteClientForTesting({ get: async () => MOCK_RS_RECORDS });
  }
}

function makeAITabSurface(title) {
  return {
    components: [
      { id: "root", component: "Page", header: "header", children: [] },
      { id: "header", component: "Header", title },
    ],
    dataModel: {},
  };
}

async function waitForAITabReadyCard(browser, title) {
  const chatBrowser = await getAichatBrowser(browser);
  return TestUtils.waitForCondition(async () => {
    return SpecialPowers.spawn(chatBrowser, [title], async expectedTitle => {
      const chatContent = content.document.querySelector("ai-chat-content");
      const card = Array.from(
        chatContent?.shadowRoot.querySelectorAll("aitab-tool-ui") ?? []
      ).at(-1);
      if (!card) {
        return null;
      }

      await card.wrappedJSObject.updateComplete;
      if (
        card.wrappedJSObject.state !== "choose" ||
        card.wrappedJSObject.title !== expectedTitle
      ) {
        return null;
      }
      return card.wrappedJSObject.viewerURL;
    });
  }, `The generated page card shows "${title}"`);
}

async function waitForAITabPromptComplete(browser) {
  await SpecialPowers.spawn(browser, [], async () => {
    const aiWindow = content.document.querySelector("ai-window");
    const smartbar = aiWindow.shadowRoot.querySelector("#ai-window-smartbar");
    const inputCta = smartbar.querySelector("input-cta");
    await ContentTaskUtils.waitForCondition(
      () => inputCta.getAttribute("action") !== "stop",
      "The smartbar finishes processing the prompt"
    );
  });
}

async function submitAITabPrompt(context, prompt, toolParams, title) {
  const browser = context.chatTab.linkedBrowser;
  await typeInSmartbar(browser, prompt);
  await submitSmartbar(browser);
  await context.mockEngine.respondToWithToolCall({
    toolName: "generate_page",
    toolParams,
  });
  await context.mockEngine.respondTo({
    purpose: "aitab",
    response: JSON.stringify(makeAITabSurface(title)),
  });
  if (toolParams.modify_slug) {
    await context.mockEngine.respondTo({
      purpose: "chat",
      response: "The page has been updated.",
    });
  }
  await waitForAITabPromptComplete(browser);
}

async function createTestAITab(context, title) {
  await submitAITabPrompt(
    context,
    `Create a page about Lisbon hotels with the heading "${title}".`,
    {
      raw_content: "Compare hotels in Lisbon for a weekend visit.",
      focus: title,
    },
    title
  );
  await context.mockEngine.respondTo({
    purpose: "title-generation",
    response: "Lisbon hotels",
  });
  return waitForAITabReadyCard(context.chatTab.linkedBrowser, title);
}

async function reviseTestAITab(context, viewerURL, title) {
  await submitAITabPrompt(
    context,
    `Change the page heading to "${title}".`,
    {
      modify_slug: new URL(viewerURL).searchParams.get("page"),
      modify_instructions: `Change the heading to "${title}".`,
    },
    title
  );
}

async function openGeneratedAITab(context, viewerURL) {
  const opened = BrowserTestUtils.waitForNewTab(
    context.win.gBrowser,
    viewerURL,
    true
  );
  const chatBrowser = await getAichatBrowser(context.chatTab.linkedBrowser);
  await SpecialPowers.spawn(chatBrowser, [], () => {
    const chatContent = content.document.querySelector("ai-chat-content");
    const card = Array.from(
      chatContent.shadowRoot.querySelectorAll("aitab-tool-ui")
    ).at(-1);
    card.shadowRoot
      .querySelector('[data-l10n-id="smartwindow-aitab-open-new"]')
      .click();
  });
  return opened;
}

async function selectAITabTestTab(tab) {
  const win = tab.documentGlobal;
  tab.scrollIntoView({ behavior: "instant" });
  await BrowserTestUtils.switchTab(win.gBrowser, () => {
    EventUtils.synthesizeMouseAtCenter(tab, {}, win);
  });
  Assert.equal(win.gBrowser.selectedTab, tab, "The clicked tab becomes active");
}

async function waitForAITabHeading(tab, title) {
  await SpecialPowers.spawn(tab.linkedBrowser, [title], async expectedTitle => {
    await ContentTaskUtils.waitForCondition(() => {
      const page = content.document.querySelector("aitab-page");
      const header = page?.shadowRoot?.querySelector("aitab-header");
      return (
        header?.shadowRoot?.querySelector("h1")?.textContent === expectedTitle
      );
    }, `The page renders the heading "${expectedTitle}"`);
  });
}

const PAGE_CONFIG = {
  component: "Page",
  children: [
    {
      id: "hdr",
      component: "Header",
      eyebrow: "From your open tabs",
      title: "Hotels in Lisbon",
      subhead: "4 options gathered from your open tabs",
    },
    {
      id: "note",
      component: "TextBlock",
      lead: "What you are comparing",
      paragraphs: [],
    },
    { id: "plan", component: "Timeline", title: "Booking plan", items: [] },
    { id: "unknown", component: "NotAComponent", title: "Unknown component" },
    { id: "untyped", title: "A block with no component" },
  ],
};

/**
 * Returns the tab's Smart Page creation infobar with the given value.
 *
 * @param {MozTabbrowserTab} tab
 * @param {"aitab-creating"|"aitab-ready"|"aitab-failed"} value
 * @returns {?Element}
 */
function getAITabNotification(tab, value) {
  return tab.documentGlobal.gBrowser
    .getNotificationBox(tab.linkedBrowser)
    .getNotificationWithValue(value);
}

/**
 * Activates a Create Smart Page trigger and resolves once the selected tab
 * shows the creating infobar.
 *
 * @param {Window} win - Browser window containing the trigger.
 * @param {() => (void|Promise<void>)} activate - Activates the UI trigger.
 * @returns {Promise<MozTabbrowserTab>} The tab showing the infobar.
 */
async function activateAndWaitForAITabCreation(win, activate) {
  const tab = win.gBrowser.selectedTab;
  const tabCount = win.gBrowser.tabs.length;
  await activate();
  await TestUtils.waitForCondition(
    () => getAITabNotification(tab, "aitab-creating"),
    "Wait for the selected tab to show the creating infobar"
  );
  Assert.equal(win.gBrowser.tabs.length, tabCount, "No tab opens");
  Assert.equal(win.gBrowser.selectedTab, tab, "The tab stays selected");
  Assert.ok(
    !AIWindow.getActiveConversation(win)?.messageCount,
    "The tab's chat is left alone"
  );
  return tab;
}

/**
 * Answers the generation a Create Smart Page trigger started, then checks the
 * page was built from the expected URLs in order and the tab offers to open it.
 *
 * @param {MozTabbrowserTab} tab - Tab showing the creating infobar.
 * @param {string[]} urls - Expected source URLs, in order.
 * @param {MockEngineManager} mockEngineManager - Mock handling the request.
 * @returns {Promise<void>}
 */
async function assertAITabCreatedFrom(tab, urls, mockEngineManager) {
  const { AITabStore } = ChromeUtils.importESModule(
    "moz-src:///browser/components/aiwindow/ui/modules/AITabStore.sys.mjs"
  );
  const create = sinon.spy(AITabStore, "create");
  try {
    const title = "Page from tabs";
    await mockEngineManager.respondTo({
      purpose: "aitab",
      response: JSON.stringify(makeAITabSurface(title)),
    });
    const ready = await TestUtils.waitForCondition(
      () => getAITabNotification(tab, "aitab-ready"),
      "Wait for the tab to show the ready infobar"
    );
    Assert.ok(
      !getAITabNotification(tab, "aitab-creating"),
      "The creating infobar is gone"
    );
    Assert.deepEqual(
      ready.messageL10nArgs,
      { title },
      "The ready infobar names the page"
    );
    Assert.deepEqual(
      create.lastCall.args[0].context.urlsUsed.map(source => source.url),
      urls,
      "The page is built from the expected URLs, in order"
    );
  } finally {
    create.restore();
  }
}

/**
 * Opens a tab's context menu with a right-click and waits until it is shown.
 *
 * @param {Window} win - Browser window containing the tab.
 * @param {MozTabbrowserTab} tab - Tab whose context menu to open.
 * @returns {Promise<XULPopupElement>} The open tab context menu.
 */
async function openTabContextMenu(win, tab) {
  tab.scrollIntoView({ behavior: "instant" });
  const menu = win.document.getElementById("tabContextMenu");
  const shown = BrowserTestUtils.waitForPopupEvent(menu, "shown");
  EventUtils.synthesizeMouseAtCenter(
    tab,
    { type: "contextmenu", button: 2 },
    win
  );
  await shown;
  return menu;
}

/**
 * Runs a menu item's action and waits for its popup to close.
 *
 * @param {XULPopupElement} menu - Open popup containing the item.
 * @param {Element} item - Menu item whose action to run.
 * @returns {Promise<void>}
 */
async function activateItemAndWait(menu, item) {
  const hidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
  menu.activateItem(item);
  await hidden;
}
