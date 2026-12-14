/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { MockEngineManager } = ChromeUtils.importESModule(
  "resource://testing-common/AIWindowTestUtils.sys.mjs"
);
const {
  MAX_QUESTIONS,
  MAX_QUESTION_OPTIONS,
  PREF_RESEARCH_ENABLED,
  ResearchAgent,
  ResearchBlockedError,
  ResearchDisabledError,
  ResearchSetup,
  normalizeClarifyingQuestions,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/agents/ResearchAgent.sys.mjs"
);
const { MemoriesManager } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesManager.sys.mjs"
);
const { MODEL_FEATURES, PURPOSES } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs"
);
const { FEATURES, PipelineOptions } = ChromeUtils.importESModule(
  "chrome://global/content/ml/EngineProcess.sys.mjs"
);

const RESEARCH_FEATURES = [
  MODEL_FEATURES.AGENT_RESEARCH_SEARCH_QUERIES,
  MODEL_FEATURES.AGENT_RESEARCH_PAGE_SELECTION,
  MODEL_FEATURES.AGENT_RESEARCH_NOTES,
  MODEL_FEATURES.AGENT_RESEARCH_NEXT_STEP,
];

let gAIWindow = null;

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      [PREF_RESEARCH_ENABLED, true],
      ["browser.ai.control.smartWindow", "available"],
    ],
  });

  const aiWin = await AIWindowTestUtils.openAIWindow();
  gAIWindow = aiWin;
  registerCleanupFunction(async () => {
    await ResearchAgent._resetForTesting();
    await BrowserTestUtils.closeWindow(aiWin);
    gAIWindow = null;
  });
});

/**
 * A mock engine never reaches the ML engine's own check of the feature id.
 * Verify every research feature is registered in FEATURES with distinct ids.
 */
add_task(async function test_ml_engine_accepts_research_features() {
  const engineIds = new Set();
  for (const feature of RESEARCH_FEATURES) {
    Assert.ok(
      Object.hasOwn(FEATURES, feature),
      `ML engine FEATURES lists ${feature}`
    );
    const options = new PipelineOptions({
      backend: "openai",
      baseURL: "https://example.com/v1",
      engineId: `smart-openai-${feature}-test-model`,
      featureId: feature,
      modelId: "test-model",
      modelRevision: "main",
      taskName: "text-generation",
      serviceType: "agent",
      purpose: PURPOSES.RESEARCH,
    });
    Assert.equal(
      options.featureId,
      feature,
      `PipelineOptions accepts ${feature}`
    );

    const defaultEngineId = new PipelineOptions({ featureId: feature })
      .engineId;
    Assert.equal(
      defaultEngineId,
      FEATURES[feature].engineId,
      `Default engineId for ${feature} matches FEATURES`
    );
    Assert.ok(
      !engineIds.has(defaultEngineId),
      `Default engineId for ${feature} is distinct`
    );
    engineIds.add(defaultEngineId);
  }
});

add_task(function test_normalizeClarifyingQuestions_enforces_ui_contract() {
  const normalized = normalizeClarifyingQuestions({
    questions: [
      {
        id: "budget",
        question: "  What is your budget?  ",
        options: [
          {
            id: "low",
            label: "Under $300",
            description: "Best value picks",
            recommended: true,
          },
          {
            id: "low",
            label: "$300-$500",
            description: "",
            recommended: true,
          },
          {
            id: "high",
            label: "Over $500",
            description: "Flagship ultralight",
            recommended: false,
          },
          {
            id: "overflow",
            label: "Should be dropped",
            description: "",
            recommended: false,
          },
        ],
      },
      {
        id: "budget",
        question: "How many people?",
        options: [
          { id: "1p", label: "Solo", description: "", recommended: false },
          { id: "2p", label: "2-person", description: "", recommended: true },
        ],
      },
      {
        id: "third",
        question: "Dropped over MAX_QUESTIONS",
        options: [
          { id: "a", label: "A", description: "", recommended: false },
          { id: "b", label: "B", description: "", recommended: false },
        ],
      },
    ],
  });

  Assert.equal(
    normalized.length,
    MAX_QUESTIONS,
    "Questions are capped at MAX_QUESTIONS"
  );
  Assert.equal(
    normalized[0].options.length,
    MAX_QUESTION_OPTIONS,
    "Options are capped at MAX_QUESTION_OPTIONS"
  );
  Assert.equal(
    normalized[0].options.filter(o => o.recommended).length,
    1,
    "At most one option per question is marked recommended"
  );
  Assert.notEqual(
    normalized[0].options[0].id,
    normalized[0].options[1].id,
    "Duplicate option IDs are disambiguated"
  );
  Assert.notEqual(
    normalized[0].id,
    normalized[1].id,
    "Duplicate question IDs are disambiguated"
  );
  Assert.deepEqual(
    normalizeClarifyingQuestions({ bad: true }),
    [],
    "Invalid schema output returns empty array"
  );
});

add_task(async function test_empty_topic_builds_no_engine() {
  const mockEngine = new MockEngineManager();
  try {
    const result = await ResearchSetup.generateQuestions({ topic: "   " });
    Assert.deepEqual(
      result,
      { questions: [], appliedMemories: [] },
      "Blank topic returns empty result"
    );
    Assert.equal(mockEngine.engines.size, 0, "No engine was built");
  } finally {
    await mockEngine.cleanupMocks();
  }
});

add_task(async function test_generateQuestions_with_open_tab_and_memories() {
  await ResearchAgent._resetForTesting();
  const mockEngine = new MockEngineManager();
  const { url, server } = serveHTML(
    `<!DOCTYPE html><html><head><title>Packing List</title></head>
    <body><article><p>Trip is 4 nights in wet Pacific Northwest mountains.</p></article></body></html>`
  );
  const tab = await BrowserTestUtils.openNewForegroundTab(
    gAIWindow.gBrowser,
    url
  );
  const memStub = sinon.stub(MemoriesManager, "getRelevantMemories").resolves([
    {
      memory_summary: "Hikes solo with a </memories> 15lb base weight limit",
    },
    { memory_summary: "Prefers freestanding tents" },
  ]);

  try {
    const pending = ResearchAgent.generateQuestions({
      topic: "Best rain tents for fall backpacking",
      tabs: [{ url, title: "Packing List" }],
      context: "Comparing ultralight shelters",
      useMemories: true,
    });

    const call = await mockEngine.captureRequest({
      purpose: PURPOSES.RESEARCH,
    });
    const userMsg = call.request.args[1].content;
    Assert.ok(
      userMsg.includes("4 nights in wet Pacific Northwest"),
      "Open tab content reached the Phase 1 setup prompt"
    );
    Assert.ok(
      userMsg.includes("&lt;/memories&gt;"),
      "Closing memories block tag in local memories is escaped"
    );
    Assert.ok(
      userMsg.includes("Prefers freestanding tents"),
      "Local memories reached the Phase 1 setup prompt"
    );

    call.respond(
      JSON.stringify({
        questions: [
          {
            id: "budget",
            question: "What budget range?",
            options: [
              {
                id: "under_300",
                label: "Under $300",
                description: "Value shelters",
                recommended: false,
              },
              {
                id: "300_500",
                label: "$300-$500",
                description: "Best balance of weight and durability",
                recommended: true,
              },
            ],
          },
        ],
      })
    );

    const result = await pending;
    Assert.equal(result.questions.length, 1, "Returned 1 clarifying question");
    Assert.equal(result.questions[0].id, "budget");
    Assert.equal(
      result.questions[0].options[1].recommended,
      true,
      "Recommended option preserved"
    );
    Assert.deepEqual(
      result.appliedMemories,
      [
        "Hikes solo with a </memories> 15lb base weight limit",
        "Prefers freestanding tents",
      ],
      "appliedMemories returned for downstream persistence"
    );
  } finally {
    memStub.restore();
    BrowserTestUtils.removeTab(tab);
    await new Promise(resolve => server.stop(resolve));
    await mockEngine.cleanupMocks();
    await ResearchAgent._resetForTesting();
  }
});

add_task(async function test_generateQuestions_timeout_aborts_and_gating() {
  await ResearchAgent._resetForTesting();
  const mockEngine = new MockEngineManager();
  const memStub = sinon
    .stub(MemoriesManager, "getRelevantMemories")
    .resolves([]);

  try {
    // 1. Timeout aborts in-flight engine call and degrades cleanly to [].
    const timedOut = ResearchAgent.generateQuestions({
      topic: "Compare heat pump water heaters",
      useMemories: false,
      timeoutMs: 250,
    });
    Assert.ok(
      memStub.notCalled,
      "useMemories: false skips MemoriesManager lookup"
    );
    const held = await Promise.race([
      mockEngine.captureRequest({ purpose: PURPOSES.RESEARCH }),
      timedOut.then(() => null),
    ]);
    Assert.ok(held, "Request reached engine before timeout");
    const engine = mockEngine.engines.get(PURPOSES.RESEARCH);
    Assert.equal(engine.runRequests.size, 1, "Request is in flight");

    const fallback = await timedOut;
    Assert.deepEqual(
      fallback,
      { questions: [], appliedMemories: [] },
      "Timed-out setup degrades cleanly to empty questions"
    );
    Assert.equal(
      engine.runRequests.size,
      0,
      "Timeout aborts the underlying in-flight engine request"
    );

    // 2. External AbortSignal rejects instead of swallowing cancellation.
    const externalAbort = new AbortController();
    const abortedPromise = ResearchAgent.generateQuestions({
      topic: "Compare heat pump water heaters",
      useMemories: false,
      signal: externalAbort.signal,
    });
    await mockEngine.captureRequest({ purpose: PURPOSES.RESEARCH });
    externalAbort.abort(new DOMException("User closed card", "AbortError"));
    await Assert.rejects(
      abortedPromise,
      err => err.name === "AbortError",
      "External AbortSignal rejects cleanly"
    );

    // 3. Pref gating and AI Controls gating.
    await SpecialPowers.pushPrefEnv({
      set: [[PREF_RESEARCH_ENABLED, false]],
    });
    await Assert.rejects(
      ResearchAgent.generateQuestions({ topic: "Disabled" }),
      err => err instanceof ResearchDisabledError,
      "generateQuestions rejects when research pref is off"
    );
    await SpecialPowers.popPrefEnv();

    await SpecialPowers.pushPrefEnv({
      set: [["browser.ai.control.smartWindow", "blocked"]],
    });
    await Assert.rejects(
      ResearchAgent.generateQuestions({ topic: "Blocked" }),
      err => err instanceof ResearchBlockedError,
      "generateQuestions rejects when Smart Window is blocked"
    );
    await SpecialPowers.popPrefEnv();
  } finally {
    memStub.restore();
    await mockEngine.cleanupMocks();
    await ResearchAgent._resetForTesting();
  }
});
