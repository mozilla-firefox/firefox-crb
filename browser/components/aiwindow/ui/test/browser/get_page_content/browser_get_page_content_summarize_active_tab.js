/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const PROMPT = "In one plain sentence, summarize this page.";
const SUMMARY = "The page explains how to make tomato soup.";

describe("summarizing the active tab from the sidebar", () => {
  const testWindow = useAIWindowPerTest({ engine: true });

  it("tells the model which page is open, lets it read the page and shows its summary", async () => {
    const page = MLTestUtils.serveHTML().html`
      <title>Tomato Soup</title>
      <h1>Tomato Soup</h1>
      <p>Simmer the tomatoes and the onion for twenty minutes, then blend.</p>
    `;
    onTestFinished(() => page.cleanup());
    const { sidebarBrowser } = await openAIWindowSidebar(
      testWindow.win,
      page.url
    );
    await testWindow.engine.respondTo({
      purpose: "convo-starters-sidebar",
      response: "A suggested conversation starter.",
    });

    await typeInSmartbar(sidebarBrowser, PROMPT);
    await submitSmartbar(sidebarBrowser);

    const { request } = await testWindow.engine.captureRequest({
      purpose: "chat",
    });
    const token = getChatConversation(sidebarBrowser).urlToToken.get(page.url);
    if (!token) {
      throw new Error("The active tab should have a URL token.");
    }
    const activeTabToken = `§url_token: ${token}§`;
    Assert.ok(
      request.args.some(message => message.content.includes(activeTabToken)),
      "The model is given a URL token for the active tab, so it can ask to read it."
    );

    await testWindow.engine.respondToWithToolCall({
      toolName: GetPageContentTool.name,
      toolParams: { url_list: [activeTabToken] },
    });

    const followUp = await testWindow.engine.captureRequest({
      purpose: "chat",
    });
    const pageContent = followUp.request.args.find(
      message =>
        message.role === "tool" && message.name === GetPageContentTool.name
    );
    if (!pageContent) {
      throw new Error("The model should be sent the get_page_content result.");
    }
    Assert.stringContains(
      pageContent.content,
      "Simmer the tomatoes and the onion",
      "The model is given the text of the page in the active tab."
    );

    followUp.respond(SUMMARY);
    await testWindow.engine.respondTo({
      purpose: "title-generation",
      response: "Tomato soup",
    });

    const rendered = await waitForAssistantReply(sidebarBrowser);
    Assert.equal(
      rendered.message,
      SUMMARY,
      "The sidebar chat shows the model's summary."
    );
  });
});
