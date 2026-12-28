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

    it("leaves sessions unprocessed when the model fails", async () => {
      // Retryable on the cloud, where it would be retried within the run.
      run.rejects(Object.assign(new Error("503 status code"), { status: 503 }));
      sandbox.stub(AuthProvider, "getToken").resolves("token");
      sandbox
        .stub(MemoriesManager, "shouldEnableMemoriesFromSchedulers")
        .returns(true);
      sandbox.stub(MemoriesManager, "_getRecentHistory").resolves([
        {
          urlHash: 1,
          domain: "mozilla.org",
          title: "Mozilla",
          searchQuery: "firefox privacy",
          visitDateMicros: Date.now() * 1000,
          totalViewTimeMs: 1000,
          source: "search",
        },
      ]);
      sandbox.stub(MemoriesManager, "_getRecentChats").resolves([]);
      sandbox
        .stub(MemoriesManager, "getLastSessionMemoryTimestamp")
        .resolves(0);
      const setWatermark = sandbox.stub(
        MemoriesManager,
        "setLastSessionMemoryTimestamp"
      );
      await setOnDevice(true);

      const stats = {};
      await Assert.rejects(
        MemoriesManager.generateMemoriesFromSessions({ stats }),
        /503/,
        "The model's error reaches the caller"
      );

      Assert.ok(
        run.calledOnce,
        "The failed request is not retried within the run"
      );
      Assert.ok(
        setWatermark.notCalled,
        "The watermark does not advance, so the sessions are retried later"
      );
      Assert.equal(
        stats.inference_backend,
        "on_device",
        "The run stats record the on-device backend"
      );
    });
  });
});
