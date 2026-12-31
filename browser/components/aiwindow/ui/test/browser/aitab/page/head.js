/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/* import-globals-from ../../head-common.js */
/* import-globals-from ../head.js */
Services.scriptloader.loadSubScript(
  "chrome://mochitests/content/browser/browser/components/aiwindow/ui/test/browser/aitab/head.js",
  this
);

/**
 * Gives each test in the enclosing `describe` a mocked engine, the AITab
 * prompts in Remote Settings and a new AI Window whose selected tab is the
 * chat.
 *
 * @returns {AIWindowTestPage & {chatTab: ?MozTabbrowserTab}} The running
 *   test's page.
 */
function useAITabGenerationChat() {
  const sandbox = useSandbox();

  beforeEach(() => {
    sandbox.stub(RemoteSettings("ai-window-aitab"), "get").resolves([]);
    _setRemoteClientForTesting({
      get: sandbox
        .stub()
        .resolves([...MOCK_RS_RECORDS, ...AITAB_GENERATION_RECORDS]),
    });
  });

  afterEach(() => {
    page.chatTab = null;
    _setRemoteClientForTesting({ get: async () => MOCK_RS_RECORDS });
  });

  const page = useAIWindowPerTest({ engine: true });

  beforeEach(() => {
    page.chatTab = page.win.gBrowser.selectedTab;
  });

  return page;
}

async function submitAITabPrompt(context, prompt, toolParams, title) {
  const browser = context.chatTab.linkedBrowser;
  await typeInSmartbar(browser, prompt);
  await submitSmartbar(browser);
  await context.engine.respondToWithToolCall({
    toolName: "generate_page",
    toolParams,
  });
  await context.engine.respondTo({
    purpose: "aitab",
    response: JSON.stringify(makeAITabSurface(title)),
  });
  if (toolParams.modify_slug) {
    await context.engine.respondTo({
      purpose: "chat",
      response: "The page has been updated.",
    });
  }
  await waitForSmartbarIdle(
    browser,
    "The smartbar finishes processing the prompt"
  );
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
  await context.engine.respondTo({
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

/**
 * Opens a stored page in a new tab and waits for its header.
 *
 * @param {{open: Function}} tabs
 * @param {string} url - The about:smartpage URL of the page.
 * @returns {Promise<MozBrowser>} The browser showing the page.
 */
async function openPage(tabs, url) {
  const { linkedBrowser } = await tabs.open(url);
  await SpecialPowers.spawn(linkedBrowser, [], async () => {
    await content.customElements.whenDefined("aitab-page");
    const page = content.document.querySelector("aitab-page");
    await ContentTaskUtils.waitForMutationCondition(
      page,
      { attributeFilter: ["status"] },
      () => page.wrappedJSObject.status != "loading"
    );
    Assert.equal(
      page.wrappedJSObject.status,
      "ready",
      "The stored page is loaded"
    );
    await page.wrappedJSObject.updateComplete;
    await page.shadowRoot.querySelector("aitab-header").wrappedJSObject
      .updateComplete;
  });
  return linkedBrowser;
}

/**
 * Sets a property of the page element and waits for the page to follow.
 *
 * @param {MozBrowser} browser
 * @param {string} name
 * @param {any} value
 */
function setOnPage(browser, name, value) {
  return SpecialPowers.spawn(
    browser,
    [name, value],
    async (property, newValue) => {
      const page = content.document.querySelector("aitab-page");
      page.wrappedJSObject[property] = newValue;
      await page.wrappedJSObject.updateComplete;
    }
  );
}

/**
 * Stages a change on the page element, the way a component inside the page
 * would.
 *
 * @param {MozBrowser} browser
 * @param {object} change
 * @returns {Promise<?string>} The message of the error the page threw, or
 *   null when it took the change.
 */
function stageChange(browser, change) {
  return SpecialPowers.spawn(browser, [change], async stagedChange => {
    const page = content.document.querySelector("aitab-page");
    try {
      page.wrappedJSObject.stageChange(Cu.cloneInto(stagedChange, content));
    } catch (error) {
      return error.message;
    }
    await page.wrappedJSObject.updateComplete;
    return null;
  });
}

/**
 * Enters edit mode from the header's Edit page button.
 *
 * @param {MozBrowser} browser
 */
function enterEditMode(browser) {
  return clickHeaderButton(browser, ".aitab-action-edit-labelled");
}

/**
 * Sends the page element a copy of the page it shows, as the parent does with
 * thumbnails for its images, or a revised one.
 *
 * @param {MozBrowser} browser
 * @param {Function} [revise] - Changes the copy before it is sent. A copy with
 *   another `updatedAt` is a new version of the page.
 */
async function sendPage(browser, revise) {
  const sent = await SpecialPowers.spawn(browser, [], () =>
    JSON.parse(
      JSON.stringify(
        content.document.querySelector("aitab-page").wrappedJSObject.page
      )
    )
  );
  revise?.(sent);

  await SpecialPowers.spawn(browser, [sent], async detail => {
    const page = content.document.querySelector("aitab-page");
    content.dispatchEvent(
      new content.CustomEvent("AITab:RefreshPageData", {
        detail: Cu.cloneInto(detail, content),
      })
    );
    await page.wrappedJSObject.updateComplete;
    await page.shadowRoot.querySelector("aitab-header").wrappedJSObject
      .updateComplete;
  });
}

/**
 * Lists a block of its own before the header of a page, for sendPage.
 *
 * @param {object} page
 */
function addBlockBeforeHeader(page) {
  page.children.unshift({
    component: "TextBlock",
    lead: "Listed before the header",
    paragraphs: ["A paragraph."],
  });
}

/**
 * Tells the page element that its page is gone.
 *
 * @param {MozBrowser} browser
 */
function sendNoPage(browser) {
  return SpecialPowers.spawn(browser, [], async () => {
    content.dispatchEvent(new content.CustomEvent("AITab:RefreshPageData"));
    await content.document.querySelector("aitab-page").wrappedJSObject
      .updateComplete;
  });
}

/**
 * Clicks one of the header's buttons and waits for the page to follow.
 *
 * @param {MozBrowser} browser
 * @param {string} selector - Selects the button inside the header.
 */
function clickHeaderButton(browser, selector) {
  return SpecialPowers.spawn(browser, [selector], async buttonSelector => {
    const page = content.document.querySelector("aitab-page");
    const header = page.shadowRoot.querySelector("aitab-header");
    const button = header.shadowRoot.querySelector(buttonSelector);
    // Each moz-button schedules its own first render, and has no hit area
    // until then.
    await button.wrappedJSObject.updateComplete;

    EventUtils.synthesizeMouseAtCenter(button, {}, content);
    await page.wrappedJSObject.updateComplete;
    await header.wrappedJSObject.updateComplete;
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
