/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */
"use strict";

// Parsed by the mozperftest static parser (vendored esprima, ES2017): no
// optional chaining, nullish coalescing, or object spread.

const perfMetadata = {
  owner: "GenAI Team",
  name: "browser_ml_de_en_embeddings_perf.js",
  description:
    "Latency, memory and a basic accuracy check of the English and German embeddings model",
  options: {
    default: {
      perfherder: true,
      // Declared names are substring matchers.
      perfherder_metrics: [
        { name: "engine-creation-time", unit: "ms", shouldAlert: false },
        { name: "engine-run-time", unit: "ms", shouldAlert: false },
        { name: "memory-before-run", unit: "MiB", shouldAlert: false },
        { name: "memory-after-run", unit: "MiB", shouldAlert: false },
        { name: "peak-memory", unit: "MiB", shouldAlert: false },
      ],
      verbose: true,
      ml_services: true,
      manifest: "perftest.toml",
      manifest_flavor: "browser-chrome",
      try_platform: ["linux", "mac", "win"],
    },
  },
};

requestLongerTimeout(20);

const { MLPerfTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/MLPerfTestUtils.sys.mjs"
);
const { EmbeddingsGenerator, EMBEDDING_TEXT_TYPE } = ChromeUtils.importESModule(
  "chrome://global/content/ml/EmbeddingsGenerator.sys.mjs"
);

MLPerfTestUtils.init(this);

const FEATURE_ID = "moz-embeddings-de-en";

const TITLES = [
  { lang: "de", topic: "cake", text: "Rezept für saftigen Schokoladenkuchen" },
  { lang: "de", topic: "football", text: "Bundesliga: Ergebnisse und Tabelle" },
  {
    lang: "de",
    topic: "train",
    text: "Deutsche Bahn Fahrplan und Verspätungen",
  },
  { lang: "de", topic: "tax", text: "Steuererklärung online mit ELSTER" },
  {
    lang: "de",
    topic: "weather",
    text: "Wettervorhersage für Berlin – 14 Tage",
  },
  { lang: "en", topic: "cake", text: "How to bake a moist chocolate cake" },
  { lang: "en", topic: "football", text: "Premier League table and results" },
  { lang: "en", topic: "train", text: "Train timetable and live delays" },
  { lang: "en", topic: "tax", text: "How to file your income tax return" },
  { lang: "en", topic: "weather", text: "Ten day weather forecast for London" },
];

const QUERIES = [
  { lang: "de", topic: "cake", text: "Kuchen backen" },
  { lang: "de", topic: "football", text: "Fußball Tabelle" },
  { lang: "de", topic: "train", text: "Zugverbindung verspätet" },
  { lang: "de", topic: "tax", text: "Finanzamt Formular" },
  { lang: "de", topic: "weather", text: "regnet es morgen" },
  { lang: "en", topic: "cake", text: "chocolate dessert recipe" },
  { lang: "en", topic: "football", text: "soccer league standings" },
  { lang: "en", topic: "train", text: "rail schedule" },
  { lang: "en", topic: "tax", text: "tax forms" },
  { lang: "en", topic: "weather", text: "will it rain tomorrow" },
];

let generator;

add_setup(async function () {
  const prefs = [
    // The test profile configures other engines, use the built-in ones.
    ["browser.ml.embedGen.preferredEmbeddingEngines", ""],
  ];
  // Lets the test run against a local model hub before an upload.
  const hub = Services.env.get("MOZ_MODELS_HUB");
  if (hub) {
    prefs.push(["browser.ml.modelHubRootUrl", hub]);
  }
  await SpecialPowers.pushPrefEnv({ set: prefs });

  generator = EmbeddingsGenerator.forTest({ region: "DE", locale: "de-DE" });
  Assert.equal(generator.options.featureId, FEATURE_ID, "German model");
  Assert.equal(generator.embeddingSize, 256, "German model dimension");
});

function toVectors(result) {
  let values = result && result.output ? result.output : result;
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

add_task(async function test_de_en_embed_titles() {
  await MLPerfTestUtils.runPerfScenario({
    metricPrefix: "EMBEDDINGS-DE-EN-TITLES",
    engines: [{ featureId: FEATURE_ID }],
    measureFirstUse: false,
    coldIterations: 3,
    memoryIterations: 3,
    peakMemorySampleIntervalMs: 20,
    async scenario() {
      const vectors = toVectors(
        await generator.embedMany(
          TITLES.map(t => t.text),
          { purpose: "test" }
        )
      );
      Assert.equal(vectors.length, TITLES.length, "One embedding per title");
      return {};
    },
  });
});

add_task(async function test_de_en_embed_query() {
  await MLPerfTestUtils.runPerfScenario({
    metricPrefix: "EMBEDDINGS-DE-EN-QUERY",
    engines: [{ featureId: FEATURE_ID }],
    measureFirstUse: false,
    coldIterations: 3,
    warmIterations: 5,
    memoryIterations: 3,
    peakMemorySampleIntervalMs: 20,
    async scenario() {
      const vectors = toVectors(
        await generator.embed(QUERIES[0].text, {
          purpose: "test",
          textType: EMBEDDING_TEXT_TYPE.QUERY,
        })
      );
      Assert.equal(vectors[0].length, 256, "One 256-d query embedding");
      return {};
    },
  });
});

// Not a measurement: guards against a model producing garbage on some
// hardware or backend, e.g. a broken int8 kernel or tokenizer.
add_task(async function test_de_en_retrieval_sanity() {
  const titles = toVectors(
    await generator.embedMany(
      TITLES.map(t => t.text),
      { purpose: "test" }
    )
  );
  const queries = toVectors(
    await generator.embedMany(
      QUERIES.map(q => q.text),
      { purpose: "test", textType: EMBEDDING_TEXT_TYPE.QUERY }
    )
  );

  const single = toVectors(
    await generator.embed(QUERIES[0].text, {
      purpose: "test",
      textType: EMBEDDING_TEXT_TYPE.QUERY,
    })
  );
  Assert.greater(
    cosine(single[0], queries[0]),
    0.99,
    "embed() and a padded embedMany() batch agree"
  );

  for (const lang of ["de", "en"]) {
    let sameLanguageHits = 0;
    let crossLanguageHits = 0;
    let total = 0;
    QUERIES.forEach((query, qi) => {
      if (query.lang !== lang) {
        return;
      }
      total++;
      const best = targetLang => {
        let bestIndex = -1;
        let bestSim = -Infinity;
        TITLES.forEach((title, ti) => {
          const sim = cosine(queries[qi], titles[ti]);
          if (title.lang === targetLang && sim > bestSim) {
            bestSim = sim;
            bestIndex = ti;
          }
        });
        return TITLES[bestIndex];
      };
      const other = lang === "de" ? "en" : "de";
      sameLanguageHits += best(lang).topic === query.topic;
      crossLanguageHits += best(other).topic === query.topic;
    });
    info(
      `${lang} queries: ${sameLanguageHits}/${total} same language, ` +
        `${crossLanguageHits}/${total} cross language`
    );
    Assert.greaterOrEqual(
      sameLanguageHits,
      total - 1,
      `${lang} queries find ${lang} titles of their topic`
    );
    Assert.greaterOrEqual(
      crossLanguageHits,
      total - 1,
      `${lang} queries find titles of their topic in the other language`
    );
  }

  await generator.shutdown();
});
