/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/* import-globals-from head.js */

const { ConversationStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/ConversationStore.sys.mjs"
);

const SOURCE_URL =
  "https://example.com/browser/browser/components/aiwindow/ui/test/browser/smartbar/test_context_url_page.html";
const PROMPT = "Create a page about this source";
const RAW_PAGE_CONTENT =
  "Private source text passed inline to page generation.";
const GENERATION_ARGUMENTS = {
  url_list: [SOURCE_URL],
  focus: "Source summary",
};
const SURFACE = makeAITabSurface("Source summary");
const SHARE_PAGES_L10N_ID = "smartpage-feedback-include-page-content";
const FEEDBACK_BUTTONS = {
  positive: () =>
    document
      .querySelector("aitab-page")
      .shadowRoot.querySelector('[data-l10n-id="aiwindow-thumbs-up"]'),
  negative: () =>
    document
      .querySelector("aitab-page")
      .shadowRoot.querySelector('[data-l10n-id="aiwindow-thumbs-down"]'),
};
const FEEDBACK_SELECTORS = {
  previewToggle: ".tile-header",
  preview: ".textbox-input",
  sharePages: ".content-toggle-label input",
  sharePagesLabel: ".content-toggle-label span",
  submit: 'button[value="primary_button"]',
  incorrectReason: 'label[for="incorrect-or-misleading"]',
  explanation: "textarea",
};

describe("When sending AITab feedback", () => {
  usePrefs([
    ["browser.smartwindow.aitab.enabled", true],
    ["browser.newtabpage.activity-stream.telemetry", true],
  ]);

  beforeEach(() => {
    _clearRemoteClientForTesting();
    _setLoadPromptForTesting(null);
  });

  afterEach(async () => {
    try {
      await Promise.all([
        AITabStore.destroyDatabase(),
        ChatStore.destroyDatabase(),
        ConversationStore.destroyDatabase(),
      ]);
    } finally {
      _setRemoteClientForTesting({ get: async () => MOCK_RS_RECORDS });
      _setLoadPromptForTesting(async () => "Test system prompt.");
    }
  });

  const context = useAIWindowPerTest({ engine: true });

  beforeEach(async () => {
    context.chatTab = context.win.gBrowser.selectedTab;
    const viewerURL = await createTestAITab(context, "Source summary", {
      prompt: PROMPT,
      toolParams: {
        ...GENERATION_ARGUMENTS,
        raw_content: RAW_PAGE_CONTENT,
      },
    });
    context.pageTab = await openGeneratedAITab(context, viewerURL);
    Services.fog.testResetFOG();
  });

  afterEach(() => {
    if (context.dialog && !context.dialog.closed) {
      context.dialog.close();
    }
  });

  it("previews and submits the chat and tool conversation from positive feedback", async () => {
    const dialog = await openPageFeedback(
      context.pageTab.linkedBrowser,
      FEEDBACK_BUTTONS.positive
    );
    context.dialog = dialog;
    await clickFeedbackControl(dialog, FEEDBACK_SELECTORS.previewToggle);
    Assert.equal(
      dialog.document
        .querySelector(FEEDBACK_SELECTORS.sharePagesLabel)
        .getAttribute("data-l10n-id"),
      SHARE_PAGES_L10N_ID,
      "Positive Smart Page feedback uses the label for sharing created and referenced pages"
    );
    const [sharingMessage] = await dialog.document.l10n.formatMessages([
      { id: SHARE_PAGES_L10N_ID },
    ]);
    Assert.ok(
      sharingMessage?.value,
      "The positive feedback dialog can resolve its page-sharing label from Fluent"
    );
    const preview = await readFeedbackPreview(dialog);
    Assert.ok(
      preview.log.some(message => message.content.body?.text === PROMPT),
      "The report includes the user's chat request"
    );
    Assert.equal(
      getGenerationArguments(preview).raw_content,
      RAW_PAGE_CONTENT,
      "The preview's generation arguments include raw_content with the original page content"
    );
    Assert.ok(
      preview.tool_conversation.log.some(message =>
        message.content.includes("Test page for context URL chip")
      ),
      "The report includes the source text sent to the generation model"
    );
    Assert.ok(
      preview.tool_conversation.log.some(
        message => message.content === JSON.stringify(SURFACE)
      ),
      "The report includes the generated page JSON"
    );

    const submitted = waitForFeedbackSubmission();
    await clickFeedbackControl(dialog, FEEDBACK_SELECTORS.submit);
    const report = await submitted;
    Assert.deepEqual(
      report.toolConversation,
      preview.tool_conversation,
      "Submitting with page sharing enabled sends the tool conversation shown in the preview"
    );
    Assert.deepEqual(
      getGenerationArguments(report.chat),
      { ...GENERATION_ARGUMENTS, raw_content: RAW_PAGE_CONTENT },
      "With page sharing enabled, the submitted generation arguments include page content in raw_content"
    );
  });

  it("excludes the tool conversation when the user disables page sharing", async () => {
    const dialog = await openPageFeedback(
      context.pageTab.linkedBrowser,
      FEEDBACK_BUTTONS.positive
    );
    context.dialog = dialog;
    await clickFeedbackControl(dialog, FEEDBACK_SELECTORS.previewToggle);

    await clickFeedbackControl(dialog, FEEDBACK_SELECTORS.sharePages);
    const preview = await readFeedbackPreview(dialog, false);
    Assert.ok(
      preview.log.some(message => message.content.body?.text === PROMPT),
      "Disabling page sharing preserves the user's chat request in the preview"
    );
    Assert.deepEqual(
      getGenerationArguments(preview),
      GENERATION_ARGUMENTS,
      "The filtered preview removes inline page content and preserves other generation arguments"
    );

    const submitted = waitForFeedbackSubmission();
    await clickFeedbackControl(dialog, FEEDBACK_SELECTORS.submit);
    const report = await submitted;
    Assert.equal(
      report.toolConversation,
      null,
      "Disabling page sharing excludes source content and tool conversation from the submission"
    );
    Assert.ok(
      report.chat.log.some(message => message.content.body?.text === PROMPT),
      "The submission still includes the user's chat request"
    );
    Assert.deepEqual(
      getGenerationArguments(report.chat),
      GENERATION_ARGUMENTS,
      "The submitted chat excludes inline page content and preserves other generation arguments"
    );
  });

  it("submits the selected reason and explanation from negative feedback", async () => {
    const dialog = await openPageFeedback(
      context.pageTab.linkedBrowser,
      FEEDBACK_BUTTONS.negative
    );
    context.dialog = dialog;
    await clickFeedbackControl(dialog, FEEDBACK_SELECTORS.incorrectReason);
    Assert.equal(
      dialog.document
        .querySelector(FEEDBACK_SELECTORS.sharePagesLabel)
        .getAttribute("data-l10n-id"),
      SHARE_PAGES_L10N_ID,
      "Negative Smart Page feedback uses the label for sharing created and referenced pages"
    );
    const [sharingMessage] = await dialog.document.l10n.formatMessages([
      { id: SHARE_PAGES_L10N_ID },
    ]);
    Assert.ok(
      sharingMessage?.value,
      "The negative feedback dialog can resolve its page-sharing label from Fluent"
    );
    const textarea = dialog.document.querySelector(
      FEEDBACK_SELECTORS.explanation
    );
    textarea.focus();
    EventUtils.sendString("The summary is incorrect", dialog);

    const submitted = waitForFeedbackSubmission("TEXT_INPUT");
    await clickFeedbackControl(dialog, FEEDBACK_SELECTORS.submit);
    const report = await submitted;
    Assert.equal(
      report.reasons,
      "incorrect-or-misleading",
      "The submission includes the user's selected feedback reason"
    );
    Assert.equal(
      report.input,
      "The summary is incorrect",
      "The submission includes the user's explanation"
    );
  });
});

/**
 * Reads generate_page arguments from a feedback report.
 *
 * @param {object} chat - Report containing a log of chat messages.
 * @returns {object} Arguments recorded for the page-generation call.
 */
function getGenerationArguments(chat) {
  for (const message of chat.log) {
    const toolCall = message.content.body?.tool_calls?.find(
      call => call.function.name === "generate_page"
    );
    if (toolCall) {
      return JSON.parse(toolCall.function.arguments);
    }
  }
  throw new Error(
    "The feedback report does not contain a generate_page tool call"
  );
}

/**
 * Opens feedback by clicking a generated page's thumb button.
 *
 * @param {MozBrowser} browser - Generated page.
 * @param {Function} getButton - Finds the feedback button in the page process.
 * @returns {Promise<Window>} The loaded feedback dialog.
 */
async function openPageFeedback(browser, getButton) {
  await SpecialPowers.spawn(browser, [], async () => {
    await content.customElements.whenDefined("aitab-page");
    const page = content.document.querySelector("aitab-page");
    await ContentTaskUtils.waitForMutationCondition(
      page.shadowRoot,
      { childList: true, subtree: true },
      () => page.shadowRoot.querySelector(".aitab-feedback")
    );
    page.shadowRoot.querySelector(".aitab-feedback").scrollIntoView();
  });
  const loaded = TestUtils.topicObserved("subdialog-loaded");
  await BrowserTestUtils.synthesizeMouseAtCenter(getButton, {}, browser);
  const [dialog] = await loaded;
  return dialog;
}

/**
 * Clicks a feedback control once it is available.
 *
 * @param {Window} dialog - Feedback dialog.
 * @param {string} selector - Control's CSS selector.
 */
async function clickFeedbackControl(dialog, selector) {
  await BrowserTestUtils.waitForMutationCondition(
    dialog.document.body,
    { childList: true, subtree: true },
    () => dialog.document.querySelector(selector)
  );
  const control = dialog.document.querySelector(selector);
  control.click();
}

/**
 * Reads the report preview after it reflects the page-sharing setting.
 *
 * @param {Window} dialog - Feedback dialog.
 * @param {boolean} sharePages - Whether page sharing is enabled.
 * @returns {Promise<object>} The displayed report.
 */
async function readFeedbackPreview(dialog, sharePages = true) {
  await BrowserTestUtils.waitForMutationCondition(
    dialog.document.body,
    { childList: true, subtree: true, characterData: true },
    () => {
      const preview = dialog.document.querySelector(FEEDBACK_SELECTORS.preview);
      return (
        preview &&
        preview.textContent.includes("tool_conversation") === sharePages
      );
    }
  );
  return JSON.parse(
    dialog.document.querySelector(FEEDBACK_SELECTORS.preview).textContent
  );
}

/**
 * Captures the submission's feedback metrics through its final expected event.
 *
 * @param {string} [lastEvent] - Final event expected from submitting the form.
 * @returns {Promise<object>} The submitted feedback metrics.
 */
function waitForFeedbackSubmission(lastEvent = "CLICK_BUTTON") {
  return new Promise(resolve => {
    const report = {};
    function onSubmit() {
      const event = Glean.microsurvey.event.testGetValue();
      const source = Glean.microsurvey.eventSource.testGetValue();
      if (event === "CLICK_BUTTON" && source === "primary_button") {
        report.toolConversation =
          Glean.microsurveySmartWindow.toolConversation.testGetValue();
        report.chat = Glean.microsurveySmartWindow.chat.testGetValue();
      } else if (event === "SELECT_CHECKBOX") {
        report.reasons = source;
      } else if (event === "TEXT_INPUT") {
        report.input = Glean.microsurvey.eventInputValue.testGetValue();
      }
      if (
        event === lastEvent &&
        (event !== "CLICK_BUTTON" || source === "primary_button")
      ) {
        resolve(report);
      } else {
        GleanPings.microsurvey.testBeforeNextSubmit(onSubmit);
      }
    }
    GleanPings.microsurvey.testBeforeNextSubmit(onSubmit);
  });
}
