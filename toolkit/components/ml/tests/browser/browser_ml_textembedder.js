/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

/* global HWInferenceModel, TextEmbedder */

async function loadEmbedderModel(options = {}) {
  return HWInferenceModel.load(
    await File.createFromFileName(
      getTestFilePath(TEST_EMBEDDER_DIR + TEST_EMBEDDER_MODEL.file)
    ),
    options
  );
}

add_task(async function test_embeddings_match_the_reference() {
  const reference = await fetchTestEmbedderReference();
  const model = await loadEmbedderModel();
  const embedder = await TextEmbedder.create(model, { numThreads: 2 });
  Assert.equal(embedder.dimension, reference.dimension, "Model dimension");

  const { embeddings, inputTokens, resources } = await embedder.embed(
    reference.examples.map(({ text }) => text),
    reference.maxTokens
  );
  assertMatchesTestEmbedderReference(embeddings, reference);
  const tokensOf = examples =>
    examples.reduce((sum, { tokens }) => sum + tokens, 0);
  Assert.greater(
    inputTokens,
    tokensOf(reference.examples),
    "The tokens are counted before the cut"
  );
  const whole = reference.examples.filter(
    ({ tokens }) => tokens < reference.maxTokens
  );
  Assert.equal(
    (await embedder.embed(whole.map(({ text }) => text))).inputTokens,
    tokensOf(whole),
    "For every text"
  );
  Assert.greater(resources.after.memoryBytes, 0, "The process is sampled");
  Assert.greaterOrEqual(
    resources.after.cpuTimeMs,
    resources.before.cpuTimeMs,
    "Around the call"
  );
  Assert.deepEqual(
    (await embedder.embed([])).embeddings,
    [],
    "No text, no vector"
  );

  const gone = utilityProcessGone(await hwInferencePid());
  embedder.terminate();
  embedder.terminate();
  model.terminate();
  await gone;

  await Assert.rejects(
    embedder.embed(["hello world"]),
    error => error.name === "InvalidStateError",
    "A terminated embedder rejects"
  );
});

add_task(async function test_flash_attention_and_repack() {
  const reference = await fetchTestEmbedderReference();
  const texts = reference.examples.map(({ text }) => text);
  const model = await loadEmbedderModel({ useExtraBufts: true });
  const plain = await TextEmbedder.create(model, { numThreads: 2 });
  const flash = await TextEmbedder.create(model, {
    numThreads: 2,
    flashAttn: true,
  });

  const { embeddings } = await plain.embed(texts, reference.maxTokens);
  assertMatchesTestEmbedderReference(embeddings, reference);
  const flashed = (await flash.embed(texts, reference.maxTokens)).embeddings;
  Assert.equal(flashed.length, embeddings.length, "One vector per text");
  for (const [i, vector] of flashed.entries()) {
    // The fused kernel takes K and V in F16, so it is close, not equal.
    const cosine = vector.reduce((sum, x, j) => sum + x * embeddings[i][j], 0);
    if (cosine < 0.999) {
      Assert.ok(false, `"${texts[i]}": cosine ${cosine} with flash attention`);
    }
  }
  Assert.ok(true, "Flash attention gives the same vectors, to F16");

  const gone = utilityProcessGone(await hwInferencePid());
  flash.terminate();
  plain.terminate();
  model.terminate();
  await gone;
});

add_task(async function test_embedders_share_and_outlive_their_model() {
  const reference = await fetchTestEmbedderReference();
  const texts = reference.examples.map(({ text }) => text);
  const model = await loadEmbedderModel();
  const options = { numThreads: 1 };
  const first = await TextEmbedder.create(model, options);
  const second = await TextEmbedder.create(model, options);
  const pid = await hwInferencePid();

  model.terminate();
  await Assert.rejects(
    TextEmbedder.create(model, options),
    error => error.name === "InvalidStateError",
    "A terminated model takes no more embedders"
  );

  const [fromFirst, fromSecond] = await Promise.all([
    first.embed(texts, reference.maxTokens),
    second.embed(texts, reference.maxTokens),
  ]);
  assertMatchesTestEmbedderReference(fromFirst.embeddings, reference);
  assertMatchesTestEmbedderReference(fromSecond.embeddings, reference);
  Assert.equal(await hwInferencePid(), pid, "The process is still there");

  const gone = utilityProcessGone(pid);
  first.terminate();
  second.terminate();
  await gone;
});

add_task(async function test_create_rejects_a_bad_thread_count() {
  const model = await loadEmbedderModel();
  for (const numThreads of [0, 100000]) {
    await Assert.rejects(
      TextEmbedder.create(model, { numThreads }),
      error => error.name === "TypeError",
      `A thread count of ${numThreads} is refused`
    );
  }
  await Assert.rejects(
    TextEmbedder.create(model, {}),
    /numThreads/,
    "So is none"
  );
  const gone = utilityProcessGone(await hwInferencePid());
  model.terminate();
  await gone;
});

add_task(async function test_embed_rejects_when_the_process_goes_away() {
  const model = await loadEmbedderModel();
  const embedder = await TextEmbedder.create(model, { numThreads: 1 });
  const pid = await hwInferencePid();

  const gone = utilityProcessGone(pid);
  const pending = embedder.embed(Array(20000).fill("hello world"));
  Cc["@mozilla.org/processtools-service;1"]
    .getService(Ci.nsIProcessToolsService)
    .kill(pid);
  await Assert.rejects(
    pending,
    error => error.name === "AbortError",
    "A call interrupted by the loss of the process rejects"
  );
  await gone;
  noteIntentionalUtilityCrash(pid);

  await Assert.rejects(
    embedder.embed(["hello world"]),
    error => error.name === "AbortError",
    "So does a call after it"
  );
  await Assert.rejects(
    TextEmbedder.create(model, { numThreads: 1 }),
    error => error.name === "AbortError",
    "And a new embedder on the lost model"
  );
  embedder.terminate();
  model.terminate();
});

add_task(async function test_an_embed_is_marked_in_a_profile() {
  const { ProfilerTestUtils } = ChromeUtils.importESModule(
    "resource://testing-common/ProfilerTestUtils.sys.mjs"
  );
  await ProfilerTestUtils.startProfiler({
    features: ["stackwalk", "js"],
    threads: ["GeckoMain", "TextEmbedder", "llama.cpp"],
  });
  const model = await loadEmbedderModel();
  const embedder = await TextEmbedder.create(model, {
    numThreads: 2,
    purpose: "test:markers",
  });
  // Captured before the teardown: the process goes away with its last
  // embedder, and its markers with it.
  let profile;
  let inputTokens;
  try {
    ({ inputTokens } = await embedder.embed(["hello world", "hello"]));
    profile = await ProfilerTestUtils.stopNowAndGetProfile();
  } finally {
    const gone = utilityProcessGone(await hwInferencePid());
    embedder.terminate();
    model.terminate();
    await gone;
  }

  Assert.ok(
    ProfilerTestUtils.getSchema(profile, "MLEmbed"),
    "The marker has a schema"
  );
  const [embed, ...others] = ProfilerTestUtils.getPayloadsOfTypeFromAllThreads(
    profile,
    "MLEmbed"
  );
  Assert.deepEqual(others, [], "One marker per call");
  Assert.equal(embed.purpose, "test:markers", "It names the purpose");
  Assert.equal(embed.texts, 2, "The texts");
  Assert.equal(embed.inputTokens, inputTokens, "Their tokens");
  Assert.equal(embed.threads, 2, "And the threads");
});

/**
 * Starts a long embed, forces a collection while it is pending, and returns
 * how it settled.
 *
 * @param {HWInferenceModel} model
 * @param {boolean} keepReference Whether JS still holds the embedder.
 */
async function embedAcrossCollection(model, keepReference) {
  const TEXTS = 20000;
  let settled = false;
  let held = null;
  // The embedder is a local of this function, so that nothing but `held` can
  // reach it afterwards. The promise is wrapped to not be awaited on return.
  const start = async () => {
    const embedder = await TextEmbedder.create(model, { numThreads: 1 });
    if (keepReference) {
      held = embedder;
    }
    const outcome = embedder.embed(Array(TEXTS).fill("hello world")).then(
      ({ embeddings }) => `resolved with ${embeddings.length} vectors`,
      error => `rejected with ${error.name}: ${error.message}`
    );
    outcome.then(() => (settled = true));
    return { outcome };
  };
  const { outcome } = await start();

  // Leave the stack that created the embedder before collecting.
  await new Promise(resolve => executeSoon(resolve));
  Assert.ok(!settled, "The call is pending when the collection starts");
  for (let i = 0; i < 3; i++) {
    Cu.forceGC();
    Cu.forceCC();
    await new Promise(resolve => executeSoon(resolve));
  }

  const result = await outcome;
  held?.terminate();
  return { result, expected: `resolved with ${TEXTS} vectors` };
}

add_task(async function test_a_pending_embed_survives_a_collection() {
  const model = await loadEmbedderModel();
  const pid = await hwInferencePid();

  const kept = await embedAcrossCollection(model, true);
  Assert.equal(kept.result, kept.expected, "With the embedder referenced");

  const dropped = await embedAcrossCollection(model, false);
  Assert.equal(dropped.result, dropped.expected, "With only the call pending");

  const gone = utilityProcessGone(pid);
  model.terminate();
  // The dropped embedder keeps the process until it is collected.
  await new Promise(resolve => executeSoon(resolve));
  Cu.forceGC();
  Cu.forceCC();
  await gone;
});
