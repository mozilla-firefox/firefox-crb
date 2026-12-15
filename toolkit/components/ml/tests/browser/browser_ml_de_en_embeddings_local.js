/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */
"use strict";

// Runs the real mozilla/moz-embeddings-de-en q8 model through
// EmbeddingsGenerator, with Remote Settings mocked to serve the production
// moz-embeddings-de-en record. Skipped unless MOZ_MODELS_HUB points to a local model hub serving
// mozilla/moz-embeddings-de-en/v1.0.0/{config.json,tokenizer.json,
// tokenizer_config.json,onnx/model_quantized.onnx}, e.g.:
//   ./mach test <this file> --setenv MOZ_MODELS_HUB=http://localhost:<port>

const { EmbeddingsGenerator, EMBEDDING_TEXT_TYPE } = ChromeUtils.importESModule(
  "chrome://global/content/ml/EmbeddingsGenerator.sys.mjs"
);

requestLongerTimeout(5);

const MODEL_ID = "mozilla/moz-embeddings-de-en";
const MODEL_REVISION = "v1.0.0";
const DIM = 256;

const INFERENCE_RECORD = {
  featureId: "moz-embeddings-de-en",
  taskName: "feature-extraction",
  modelId: MODEL_ID,
  modelRevision: MODEL_REVISION,
  tokenizerId: MODEL_ID,
  tokenizerRevision: MODEL_REVISION,
  processorId: MODEL_ID,
  processorRevision: MODEL_REVISION,
  dtype: "q8",
  id: "916f4ac4-fd0d-488e-818e-3feee792151d",
};

// Reference ids from the Hugging Face `tokenizers` library.
const EXPECTED_TOKENS = {
  "query: Kuchen backen": [0, 39, 843, 12, 9654, 32, 2080, 32, 2],
  "Hello world": [0, 8876, 3524, 2],
};

const DOCS = [
  { topic: "cake", text: "Rezept für saftigen Schokoladenkuchen" },
  { topic: "cake", text: "How to bake a moist chocolate cake" },
  { topic: "football", text: "Bundesliga: Ergebnisse, Spielplan und Tabelle" },
  { topic: "football", text: "Premier League table, fixtures and results" },
  { topic: "train", text: "Deutsche Bahn Fahrplan und aktuelle Verspätungen" },
  { topic: "train", text: "Train timetable and live delay information" },
  { topic: "tax", text: "Steuererklärung online mit ELSTER ausfüllen" },
  { topic: "tax", text: "How to file your income tax return online" },
  { topic: "weather", text: "Wettervorhersage für Berlin – 14 Tage" },
  { topic: "weather", text: "Ten day weather forecast for London" },
];

const QUERIES = [
  { topic: "cake", text: "Kuchen backen" },
  { topic: "cake", text: "chocolate dessert recipe" },
  { topic: "football", text: "Fußball Tabelle" },
  { topic: "football", text: "soccer league standings" },
  { topic: "train", text: "Zugverbindung verspätet" },
  { topic: "train", text: "rail schedule" },
  { topic: "tax", text: "Finanzamt Formular" },
  { topic: "tax", text: "tax forms" },
  { topic: "weather", text: "regnet es morgen" },
  { topic: "weather", text: "will it rain tomorrow" },
];

function createGenerator() {
  const generator = EmbeddingsGenerator.forTest({
    config: [
      {
        featureId: "moz-embeddings-de-en",
        supportedRegions: [["*", ["*"]]],
        backends_supported: ["onnx-native"],
        embeddingDimension: DIM,
        queryPrefix: "query: ",
        pageTitlePrefix: "",
        bodyPrefix: "",
      },
    ],
    region: "DE",
    locale: "de-DE",
  });
  generator.options = { ...generator.options, timeoutMS: -1 };
  return generator;
}

function toVectors(result) {
  let values = result?.output ?? result;
  if (
    Array.isArray(values) &&
    values.length === 1 &&
    Array.isArray(values[0]) &&
    typeof values[0][0] !== "number"
  ) {
    values = values[0];
  }
  return values.map(v => Array.from(v));
}

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / Math.sqrt(na * nb);
}

const mean = arr => arr.reduce((a, b) => a + b, 0) / arr.length;

/**
 * Ranks the docs for each query and logs a summary.
 *
 * @returns {number} How many queries rank a doc of their topic first.
 */
function evaluate(label, queryVectors, docVectors) {
  let top1 = 0;
  let bothLanguagesTop2 = 0;
  const margins = [];
  const relevant = [];
  const irrelevant = [];
  QUERIES.forEach((query, qi) => {
    const ranked = DOCS.map((doc, di) => ({
      doc,
      sim: cosine(queryVectors[qi], docVectors[di]),
    })).sort((a, b) => b.sim - a.sim);
    const hit = r => r.doc.topic === query.topic;
    top1 += hit(ranked[0]);
    bothLanguagesTop2 += hit(ranked[0]) && hit(ranked[1]);
    margins.push(ranked.find(hit).sim - ranked.find(r => !hit(r)).sim);
    for (const r of ranked) {
      (hit(r) ? relevant : irrelevant).push(1 - r.sim);
    }
    info(
      `[${label}] "${query.text}" -> ` +
        ranked
          .slice(0, 3)
          .map(r => `${r.doc.text} (${r.sim.toFixed(3)})`)
          .join(" | ")
    );
  });
  info(
    `[${label}] SUMMARY top1 ${top1}/${QUERIES.length}, both languages in ` +
      `top2 ${bothLanguagesTop2}/${QUERIES.length}, mean margin ` +
      `${mean(margins).toFixed(3)}, relevant cosine distance ` +
      `${Math.min(...relevant).toFixed(3)}-${Math.max(...relevant).toFixed(3)} ` +
      `(mean ${mean(relevant).toFixed(3)}), irrelevant min ` +
      `${Math.min(...irrelevant).toFixed(3)} (mean ${mean(irrelevant).toFixed(3)})`
  );
  return top1;
}

add_task(async function test_de_en_model() {
  const hub = Services.env.get("MOZ_MODELS_HUB");
  if (!hub) {
    ok(true, "MOZ_MODELS_HUB isn't set, skipping");
    return;
  }

  const { removeMocks } = await createAndMockMLRemoteSettings({
    autoDownloadFromRemoteSettings: false,
    records: [INFERENCE_RECORD],
  });
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.ml.enable", true],
      ["browser.ml.logLevel", "Error"],
      ["browser.ml.modelHubRootUrl", hub],
      ["browser.ml.checkForMemory", false],
    ],
  });

  // The engine tokenizes with this same transformers.js build.
  const transformers =
    await import("chrome://global/content/ml/transformers-dev.js");
  transformers.env.allowLocalModels = false;
  transformers.env.useBrowserCache = false;
  transformers.env.remoteHost = hub + "/";
  transformers.env.remotePathTemplate = "{model}/{revision}/";
  const tokenizer = await transformers.AutoTokenizer.from_pretrained(MODEL_ID, {
    revision: MODEL_REVISION,
  });
  for (const [text, ids] of Object.entries(EXPECTED_TOKENS)) {
    Assert.deepEqual(
      Array.from(tokenizer(text).input_ids.data, Number),
      ids,
      `transformers.js tokenizes "${text}" like the reference tokenizer`
    );
  }

  const generator = createGenerator();
  Assert.equal(generator.options.featureId, "moz-embeddings-de-en");
  Assert.ok(
    !("modelId" in generator.options),
    "Remote Settings picks the model"
  );
  Assert.equal(generator.options.backend, "onnx-native");
  Assert.equal(generator.embeddingSize, DIM);

  let start = ChromeUtils.now();
  await generator.ensureEngine();
  info(`Engine creation: ${(ChromeUtils.now() - start).toFixed(0)} ms`);

  const purpose = "test";
  start = ChromeUtils.now();
  const docsBare = toVectors(
    await generator.embedMany(
      DOCS.map(d => d.text),
      { purpose, textType: EMBEDDING_TEXT_TYPE.PAGE_TITLE }
    )
  );
  info(
    `embedMany of ${DOCS.length} titles: ${(ChromeUtils.now() - start).toFixed(0)} ms`
  );
  const docsQueryPrefixed = toVectors(
    await generator.embedMany(
      DOCS.map(d => "query: " + d.text),
      { purpose }
    )
  );
  const queriesPrefixed = toVectors(
    await generator.embedMany(
      QUERIES.map(q => q.text),
      { purpose, textType: EMBEDDING_TEXT_TYPE.QUERY }
    )
  );
  const queriesBare = toVectors(
    await generator.embedMany(
      QUERIES.map(q => q.text),
      { purpose }
    )
  );

  Assert.equal(docsBare.length, DOCS.length, "One vector per title");
  const norms = [];
  for (const vector of [...docsBare, ...queriesPrefixed]) {
    Assert.equal(vector.length, DIM, "256-d output");
    norms.push(Math.sqrt(vector.reduce((s, x) => s + x * x, 0)));
  }
  // onnx-native drops transformers.js' in-place normalize_(), as the native
  // Tensor.data getter returns a copy.
  todo(
    norms.every(n => Math.abs(n - 1) < 1e-3),
    `Vectors should be L2 normalized, norms ${Math.min(...norms).toFixed(3)}-${Math.max(...norms).toFixed(3)}`
  );

  const single = toVectors(
    await generator.embed(QUERIES[0].text, {
      purpose,
      textType: EMBEDDING_TEXT_TYPE.QUERY,
    })
  );
  Assert.equal(single[0].length, DIM, "embed() returns a 256-d vector too");
  Assert.greater(
    cosine(single[0], queriesPrefixed[0]),
    0.99,
    "embed() and a padded embedMany() batch agree"
  );
  Assert.less(
    cosine(queriesPrefixed[0], queriesBare[0]),
    0.99,
    "The query prefix changes the embedding"
  );

  const modelCardTop1 = evaluate(
    "query: on queries, bare titles (model card)",
    queriesPrefixed,
    docsBare
  );
  evaluate("query: on queries and titles", queriesPrefixed, docsQueryPrefixed);
  evaluate("no prefixes", queriesBare, docsBare);
  Assert.equal(
    modelCardTop1,
    QUERIES.length,
    "Cross-lingual retrieval ranks the right topic first"
  );

  await generator.shutdown();
  await EngineProcess.destroyMLEngine();
  await removeMocks();
  await SpecialPowers.popPrefEnv();
});
