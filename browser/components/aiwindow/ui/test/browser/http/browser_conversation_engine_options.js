/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { buildConversation } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/PromptLoader.sys.mjs"
);
const { EngineProcess } = ChromeUtils.importESModule(
  "chrome://global/content/ml/EngineProcess.sys.mjs"
);

/**
 * Uses the real engine because the API client's own retries never reach
 * MockEngineManager.
 */
describe("Conversations with different engine options", () => {
  beforeEach(async () => {
    await EngineProcess.destroyMLEngine();
  });

  afterEach(async () => {
    await EngineProcess.destroyMLEngine();
  });

  it("retries a chat's request after another conversation turned retries off", async () => {
    let requestCount = 0;

    await MockOpenAIServer.withServer(
      { failedRequests: 1, onRequest: () => requestCount++ },
      async () => {
        await buildConversation(MODEL_FEATURES.CHAT, { maxRetries: 0 });
        const chat = await buildConversation(MODEL_FEATURES.CHAT);
        chat.addUserMessage("hello");

        const { finalOutput } = await chat.run();

        Assert.equal(finalOutput, "Mock response", "The chat gets its reply");
        Assert.equal(requestCount, 2, "The failed request was sent again");
      }
    );
  });

  it("doesn't retry for a conversation that turned retries off after a chat", async () => {
    let requestCount = 0;

    await MockOpenAIServer.withServer(
      { failedRequests: 1, onRequest: () => requestCount++ },
      async () => {
        await buildConversation(MODEL_FEATURES.CHAT);
        const other = await buildConversation(MODEL_FEATURES.CHAT, {
          maxRetries: 0,
        });
        other.addUserMessage("suggest something");

        await Assert.rejects(
          other.run(),
          /503 status code/,
          "The failure reaches the caller"
        );

        Assert.equal(requestCount, 1, "The failed request wasn't sent again");
      }
    );
  });
});
