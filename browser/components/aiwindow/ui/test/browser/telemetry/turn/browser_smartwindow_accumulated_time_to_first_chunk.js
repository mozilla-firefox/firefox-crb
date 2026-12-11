/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

describe("Smart Window accumulated time to first chunk", () => {
  const page = useSharedAIWindow({ engine: true });
  const metric = Glean.smartWindow.accumulatedTimeToFirstChunk;
  useTelemetry();
  const sandbox = useSandbox();

  beforeEach(async () => {
    await typeInSmartbar(page.browser, "Check open tabs");
  });

  it("adds the wait for the tool call and the wait for the final reply", async () => {
    const receiveResponse = sandbox.spy(
      ChatConversation.prototype,
      "receiveResponse"
    );

    await submitSmartbar(page.browser);

    info("The model requests the open-tabs tool before replying with text");
    await page.engine.respondToWithToolCall({
      toolName: "get_open_tabs",
      toolParams: {},
    });
    const followUp = await page.engine.captureRequest({ purpose: "chat" });

    Assert.equal(
      metric.testGetValue(),
      undefined,
      "An unfinished turn has no accumulated timing"
    );

    info("The model replies after receiving the tool result");
    const idle = waitForSmartbarIdle(page.browser);
    followUp.respond([
      "I checked your open tabs.",
      { text: "", finishReason: "stop" },
    ]);
    await idle;

    const responses = await Promise.all(receiveResponse.returnValues);
    const [toolWait, replyWait] = responses.map(
      response => response.timeToFirstOutputChunk
    );
    if (responses.length !== 2 || toolWait == null || replyWait == null) {
      throw new Error("Expected a measured wait for each model response");
    }

    const completedTurns = Glean.smartWindow.timeToTurnComplete.testGetValue();
    const samples = metric.testGetValue();
    Assert.equal(completedTurns?.length, 1, "The tool turn completed");
    Assert.equal(samples?.length, 1, "The turn records one accumulated timing");
    Assert.equal(
      samples?.[0]?.extra.duration,
      String(Math.round(toolWait + replyWait)),
      "The recorded duration includes the waits for both responses"
    );
    Assert.equal(
      samples?.[0]?.extra.model_request_count,
      "2",
      "The tool-call response and the follow-up count as separate requests"
    );
    Assert.equal(
      samples?.[0]?.extra.request_id,
      completedTurns?.[0]?.extra.request_id,
      "The timing belongs to the completed turn"
    );
  });

  it("records a single text response without timing metadata", async () => {
    await submitSmartbar(page.browser);
    const request = await page.engine.captureRequest({ purpose: "chat" });

    info("The model responds with text only");
    const idle = waitForSmartbarIdle(page.browser);
    request.respond([
      "I checked your open tabs.",
      { text: "", finishReason: "stop" },
    ]);
    await idle;

    Assert.deepEqual(
      metric.testGetValue()?.map(({ extra }) => extra.model_request_count),
      ["1"],
      "The frontend records one model request"
    );
  });

  it("omits a turn when one model request produces no output", async () => {
    await submitSmartbar(page.browser);

    info("The model requests the open-tabs tool");
    await page.engine.respondToWithToolCall({
      toolName: "get_open_tabs",
      toolParams: {},
    });
    const followUp = await page.engine.captureRequest({ purpose: "chat" });

    info("The follow-up response ends without output");
    const idle = waitForSmartbarIdle(page.browser);
    followUp.respond([{ text: "", finishReason: "stop" }]);
    await idle;

    Assert.equal(
      Glean.smartWindow.timeToTurnComplete.testGetValue()?.length,
      1,
      "The turn completed even though the follow-up had no output"
    );
    Assert.equal(
      metric.testGetValue(),
      undefined,
      "The tool request's timing cannot stand in for the whole turn"
    );
  });
});
