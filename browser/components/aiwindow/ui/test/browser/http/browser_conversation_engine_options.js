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
 * Uses the real engine because MockEngineManager never replaces an engine.
 */
describe("Conversations with different engine options", () => {
  afterEach(async () => {
    await EngineProcess.destroyMLEngine();
  });

  it("finishes a reply when another conversation limits its retries", async () => {
    const replying = Promise.withResolvers();
    const otherAnswered = Promise.withResolvers();

    await MockOpenAIServer.withServer(
      {
        beforeStreamChunk() {
          replying.resolve();
          return otherAnswered.promise;
        },
      },
      async () => {
        const chat = await buildConversation(MODEL_FEATURES.CHAT);
        chat.addUserMessage("hello");
        const reply = (async () => {
          let text = "";
          for await (const chunk of chat.runWithGenerator({
            streamOptions: { enabled: true },
          })) {
            text += chunk.text ?? "";
          }
          return text;
        })();
        await Promise.race([replying.promise, reply]);

        try {
          const other = await buildConversation(MODEL_FEATURES.CHAT, {
            maxRetries: 0,
          });
          other.addUserMessage("suggest something");
          const { finalOutput } = await other.run();
          Assert.equal(finalOutput, "Mock response", "The other is answered");
        } finally {
          // The server can't stop while the first reply waits.
          otherAnswered.resolve();
        }
        Assert.equal(
          await reply,
          "Hello from mock.",
          "The first one still gets its whole reply"
        );
      }
    );
  });
});
