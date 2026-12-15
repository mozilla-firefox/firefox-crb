/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Test for EmbeddingsGenerator.sys.mjs
 */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  EmbeddingsGenerator: "chrome://global/content/ml/EmbeddingsGenerator.sys.mjs",
  EmbeddingsGeneratorFactory:
    "chrome://global/content/ml/EmbeddingsGenerator.sys.mjs",
  EMBEDDING_TEXT_TYPE: "chrome://global/content/ml/EmbeddingsGenerator.sys.mjs",
  EXAMPLE_STATIC_EMBEDDING_FORCE:
    "chrome://global/content/ml/EmbeddingsGenerator.sys.mjs",
  sinon: "resource://testing-common/Sinon.sys.mjs",
});

const EMBEDDING_SIZE = 256;

async function setup() {
  const { removeMocks, remoteClients } = await createAndMockMLRemoteSettings({
    autoDownloadFromRemoteSettings: false,
  });

  await SpecialPowers.pushPrefEnv({
    set: [
      // Enabled by default.
      ["browser.ml.enable", true],
      ["browser.ml.logLevel", "All"],
      ["browser.ml.modelCacheTimeout", 1000],
    ],
  });

  return {
    remoteClients,
    async cleanup() {
      await removeMocks();
      await waitForCondition(
        () => EngineProcess.areAllEnginesTerminated(),
        "Waiting for all of the engines to be terminated.",
        100,
        200
      );
    },
  };
}

add_task(async function test_EmbeddingsGenerator_for_minimum_physical_memory() {
  let embeddingsGenerator = new EmbeddingsGeneratorFactory().forGeneral();
  Assert.ok(
    embeddingsGenerator.isEnoughPhysicalMemoryAvailable(),
    "Physical Memory size < 7GiB."
  );
});

add_task(async function test_EmbeddingsGenerator_for_minimum_cpu_cores() {
  let embeddingsGenerator = new EmbeddingsGeneratorFactory().forGeneral();
  Assert.ok(
    embeddingsGenerator.isEnoughCpuCoresAvailable(),
    "Number CPU cores < 2."
  );
});

class MockMLEngineForEmbedMany {
  constructor(is_static_embedding = false) {
    this.is_static_embedding = is_static_embedding;
  }

  async run(request) {
    // Contextual embedding engine has an additional array wrapping
    let texts = this.is_static_embedding ? request.args : request.args[0];
    return texts.map(text => {
      if (typeof text !== "string" || text.trim() === "") {
        throw new Error("Invalid input: text must be a non-empty string");
      }
      // Return a mock embedding vector (e.g., an array of zeros)
      return Array(EMBEDDING_SIZE).fill(0);
    });
  }
}

add_task(async function test_embedMany_valid_inputs() {
  // Pin the family: forPlaces() otherwise depends on the OS, and the
  // static/contextual engines take differently shaped args.
  await SpecialPowers.pushPrefEnv({
    set: [
      [
        "browser.ml.embedGen.preferredEmbeddingEngines",
        JSON.stringify(EXAMPLE_STATIC_EMBEDDING_FORCE),
      ],
    ],
  });
  const embeddingsGenerator = new EmbeddingsGeneratorFactory().forPlaces();
  sinon.stub(embeddingsGenerator, "createEngineIfNotPresent").callsFake(() => {
    return new MockMLEngineForEmbedMany(true);
  });
  embeddingsGenerator.setEngine(new MockMLEngineForEmbedMany(true));

  const texts = ["mdn documentation", "jira board"];
  const result = await embeddingsGenerator.embedMany(texts, {
    purpose: "test",
  });

  Assert.ok(Array.isArray(result), "Result should be an array");
  Assert.equal(result.length, 2, "Should return 2 embeddings");
  for (const vector of result) {
    Assert.equal(vector.length, EMBEDDING_SIZE, "Check embeddings dimension");
  }

  sinon.restore();
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_embedMany_empty_array_input() {
  const embeddingsGenerator = new EmbeddingsGeneratorFactory().forGeneral();
  sinon.stub(embeddingsGenerator, "createEngineIfNotPresent").callsFake(() => {
    return new MockMLEngineForEmbedMany();
  });
  embeddingsGenerator.setEngine(new MockMLEngineForEmbedMany());

  let threw = false;
  try {
    await embeddingsGenerator.embedMany([], { purpose: "test" });
  } catch (e) {
    threw = true;
    Assert.ok(
      e.message.includes("empty array"),
      "Should throw for empty array input"
    );
  }
  Assert.ok(threw, "Error should be thrown for empty array input");

  sinon.restore();
});

add_task(async function test_embedMany_invalid_input_null() {
  const embeddingsGenerator = new EmbeddingsGeneratorFactory().forGeneral();
  sinon.stub(embeddingsGenerator, "createEngineIfNotPresent").callsFake(() => {
    return new MockMLEngineForEmbedMany();
  });
  embeddingsGenerator.setEngine(new MockMLEngineForEmbedMany());

  let caught = false;
  try {
    await embeddingsGenerator.embedMany([null, "hello"], { purpose: "test" });
  } catch (e) {
    caught = true;
    Assert.ok(e.message.includes("Invalid input"), "Should throw for null");
  }
  Assert.ok(caught, "Error should be thrown");

  sinon.restore();
});

add_task(async function test_embedMany_invalid_input_nonstring() {
  const embeddingsGenerator = new EmbeddingsGeneratorFactory().forGeneral();
  sinon.stub(embeddingsGenerator, "createEngineIfNotPresent").callsFake(() => {
    return new MockMLEngineForEmbedMany();
  });
  embeddingsGenerator.setEngine(new MockMLEngineForEmbedMany());

  let caught = false;
  try {
    await embeddingsGenerator.embedMany(["hello", 123], { purpose: "test" });
  } catch (e) {
    caught = true;
    Assert.ok(
      e.message.includes("Invalid input"),
      "Should throw for non-string"
    );
  }
  Assert.ok(caught, "Error should be thrown");

  sinon.restore();
});

class MockMLEngineForEmbed {
  async run(request) {
    const texts = [request.args[0]];
    return texts.map(text => {
      if (typeof text !== "string" || text.trim() === "") {
        throw new Error("Invalid input: text must be a non-empty string");
      }
      // Return a mock embedding vector (e.g., an array of zeros)
      return Array(EMBEDDING_SIZE).fill(0);
    });
  }
}

add_task(async function test_embed_valid_input() {
  const embeddingsGenerator = new EmbeddingsGeneratorFactory().forGeneral();
  sinon.stub(embeddingsGenerator, "createEngineIfNotPresent").callsFake(() => {
    return new MockMLEngineForEmbed();
  });
  embeddingsGenerator.setEngine(new MockMLEngineForEmbed());

  const result = await embeddingsGenerator.embed("test string", {
    purpose: "test",
  });

  Assert.ok(Array.isArray(result), "Embedding result should be an array");
  Assert.equal(result[0].length, EMBEDDING_SIZE, "Check embedding dimension");

  sinon.restore();
});

add_task(async function test_embed_invalid_input_empty_string() {
  const embeddingsGenerator = new EmbeddingsGeneratorFactory().forGeneral();
  sinon.stub(embeddingsGenerator, "createEngineIfNotPresent").callsFake(() => {
    return new MockMLEngineForEmbed();
  });
  embeddingsGenerator.setEngine(new MockMLEngineForEmbed());

  let threw = false;
  try {
    await embeddingsGenerator.embed("", { purpose: "test" });
  } catch (e) {
    threw = true;
    Assert.ok(
      e.message.includes("Invalid input"),
      "Should throw for empty string"
    );
  }
  Assert.ok(threw, "Error should be thrown for empty string");

  sinon.restore();
});

const PREF_ENGINES = "browser.ml.embedGen.preferredEmbeddingEngines";

async function withEnginesPref(value, task) {
  await SpecialPowers.pushPrefEnv({ set: [[PREF_ENGINES, value]] });
  try {
    await task();
  } finally {
    await SpecialPowers.popPrefEnv();
  }
}

add_task(async function test_forGeneral_default() {
  await withEnginesPref("", () => {
    const eg = new EmbeddingsGeneratorFactory().forGeneral();
    Assert.equal(eg.options.backend, "best-onnx", "forGeneral uses best-onnx");
    Assert.equal(eg.embeddingSize, 384, "Default contextual dimension");
    Assert.equal(
      eg.options.featureId,
      "simple-text-embedder",
      "Default feature for an English locale"
    );
  });
});

add_task(async function test_forPlaces_default() {
  await withEnginesPref("", () => {
    const eg = new EmbeddingsGeneratorFactory().forPlaces();
    Assert.equal(
      eg.options.backend,
      "onnx-native",
      "forPlaces uses onnx-native"
    );
    Assert.equal(eg.embeddingSize, 384, "Default contextual dimension");
  });
});

add_task(async function test_regionAndLocalePickTheEngine() {
  await withEnginesPref("", () => {
    const cases = [
      { region: "DE", locale: "en-US", featureId: "moz-embeddings-de-en" },
      { region: "AT", locale: "de-AT", featureId: "moz-embeddings-de-en" },
      { region: "US", locale: "de-DE", featureId: "moz-embeddings-de-en" },
      { region: null, locale: "de", featureId: "moz-embeddings-de-en" },
      { region: "DE", locale: "fr-FR", featureId: "simple-text-embedder" },
      { region: "US", locale: "en-US", featureId: "simple-text-embedder" },
      { region: null, locale: "en-US", featureId: "simple-text-embedder" },
    ];
    for (const { region, locale, featureId } of cases) {
      const eg = EmbeddingsGenerator.forTest({ region, locale });
      Assert.equal(
        eg.options.featureId,
        featureId,
        `${region}/${locale} picks ${featureId}`
      );
      Assert.equal(
        eg.modelContext.featureId,
        featureId,
        "modelContext reflects the picked feature"
      );
    }

    const german = EmbeddingsGenerator.forTest({
      region: "DE",
      locale: "de-DE",
    });
    Assert.equal(german.embeddingSize, 256, "German model dimension");
    Assert.ok(
      !("modelId" in german.options),
      "The model comes from the feature's Remote Settings record"
    );
    Assert.deepEqual(
      german.embeddingMetadata,
      {
        queryPrefix: "query: ",
        pageTitlePrefix: "query: ",
        bodyPrefix: "",
        relativeCloseDistance: 1.0,
      },
      "German model metadata"
    );

    const english = EmbeddingsGenerator.forTest({
      region: "US",
      locale: "en-US",
    });
    Assert.deepEqual(
      english.embeddingMetadata,
      {
        queryPrefix: "",
        pageTitlePrefix: "",
        bodyPrefix: "",
        relativeCloseDistance: 1.0,
      },
      "Prefixes default to empty strings"
    );

    const germanPlaces = EmbeddingsGenerator.forTest({
      isPlaces: true,
      region: "DE",
      locale: "de-DE",
    });
    Assert.equal(
      germanPlaces.options.backend,
      "onnx-native",
      "Places uses its own backend list"
    );
    Assert.equal(
      germanPlaces.options.featureId,
      "moz-embeddings-de-en",
      "Places picks the German model too"
    );
  });
});

add_task(async function test_staticForce() {
  for (const isPlaces of [true, false]) {
    const eg = EmbeddingsGenerator.forTest({
      config: EXAMPLE_STATIC_EMBEDDING_FORCE,
      isPlaces,
    });
    Assert.equal(
      eg.options.backend,
      "static-embeddings",
      `Static force applies (places: ${isPlaces})`
    );
    Assert.equal(
      eg.embeddingSize,
      512,
      "Static falls back to the engine's preferredDimension"
    );
    Assert.equal(
      eg.options.staticEmbeddingsOptions.dimensions,
      512,
      "Static options carry the dimension"
    );
  }

  await withEnginesPref(JSON.stringify(EXAMPLE_STATIC_EMBEDDING_FORCE), () => {
    const factory = new EmbeddingsGeneratorFactory();
    Assert.equal(
      factory.forPlaces().options.backend,
      "static-embeddings",
      "The pref forces static embeddings for Places"
    );
    Assert.equal(
      factory.forGeneral().options.backend,
      "static-embeddings",
      "The pref forces static embeddings for general callers"
    );
  });
});

add_task(async function test_staticSupportedDimension() {
  const eg = EmbeddingsGenerator.forTest({
    config: [{ ...EXAMPLE_STATIC_EMBEDDING_FORCE[0], embeddingDimension: 256 }],
  });
  Assert.equal(eg.embeddingSize, 256, "A supported static dimension is kept");
});

add_task(async function test_invalidPrefFallsBackToDefault() {
  await withEnginesPref("not json", () => {
    const eg = new EmbeddingsGeneratorFactory().forGeneral();
    Assert.equal(eg.options.backend, "best-onnx", "Invalid JSON is ignored");
    Assert.equal(eg.embeddingSize, 384, "Defaults are used");
  });
});

add_task(async function test_forGeneral_fallsBackWhenConfigHasNoEngine() {
  const placesOnly = JSON.stringify([
    {
      featureId: "simple-text-embedder",
      supportedRegions: [["*", ["*"]]],
      backends_supported_places: ["static-embeddings"],
    },
  ]);
  await withEnginesPref(placesOnly, () => {
    const factory = new EmbeddingsGeneratorFactory();
    Assert.equal(
      factory.forPlaces().options.backend,
      "static-embeddings",
      "Places uses the configured engine"
    );
    Assert.equal(
      factory.forGeneral().options.backend,
      "best-onnx",
      "forGeneral falls back to the defaults"
    );
  });
});

add_task(async function test_entriesAreSkippedWhenUnusable() {
  const config = [
    {
      featureId: "simple-text-embedder",
      supportedRegions: [["FR", ["fr-*"]]],
      backends_supported: ["best-onnx"],
      embeddingDimension: 512,
    },
    {
      featureId: "simple-text-embedder",
      supportedRegions: "garbage",
      backends_supported: ["best-onnx"],
      embeddingDimension: 512,
    },
    {
      featureId: "simple-text-embedder",
      supportedRegions: [["*", ["*"]]],
      backends_supported: ["unknown-backend"],
      embeddingDimension: 512,
    },
    {
      featureId: "simple-text-embedder",
      supportedRegions: [["*", ["*"]]],
      backends_supported: ["best-onnx"],
      embeddingDimension: 100,
    },
    {
      featureId: "simple-text-embedder",
      supportedRegions: [["*", ["*"]]],
      backends_supported: ["unknown-backend", "best-onnx"],
      embeddingDimension: 256,
    },
  ];
  const eg = EmbeddingsGenerator.forTest({
    config,
    region: "US",
    locale: "en-US",
  });
  Assert.equal(
    eg.embeddingSize,
    256,
    "The first matching entry with an available backend wins"
  );
  Assert.equal(eg.options.backend, "best-onnx", "First available backend");

  Assert.strictEqual(
    EmbeddingsGenerator.forTest({
      config: [{ ...config[4], embeddingDimension: 100 }],
    }),
    null,
    "Contextual dims must be a multiple of 8 within [128, 2048]"
  );
  Assert.strictEqual(
    EmbeddingsGenerator.forTest({
      config: [{ ...config[4], embeddingDimension: undefined }],
    }),
    null,
    "Contextual engines need a dimension"
  );
});

add_task(async function test_canLoadRequiredEngine() {
  const native = EmbeddingsGenerator.forTest({
    config: [
      {
        featureId: "simple-text-embedder",
        supportedRegions: [["*", ["*"]]],
        backends_supported_places: ["onnx-native"],
        embeddingDimension: 384,
      },
    ],
    isPlaces: true,
  });
  Assert.equal(
    native.options.backend,
    "onnx-native",
    "Places uses onnx-native"
  );
  const general = EmbeddingsGenerator.forTest();
  const staticEngine = EmbeddingsGenerator.forTest({
    config: EXAMPLE_STATIC_EMBEDDING_FORCE,
    isPlaces: true,
  });

  const sandbox = sinon.createSandbox();
  try {
    const stub = sandbox.stub(
      EngineProcess,
      "requestIsNativeOnnxRuntimeAvailable"
    );
    for (const available of [true, false]) {
      stub.resolves(available);
      Assert.equal(
        await native.canLoadRequiredEngine(),
        available,
        `onnx-native follows the runtime availability (${available})`
      );
    }
    stub.resetHistory();
    Assert.ok(
      await general.canLoadRequiredEngine(),
      "best-onnx falls back to wasm by itself"
    );
    Assert.ok(
      await staticEngine.canLoadRequiredEngine(),
      "Static embeddings don't need the native runtime"
    );
    Assert.ok(stub.notCalled, "Only onnx-native checks the runtime");
  } finally {
    sandbox.restore();
  }
});

add_task(async function test_modelIdOverride() {
  const eg = EmbeddingsGenerator.forTest({
    config: [
      {
        featureId: "simple-text-embedder",
        supportedRegions: [["*", ["*"]]],
        backends_supported: ["best-onnx"],
        embeddingDimension: 512,
        modelId: "test/model",
      },
    ],
  });
  Assert.deepEqual(
    eg.modelContext,
    {
      featureId: "simple-text-embedder",
      embeddingDimension: 512,
      modelId: "test/model",
    },
    "modelContext reflects the configured model"
  );
});

add_task(async function test_textTypePrefixes() {
  const eg = EmbeddingsGenerator.forTest({
    config: [
      {
        featureId: "simple-text-embedder",
        supportedRegions: [["*", ["*"]]],
        backends_supported: ["best-onnx"],
        embeddingDimension: 384,
        queryPrefix: "query: ",
        pageTitlePrefix: "title: ",
        bodyPrefix: "passage: ",
      },
    ],
  });
  const requests = [];
  const engine = {
    async run(request, options) {
      requests.push({ request, options });
      return [];
    },
  };
  sinon.stub(eg, "createEngineIfNotPresent").resolves();
  eg.setEngine(engine);

  await eg.embed("cats", {
    purpose: "test",
    textType: EMBEDDING_TEXT_TYPE.QUERY,
  });
  Assert.deepEqual(requests[0].request.args, ["query: cats"], "Query prefix");
  Assert.deepEqual(
    requests[0].options,
    { purpose: "test" },
    "textType isn't forwarded to the engine"
  );

  await eg.embedMany(["a", "", "b"], {
    purpose: "test",
    textType: EMBEDDING_TEXT_TYPE.PAGE_TITLE,
  });
  Assert.deepEqual(
    requests[1].request.args,
    [["title: a", "", "title: b"]],
    "Page title prefix, empty texts are left for the engine to reject"
  );

  await eg.embedMany(["a"], {
    purpose: "test",
    textType: EMBEDDING_TEXT_TYPE.BODY,
  });
  Assert.deepEqual(requests[2].request.args, [["passage: a"]], "Body prefix");

  await eg.embed("cats", { purpose: "test" });
  Assert.deepEqual(
    requests[3].request.args,
    ["cats"],
    "No textType, no prefix"
  );

  await Assert.rejects(
    eg.embed("cats", { purpose: "test", textType: "bogus" }),
    /Unknown embedding text type/,
    "Unknown text types are rejected"
  );

  sinon.restore();
});

add_task(async function test_factorySingletonIsShared() {
  // Guard the singleton against being turned into a per-caller instance.
  const a = ChromeUtils.importESModule(
    "chrome://global/content/ml/EmbeddingsGenerator.sys.mjs"
  );
  const b = ChromeUtils.importESModule(
    "chrome://global/content/ml/EmbeddingsGenerator.sys.mjs"
  );
  Assert.strictEqual(
    a.embeddingsGeneratorFactory,
    b.embeddingsGeneratorFactory,
    "Separate imports resolve to the same factory instance"
  );
  Assert.ok(
    a.embeddingsGeneratorFactory instanceof EmbeddingsGeneratorFactory,
    "The exported singleton is an EmbeddingsGeneratorFactory"
  );
});

add_task(async function test_contextual_hasNoManualFallbackEngine() {
  // best-onnx resolves native -> wasm inside MLEngineChild, so the generator
  // must not carry (or act on) its own fallback engine config.
  for (const eg of [
    new EmbeddingsGeneratorFactory().forGeneral(),
    EmbeddingsGenerator.forTest({ config: undefined }),
  ]) {
    Assert.equal(
      eg.options.fallbackEngine,
      undefined,
      "The contextual engine config declares no manual fallback"
    );
  }
});

add_task(
  async function test_ensureEngine_all_concurrent_callers_reject_on_failure() {
    const embeddingsGenerator = new EmbeddingsGeneratorFactory().forGeneral();

    sinon
      .stub(embeddingsGenerator, "createEngineIfNotPresent")
      .callsFake(async () => {
        throw new Error("Engine init failed");
      });

    const p1 = embeddingsGenerator.ensureEngine();
    const p2 = embeddingsGenerator.ensureEngine();
    const p3 = embeddingsGenerator.ensureEngine();

    const [r1, r2, r3] = await Promise.allSettled([p1, p2, p3]);

    for (const result of [r1, r2, r3]) {
      Assert.equal(
        result.status,
        "rejected",
        "All callers should reject on failure"
      );
      Assert.ok(
        result.reason.message.includes("Engine init failed"),
        "All callers should receive the original error"
      );
    }

    sinon.restore();
  }
);

add_task(async function test_ensureEngine_allows_retry_after_failure() {
  const embeddingsGenerator = new EmbeddingsGeneratorFactory().forGeneral();

  let callCount = 0;
  sinon
    .stub(embeddingsGenerator, "createEngineIfNotPresent")
    .callsFake(async () => {
      callCount++;
      if (callCount === 1) {
        throw new Error("Engine init failed");
      }
    });

  let threw = false;
  try {
    await embeddingsGenerator.ensureEngine();
  } catch (e) {
    threw = true;
  }
  Assert.ok(threw, "First call should reject on failure");
  Assert.equal(callCount, 1, "createEngineIfNotPresent was called once");

  await embeddingsGenerator.ensureEngine();
  Assert.equal(
    callCount,
    2,
    "createEngineIfNotPresent should be retried after failure"
  );

  sinon.restore();
});

/**
 * The contextual engine shuts down after browser.ml.modelCacheTimeout of idle,
 * and the generator still embeds afterwards. The test swaps only the model, for
 * test-echo.
 */
add_task(async function test_contextual_engine_shuts_down_when_idle() {
  const { cleanup } = await setup();
  const embeddingsGenerator = EmbeddingsGenerator.forTest({
    config: [
      {
        featureId: "simple-text-embedder",
        supportedRegions: [["*", ["*"]]],
        backends_supported: ["best-onnx"],
        embeddingDimension: 384,
      },
    ],
  });
  embeddingsGenerator.options = {
    ...embeddingsGenerator.options,
    modelId: "test-echo",
  };

  Assert.deepEqual(
    (await embeddingsGenerator.embed("before going idle", { purpose: "test" }))
      .output,
    ["before going idle"],
    "The contextual engine embeds text"
  );
  await TestUtils.waitForCondition(
    () => EngineProcess.areAllEnginesTerminated(),
    "The contextual engine shuts down after browser.ml.modelCacheTimeout of idle"
  );
  Assert.deepEqual(
    (await embeddingsGenerator.embed("after going idle", { purpose: "test" }))
      .output,
    ["after going idle"],
    "The generator still embeds text after its engine shut down for being idle"
  );

  await EngineProcess.destroyMLEngine();
  await cleanup();
  await SpecialPowers.popPrefEnv();
});
