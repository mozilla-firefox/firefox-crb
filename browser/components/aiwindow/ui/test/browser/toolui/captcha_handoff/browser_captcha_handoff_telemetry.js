/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { ProfilerTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/ProfilerTestUtils.sys.mjs"
);

describe("Captcha hand-off telemetry", () => {
  let mockEngineManager;
  let win;
  let sidebarBrowser;

  beforeEach(async () => {
    await fetch(`${GATE_URL}?reset`);
    mockEngineManager = new MockEngineManager();
    ({ win, sidebarBrowser } = await openAIWindowWithSidebar());
  });

  afterEach(async () => {
    await closeHandoffPopups();
    await mockEngineManager.cleanupMocks();
    await BrowserTestUtils.closeWindow(win);
    await fetch(`${GATE_URL}?reset`);
  });

  it("records the hand-off from card to solved page against the blocked read", async () => {
    Services.fog.testResetFOG();
    const popup = await openGatePageFromCard(mockEngineManager, sidebarBrowser);
    const flowId = blockedReadFlowId();
    Assert.deepEqual(
      Glean.smartWindow.captchaHandoffShown.testGetValue().map(e => e.extra),
      [{ flow_id: flowId, captcha_type: "cf-turnstile" }],
      "Showing the card is recorded against the blocked read."
    );
    Assert.deepEqual(
      Glean.smartWindow.captchaHandoffOpen.testGetValue().map(e => e.extra),
      [{ flow_id: flowId }],
      "Opening the page is recorded against the blocked read."
    );

    const closed = BrowserTestUtils.domWindowClosed(popup);
    await passGateCheck(popup);
    const { respond } = await mockEngineManager.captureRequest({
      purpose: "chat",
    });
    await closed;
    respond("The page is an article.");

    Assert.deepEqual(
      Glean.smartWindow.captchaHandoffSolved.testGetValue().map(e => e.extra),
      [{ flow_id: flowId }],
      "Getting past the captcha is recorded against the blocked read."
    );
    ok(
      Glean.pageExtractor.phase
        .testGetValue("page-extractor")
        .some(
          e =>
            e.extra.phase === "get-text" &&
            e.extra.status === "success" &&
            e.extra.flow_id === flowId
        ),
      "The popup's read of the page joins the blocked read's flow."
    );
    ok(
      Glean.pageExtractor.phase
        .testGetValue("page-extractor")
        .some(
          e =>
            e.extra.phase === "captcha-handoff" &&
            e.extra.status === "solved" &&
            e.extra.flow_id === flowId
        ),
      "PageExtractor records the hand-off in the blocked read's flow too."
    );
    ok(
      Glean.pageExtractor.phase
        .testGetValue("page-extractor")
        .some(
          e =>
            e.extra.phase === "captcha-handoff-offer" &&
            e.extra.status === "opened" &&
            e.extra.flow_id === flowId
        ),
      "And how long the card offered the page before the user opened it."
    );
    Assert.strictEqual(
      Glean.smartWindow.captchaHandoffAbandoned.testGetValue(),
      null,
      "A solved hand-off is not recorded as abandoned."
    );
  });

  it("marks the hand-off and each of its popup's reads in the profiler", async () => {
    Services.fog.testResetFOG();
    await ProfilerTestUtils.startProfilerForMarkerTests();
    let profile;
    try {
      const popup = await openGatePageFromCard(
        mockEngineManager,
        sidebarBrowser
      );
      const challenged = popupChecked("challenged", popup);
      await BrowserTestUtils.reloadTab(popup.gBrowser.selectedTab);
      await challenged;

      const closed = BrowserTestUtils.domWindowClosed(popup);
      await passGateCheck(popup);
      const { respond } = await mockEngineManager.captureRequest({
        purpose: "chat",
      });
      respond("The page is an article.");
      await closed;
      profile = await ProfilerTestUtils.stopNowAndGetProfile();
    } finally {
      if (Services.profiler.IsActive()) {
        await Services.profiler.StopProfiler();
      }
    }

    const markers = ProfilerTestUtils.getThreads(profile)
      .flatMap(thread => ProfilerTestUtils.getInflatedMarkerData(thread))
      .filter(marker => marker.data?.type === "PageExtractor");
    const handoffs = markers.filter(
      marker => marker.data.phase === "captcha-handoff"
    );
    is(handoffs.length, 1, "The popup's life is one marker.");
    const [handoff] = handoffs;
    ok(
      ProfilerTestUtils.isIntervalMarker(handoff),
      "It spans the popup's life."
    );
    Assert.deepEqual(
      {
        status: handoff.data.status,
        flowId: handoff.data.flowId,
        sourceUrl: handoff.data.sourceUrl,
      },
      { status: "solved", flowId: blockedReadFlowId(), sourceUrl: GATE_URL },
      "It says how the hand-off ended, in the blocked read's flow."
    );

    const blockedRead = markers.find(
      marker =>
        marker.data.phase === "headless-extractor" &&
        marker.data.status === "blocked"
    );
    is(
      handoff.name,
      blockedRead.name,
      "The hand-off is on the blocked read's track."
    );

    const onTrack = markers.filter(marker => marker.name === handoff.name);
    const offers = onTrack.filter(
      marker => marker.data.phase === "captcha-handoff-offer"
    );
    is(offers.length, 1, "The card's offer of the page is on the same track.");
    is(offers[0].data.status, "opened", "It ends when the user opens it.");
    Assert.lessOrEqual(
      offers[0].endTime,
      handoff.startTime,
      "The hand-off picks up where the offer ends."
    );
    const checks = onTrack
      .filter(marker => marker.data.phase === "captcha-handoff-check")
      .map(marker => marker.data.status);
    ok(
      checks.includes("challenged"),
      "A check that finds the challenge is on the hand-off's track."
    );
    is(checks.at(-1), "passed", "The check that gets past it is last.");
    is(
      onTrack.filter(
        marker =>
          marker.data.phase === "get-text" &&
          marker.data.process === "parent" &&
          marker.data.status === "success"
      ).length,
      2,
      "The popup's read of the page and the chat's are on the same track."
    );
  });

  it("records closing the popup before the captcha is passed as abandoned", async () => {
    Services.fog.testResetFOG();
    const popup = await openGatePageFromCard(mockEngineManager, sidebarBrowser);
    await BrowserTestUtils.closeWindow(popup);

    Assert.deepEqual(
      Glean.smartWindow.captchaHandoffAbandoned
        .testGetValue()
        .map(e => e.extra),
      [{ flow_id: blockedReadFlowId() }],
      "Closing the popup unread is recorded against the blocked read."
    );
    Assert.strictEqual(
      Glean.smartWindow.captchaHandoffSolved.testGetValue(),
      null,
      "An abandoned hand-off is not recorded as solved."
    );
  });
});
