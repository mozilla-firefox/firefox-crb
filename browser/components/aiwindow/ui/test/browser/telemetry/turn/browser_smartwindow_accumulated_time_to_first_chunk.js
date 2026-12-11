/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

describe("Smart Window accumulated time to first chunk", () => {
  const page = useSharedAIWindow({ engine: true });
  const metric = Glean.smartWindow.accumulatedTimeToFirstChunk;
  useTelemetry();

  beforeEach(async () => {
    await typeInSmartbar(page.browser, "Check open tabs");
    await submitSmartbar(page.browser);

    const inputCta = page.smartbar.querySelector("input-cta");
    await waitForAttribute(
      inputCta,
      "action",
      () => inputCta.getAttribute("action") === "stop",
      "The Smartbar starts generating before the mock replies"
    );
  });

  it("records one sum for a tool request and its follow-up", async () => {
    info("The model requests the open-tabs tool before replying with text");
    await page.engine.respondTo({
      purpose: "chat",
      response: [
        {
          text: "",
          toolCalls: [
            {
              id: "first-chunk-test-tool",
              type: "function",
              function: { name: "get_open_tabs", arguments: "{}" },
            },
          ],
        },
        { text: "", finishReason: "tool_calls", timeToFirstOutputChunk: 12.4 },
      ],
    });
    const followUp = await page.engine.captureRequest({ purpose: "chat" });

    Assert.equal(
      metric.testGetValue(),
      undefined,
      "An unfinished turn has no accumulated timing"
    );

    const idle = waitForSmartbarIdle(page.browser);
    followUp.respond([
      "I checked your open tabs.",
      { text: "", finishReason: "stop", timeToFirstOutputChunk: 20.4 },
    ]);
    await idle;

    const completedTurns = Glean.smartWindow.timeToTurnComplete.testGetValue();
    const samples = metric.testGetValue();
    Assert.equal(completedTurns?.length, 1, "The tool turn completed");
    Assert.equal(samples?.length, 1, "The turn records one accumulated timing");
    Assert.equal(
      samples?.[0]?.extra.duration,
      "33",
      "Both request timings are included before rounding"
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

  it("records a request whose first-output duration is zero", async () => {
    const request = await page.engine.captureRequest({ purpose: "chat" });

    const idle = waitForSmartbarIdle(page.browser);
    request.respond([
      "I checked your open tabs.",
      { text: "", finishReason: "stop", timeToFirstOutputChunk: 0 },
    ]);
    await idle;

    Assert.deepEqual(
      metric.testGetValue()?.map(({ extra }) => extra.duration),
      ["0"],
      "Zero is a complete measurement"
    );
  });

  it("omits a turn when the first request has no timing", async () => {
    info("The first model response requests a tool without reporting timing");
    await page.engine.respondToWithToolCall({
      toolName: "get_open_tabs",
      toolParams: {},
    });
    const followUp = await page.engine.captureRequest({ purpose: "chat" });

    const idle = waitForSmartbarIdle(page.browser);
    followUp.respond([
      "I checked your open tabs.",
      { text: "", finishReason: "stop", timeToFirstOutputChunk: 25 },
    ]);
    await idle;

    Assert.equal(
      Glean.smartWindow.timeToTurnComplete.testGetValue()?.length,
      1,
      "Missing timing does not affect successful completion"
    );
    Assert.equal(
      metric.testGetValue(),
      undefined,
      "A later request's timing cannot stand in for the whole turn"
    );
  });
});
