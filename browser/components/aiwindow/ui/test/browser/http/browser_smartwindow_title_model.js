/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  IntentClassifier:
    "moz-src:///browser/components/aiwindow/models/IntentClassifier.sys.mjs",
});

const TITLE = "Trip Planning";

const CASES = [
  {
    modelChoice: "3",
    titleRecordModel: "generic",
    chatModel: "mistral-small-2603",
    titleModel: "mistral-small-2603",
  },
  {
    modelChoice: "1",
    titleRecordModel: "generic",
    chatModel: "gemini-3.1-flash-lite",
    titleModel: "gemini-3.1-flash-lite",
  },
  {
    modelChoice: "3",
    titleRecordModel: "qwen38-flash-next",
    chatModel: "mistral-small-2603",
    titleModel: "qwen38-flash-next",
  },
  {
    modelChoice: "1",
    tabModelChoice: "3",
    titleRecordModel: "generic",
    chatModel: "mistral-small-2603",
    titleModel: "mistral-small-2603",
  },
];

describe("Smart Window chat title model", () => {
  const sb = useSandbox();

  beforeEach(() => {
    sb.stub(lazy.IntentClassifier, "getPromptIntent").resolves("chat");
  });

  for (const {
    modelChoice,
    tabModelChoice,
    titleRecordModel,
    chatModel,
    titleModel,
  } of CASES) {
    it(`titles a ${chatModel} chat on ${titleModel} when the title record is ${titleRecordModel}${tabModelChoice ? " and the tab switched model" : ""}`, async () => {
      await SpecialPowers.pushPrefEnv({
        set: [["browser.smartwindow.firstrun.modelChoice", modelChoice]],
        clear: [["browser.smartwindow.model"]],
      });
      _setRemoteClientForTesting({
        get: async () =>
          MOCK_RS_RECORDS.map(record =>
            record.feature === "title-generation"
              ? { ...record, model: titleRecordModel }
              : record
          ),
      });
      const requests = [];
      try {
        await MockOpenAIServer.withChatWindow(
          {
            streamChunks: ["Here are some ideas."],
            completion: TITLE,
            onRequest: body => requests.push(body),
          },
          async ({ browser }) => {
            if (tabModelChoice) {
              await switchSmartbarModel(browser, tabModelChoice);
            }
            await typeInSmartbar(browser, "help me plan a trip");
            await submitSmartbar(browser);

            const aiWindow = browser.contentDocument.querySelector("ai-window");
            await TestUtils.waitForCondition(
              () => aiWindow.conversation?.title === TITLE,
              "Wait for the generated title"
            );

            Assert.deepEqual(
              requests.map(({ model, stream }) => ({
                model,
                stream: !!stream,
              })),
              [
                { model: chatModel, stream: true },
                { model: titleModel, stream: false },
              ],
              "The chat streams from the chosen model and the title request goes to the expected model"
            );
          }
        );
      } finally {
        _setRemoteClientForTesting({ get: async () => MOCK_RS_RECORDS });
        await SpecialPowers.popPrefEnv();
      }
    });
  }

  it("titles on the chat's model choice when the tab switches model mid-reply", async () => {
    await SpecialPowers.pushPrefEnv({
      set: [["browser.smartwindow.firstrun.modelChoice", "3"]],
      clear: [["browser.smartwindow.model"]],
    });
    _setRemoteClientForTesting({
      get: async () =>
        MOCK_RS_RECORDS.map(record =>
          record.feature === "title-generation"
            ? { ...record, model: "generic" }
            : record
        ),
    });
    const replyStarted = Promise.withResolvers();
    const resumeReply = Promise.withResolvers();
    try {
      await MockOpenAIServer.withChatWindow(
        {
          streamChunks: ["Here are ", "some ideas."],
          completion: TITLE,
          beforeStreamChunk: index => {
            if (index === 1) {
              replyStarted.resolve();
              return resumeReply.promise;
            }
            return undefined;
          },
        },
        async ({ browser, buildStub }) => {
          await typeInSmartbar(browser, "help me plan a trip");
          await submitSmartbar(browser);
          await replyStarted.promise;
          await switchSmartbarModel(browser, "1");
          resumeReply.resolve();

          const aiWindow = browser.contentDocument.querySelector("ai-window");
          await TestUtils.waitForCondition(
            () => aiWindow.conversation?.title === TITLE,
            "Wait for the generated title"
          );

          const titleBuild = buildStub
            .getCalls()
            .find(call => call.args[0].feature === "title-generation");
          Assert.deepEqual(
            {
              model: titleBuild.args[0].model,
              modelChoiceId: titleBuild.args[0].modelChoiceId,
            },
            { model: "mistral-small-2603", modelChoiceId: "3" },
            "The title uses the model and model choice the reply ran on"
          );
        }
      );
    } finally {
      _setRemoteClientForTesting({ get: async () => MOCK_RS_RECORDS });
      await SpecialPowers.popPrefEnv();
    }
  });
});
