/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { MemoriesManager } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesManager.sys.mjs"
);
const {
  PREF_MEMORIES_ON_DEVICE_ENABLED,
  ON_DEVICE_GENERATION_OPTIONS,
  ON_DEVICE_MAX_OUTPUT_TOKENS,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesConstants.sys.mjs"
);

const { runSessionMemoryPipeline } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/Memories.sys.mjs"
);

const setOnDevice = value =>
  SpecialPowers.pushPrefEnv({
    set: [[PREF_MEMORIES_ON_DEVICE_ENABLED, value]],
  });

const getConversation = () => MemoriesManager.ensureConversationForGeneration();

describe("MemoriesManager on-device generation", () => {
  afterEach(() => SpecialPowers.flushPrefEnv());

  describe("hardware gate", () => {
    it("is off without the pref", async () => {
      await setOnDevice(false);

      Assert.ok(
        !MemoriesManager.shouldGenerateOnDevice(),
        "Generation stays on the cloud when the pref is off"
      );
    });

    it("only runs on device on Apple Silicon", async () => {
      await setOnDevice(true);

      Assert.equal(
        MemoriesManager.shouldGenerateOnDevice(),
        AppConstants.platform === "macosx" &&
          Services.sysinfo.getProperty("arch") === "aarch64",
        "With the pref on, only Apple Silicon generates on device"
      );
    });
  });

  describe("with a fake engine", () => {
    let sandbox, run, terminate, createEngine;

    beforeEach(() => {
      sandbox = sinon.createSandbox();
      // Lets the pref alone decide the backend on every platform.
      sandbox
        .stub(MemoriesManager, "shouldGenerateOnDevice")
        .callsFake(() =>
          Services.prefs.getBoolPref(PREF_MEMORIES_ON_DEVICE_ENABLED)
        );
      run = sandbox.stub().resolves({ finalOutput: "[]" });
      terminate = sandbox.stub().resolves();
      createEngine = sandbox
        .stub(openAIEngine, "_createEngine")
        .callsFake(async () => ({ engineStatus: "ready", run, terminate }));
    });

    afterEach(async () => {
      // Releasing an on-device conversation also empties the cache, so no fake
      // engine is left for later tests.
      terminate.resolves();
      await setOnDevice(true);
      await getConversation();
      await MemoriesManager.releaseGenerationEngine();
      sandbox.restore();
    });

    it("rebuilds the conversation when the switch changes", async () => {
      for (const onDevice of [false, true, false]) {
        await setOnDevice(onDevice);
        const conversation = await getConversation();

        Assert.equal(
          conversation.engine.backend,
          onDevice ? "on_device" : "mlpa",
          "The conversation's backend matches the pref"
        );
        Assert.equal(
          await getConversation(),
          conversation,
          "The conversation is reused while the pref is unchanged"
        );
        const [options] = createEngine.lastCall.args;
        Assert.equal(
          options.modelId === ON_DEVICE_GENERATION_OPTIONS.modelId,
          onDevice,
          "The engine is built with the on-device model only when on device"
        );
        await conversation.run({});
        Assert.equal(
          run.lastCall.args[0].inferenceParams.max_completion_tokens,
          onDevice ? ON_DEVICE_MAX_OUTPUT_TOKENS : undefined,
          "The request sets an output token limit only when on device"
        );
      }
      Assert.equal(
        createEngine.callCount,
        3,
        "A new engine is built only when the pref changes"
      );
    });

    it("leaves the cloud engine loaded on release", async () => {
      await setOnDevice(false);
      const conversation = await getConversation();

      await MemoriesManager.releaseGenerationEngine();

      Assert.ok(terminate.notCalled, "The cloud engine is not terminated");
      Assert.equal(
        await getConversation(),
        conversation,
        "The cloud conversation stays cached after release"
      );
    });

    it("unloads the on-device model on release", async () => {
      await setOnDevice(true);
      const conversation = await getConversation();

      await MemoriesManager.releaseGenerationEngine();

      Assert.ok(terminate.calledOnce, "The on-device engine is terminated");
      Assert.notEqual(
        await getConversation(),
        conversation,
        "A new conversation is built after the model is unloaded"
      );
    });

    it("does not throw when unloading fails", async () => {
      await setOnDevice(true);
      const conversation = await getConversation();
      terminate.rejects(new Error("unload failed"));

      await MemoriesManager.releaseGenerationEngine();

      Assert.ok(
        terminate.calledOnce,
        "Release resolves even though terminating the engine failed"
      );
      Assert.notEqual(
        await getConversation(),
        conversation,
        "A conversation that failed to unload is not reused"
      );
    });

    describe("when the model fails", () => {
      const sessions = [10, 20, 30].map(end => ({
        session_id: String(end),
        session_start_ms: end - 1,
        session_end_ms: end,
        search_queries: ["trip"],
        titles: [],
        chats: [],
      }));

      const runPipeline = async () =>
        runSessionMemoryPipeline(await getConversation(), sessions, {
          batchSize: 1,
          initialMemoryGenerationRetryDelayMS: 0,
        });

      beforeEach(async () => {
        sandbox.stub(AuthProvider, "getToken").resolves("token");
        await setOnDevice(true);
        await getConversation();
        createEngine.resetHistory();
        terminate.resetHistory();
      });

      it("retries on a newly loaded engine", async () => {
        const crash = new DOMException("process went away", "AbortError");
        run.onFirstCall().rejects(crash);

        const { processedThroughMs } = await runPipeline();

        Assert.ok(terminate.calledOnce, "The failed engine is unloaded");
        Assert.ok(createEngine.calledOnce, "A new engine is loaded");
        Assert.equal(processedThroughMs, 30, "Every batch is processed");
      });

      it("skips only one batch that keeps failing per run", async () => {
        run.rejects(new Error("decode failed"));

        const { processedThroughMs } = await runPipeline();

        Assert.equal(run.callCount, 6, "Two batches get three tries each");
        Assert.equal(
          processedThroughMs,
          10,
          "Only the skipped batch counts as processed"
        );
      });

      it("skips nothing if the engine can't be reloaded", async () => {
        run.rejects(new Error("decode failed"));
        createEngine.rejects(new Error("load failed"));

        await Assert.rejects(
          runPipeline(),
          /load failed/,
          "The run ends without moving past any sessions"
        );
      });
    });
  });
});
