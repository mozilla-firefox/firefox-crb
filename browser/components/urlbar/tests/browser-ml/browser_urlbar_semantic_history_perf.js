/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// End-to-end performance coverage for semantic history search: history is
// ingested through the production indexing task, and queries are typed into
// the real urlbar, so the embedding engine is configured and driven entirely
// by production code. Indexing reports the embedder's cost for one sweep on a
// resident engine, which is what scales with history size; the search reports
// the user-perceived time until a semantic result shows in the urlbar view.
//
// Parsed by the mozperftest static parser (vendored esprima, ES2017): no
// optional chaining, nullish coalescing, or object spread.

const { UrlbarTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/UrlbarTestUtils.sys.mjs"
);

const { getPlacesSemanticHistoryManager } = ChromeUtils.importESModule(
  "resource://gre/modules/PlacesSemanticHistoryManager.sys.mjs"
);
const { MLPerfTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/MLPerfTestUtils.sys.mjs"
);

MLPerfTestUtils.init(this);

const METRIC_PREFIX = "SEMANTICHISTORY";
const EMBEDDER_FEATURE_ID = "simple-text-embedder";
const SEMANTIC_RESULT_LATENCY = "semantic-result-latency";
const LARGE_HISTORY_RESULT_LATENCY = "large-history-semantic-result-latency";
const RERANKED_RESULT_LATENCY = "reranked-semantic-result-latency";
const RERANKING_PREF =
  "places.semanticHistory.similarityFrecencyReranking.enabled";
const RERANK_CANDIDATES_PREF =
  "places.semanticHistory.similarityFrecencyReranking.candidates";
const UPDATE_COMPLETE_TOPIC = "places-semantichistorymanager-update-complete";

// Synthetic pages added to measure searches on a large history. Together with
// the indexed pages they stay below the 10,000 rows limit of the index.
const SYNTHETIC_PAGES_COUNT = 9000;
// One synthetic page out of this many is about desserts, like the query.
const SYNTHETIC_DESSERT_INTERVAL = 10;
// Titles embedded per engine run when indexing the synthetic pages.
const SYNTHETIC_CHUNK_SIZE = 100;
const RANDOM_SEED = 2107185;

// The query is semantically close to the dessert entries below but shares no
// word with any title or URL: a textual history match on the same URL would
// win muxer dedup and hide the semantic result this test waits for.
const SEARCH_QUERY = "baking sugary cakes";

const DESSERT_TITLES = [
  "Rich chocolate brownie recipe with fudgy center",
  "How to bake the perfect vanilla layer cake",
  "Classic apple pie crust techniques explained",
  "Easy homemade cookie dough for beginners",
  "Lemon meringue tart step by step guide",
  "Cinnamon rolls that rise overnight in the fridge",
  "Cheesecake baking mistakes and how to avoid them",
  "Glazed donuts made without a deep fryer",
  "Banana bread with caramelized walnuts",
  "French macarons troubleshooting common failures",
  "Pastry cream filling for eclairs and profiteroles",
  "Gingerbread house construction for the holidays",
];

const FILLER_TITLES = [
  "Quarterly earnings report analysis for investors",
  "Mountain bike suspension setup and tuning",
  "Understanding container orchestration architecture",
  "Migratory bird patterns in northern wetlands",
  "Electric vehicle charging standards compared",
  "Ancient roman aqueduct engineering principles",
  "Beginner guide to watercolor landscape painting",
  "Marathon training schedule for first timers",
  "Deep sea exploration submersible technology",
  "Municipal recycling program participation rates",
  "Vintage synthesizer restoration and repair",
  "Constitutional law landmark decisions reviewed",
  "Greenhouse tomato cultivation temperature control",
  "Professional camera lens optics fundamentals",
  "Volcanic activity monitoring instrumentation",
  "Medieval manuscript preservation techniques",
  "Urban traffic flow optimization modeling",
  "Antarctic research station daily operations",
];

// Declared names match emitted series as substrings, so each entry covers its
// lifecycle variants (-cold, -warm). The indexing engine series carry their
// own prefix: a sweep embeds a chunk of titles, a search embeds one query.
const perfMetadata = {
  owner: "GenAI Team",
  name: "browser_urlbar_semantic_history_perf.js",
  description:
    "User-perceived latency and inference memory for semantic history search, with and without similarity-frecency reranking, driven through history ingestion and the production urlbar flow",
  options: {
    default: {
      perfherder: true,
      perfherder_metrics: [
        {
          name: "SEMANTICHISTORY-indexing-engine-run-time",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SEMANTICHISTORY-indexing-memory-after-run",
          unit: "MiB",
          shouldAlert: true,
        },
        {
          name: "SEMANTICHISTORY-semantic-result-latency",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SEMANTICHISTORY-large-history-semantic-result-latency",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SEMANTICHISTORY-reranked-semantic-result-latency",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SEMANTICHISTORY-peak-memory",
          unit: "MiB",
          shouldAlert: true,
        },
        {
          name: "SEMANTICHISTORY-engine-creation-time",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SEMANTICHISTORY-engine-run-time",
          unit: "ms",
          shouldAlert: true,
        },
        {
          name: "SEMANTICHISTORY-memory-after-run",
          unit: "MiB",
          shouldAlert: true,
        },
      ],
      verbose: true,
      ml_services: true,
      manifest: "perftest.toml",
      manifest_flavor: "browser-chrome",
      try_platform: ["linux", "mac", "win"],
    },
  },
};

requestLongerTimeout(30);

// One chunk of history entries. The first batch carries the dessert titles
// the search relies on; later batches recycle the filler titles.
function historyBatch(batch, size) {
  const titles = [];
  for (let i = 0; i < size; i++) {
    if (batch === 0 && i < DESSERT_TITLES.length) {
      titles.push(DESSERT_TITLES[i]);
    } else {
      const filler = FILLER_TITLES[i % FILLER_TITLES.length];
      titles.push(batch === 0 ? filler : `${filler} ${batch}`);
    }
  }
  return titles.map((title, i) => ({
    url: `https://site${i}.example.com/batch${batch}/page/${i}`,
    title,
    visits: [{ date: new Date() }],
  }));
}

// The urlbar provider builds the manager singleton lazily with production
// parameters, whose indexing cadence waits on organic history churn. Create
// the same singleton first with an eager indexing schedule; the provider
// then reuses it. The embedding and search paths are untouched.
function createSemanticManager() {
  return getPlacesSemanticHistoryManager(
    {
      rowLimit: 10000,
      samplingAttrib: "frecency",
      changeThresholdCount: 0,
      testFlag: true,
    },
    true
  );
}

let semanticManager;
// The indexing task embeds one chunk of pending entries per engine run, so a
// batch of one chunk is one sweep and one run.
let batchSize;
let batches = 0;

// Resolves once an indexing sweep reports completion with every inserted
// entry embedded. A sweep that runs before frecencies settle sees no rows
// and reports completion early, so the count is checked on each
// notification.
function promiseEntriesEmbedded(expectedCount) {
  return new Promise(resolve => {
    let done = false;
    async function observe() {
      const conn = await semanticManager.getConnection();
      const rows = await conn.execute(
        "SELECT COUNT(*) AS n FROM vec_history_mapping"
      );
      if (done || rows[0].getResultByName("n") < expectedCount) {
        return;
      }
      done = true;
      Services.obs.removeObserver(observe, UPDATE_COMPLETE_TOPIC);
      resolve();
    }
    Services.obs.addObserver(observe, UPDATE_COMPLETE_TOPIC);
  });
}

// One indexing sweep: a chunk of new history lands and gets embedded.
async function indexBatchOnce() {
  const entries = historyBatch(batches++, batchSize);
  const embedded = promiseEntriesEmbedded(batches * batchSize);
  await PlacesUtils.history.insertMany(entries);
  // Frecency recalculation normally waits for idle; the semantic query
  // filters out rows whose frecency is still 0, so settle it now.
  await Cc["@mozilla.org/places/frecency-recalculator;1"]
    .getService(Ci.nsIObserver)
    .wrappedJSObject.recalculateAnyOutdatedFrecencies();
  // The first connection creates and arms the indexing task.
  await semanticManager.getConnection();
  await embedded;
  return {};
}

// Returns a seeded generator of numbers in [0, 1) (mulberry32), so that every
// run uses the same synthetic history.
function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Builds pages whose titles are made of 4 to 7 different words, picked either
// from the dessert titles or from the filler titles, so topics don't blur.
function syntheticPages(count) {
  const random = seededRandom(RANDOM_SEED);
  const vocabulary = titles =>
    Array.from(new Set(titles.join(" ").split(" "))).filter(w => w.length > 3);
  const dessertWords = vocabulary(DESSERT_TITLES);
  const fillerWords = vocabulary(FILLER_TITLES);
  const today = Math.floor(Date.now() / 86400000);

  return Array.from({ length: count }, (_, i) => {
    const words =
      i % SYNTHETIC_DESSERT_INTERVAL === 0 ? dessertWords : fillerWords;
    const titleLength = 4 + Math.floor(random() * 4);
    const title = new Set();
    while (title.size < titleLength) {
      title.add(words[Math.floor(random() * words.length)]);
    }
    return {
      url: `https://synthetic.example.com/${i}`,
      title: Array.from(title).join(" "),
      // The day the score decays to 1: from forgotten to very frecent pages.
      frecency: today - 30 + Math.floor(random() * 330),
      now: Date.now() * 1000,
    };
  });
}

// Fills history and the vector index with synthetic pages. The pages are
// written directly to the database, and embedded by the indexing code in large
// chunks, since going through visits and the indexing task would be too slow.
async function addSyntheticHistory(count) {
  await PlacesUtils.withConnectionWrapper("addSyntheticHistory", db =>
    db.executeTransaction(() =>
      db.executeCached(
        `
        INSERT INTO moz_places
          (url, url_hash, title, rev_host, guid, visit_count, last_visit_date,
           frecency, alt_frecency)
        VALUES
          (:url, hash(:url), :title, 'moc.elpmaxe.citehtnys.', GENERATE_GUID(),
           1, :now, :frecency, :frecency)
        `,
        syntheticPages(count)
      )
    )
  );

  const conn = await semanticManager.getConnection();
  const rows = await conn.execute(
    `
    SELECT url_hash, title FROM moz_places
    WHERE rev_host = 'moc.elpmaxe.citehtnys.'
    ORDER BY id
    `
  );
  const pages = rows.map(row => ({
    url_hash: row.getResultByName("url_hash"),
    content: row.getResultByName("title"),
  }));
  for (let i = 0; i < pages.length; i += SYNTHETIC_CHUNK_SIZE) {
    await semanticManager.updateVectorDB(
      conn,
      pages.slice(i, i + SYNTHETIC_CHUNK_SIZE),
      []
    );
  }
}

// Returns the number of indexed pages, and how many of them are within the
// distance threshold of the query.
async function countIndexedPages() {
  const tensors = await semanticManager.embedder.embedMany([SEARCH_QUERY], {
    purpose: "semantic-history:embed-query",
  });
  // Static embeddings wrap the vectors in an output property.
  const [embedding] = tensors.output || tensors;
  const conn = await semanticManager.getConnection();
  const [row] = await conn.execute(
    `
    SELECT COUNT(*) AS indexed,
           SUM(vec_distance_cosine(embedding, :vector) <= :threshold) AS matching
    FROM vec_history
    `,
    {
      vector: PlacesUtils.tensorToSQLBindable(Array.from(embedding)),
      threshold: UrlbarPrefs.get("places.semanticHistory.distanceThreshold"),
    }
  );
  return {
    indexed: row.getResultByName("indexed"),
    matching: row.getResultByName("matching"),
  };
}

async function hasSemanticResult() {
  const count = UrlbarTestUtils.getResultCount(window);
  for (let i = 0; i < count; i++) {
    const details = await UrlbarTestUtils.getDetailsOfResultAt(window, i);
    if (details.result.providerName == "UrlbarProviderSemanticHistorySearch") {
      return true;
    }
  }
  return false;
}

// One urlbar search: from typing the query to the semantic result showing in
// the view. The provider awaits its inference inside the query, so the result
// is in the view once the query completes. The latency is reported as
// `metricName`.
async function searchOnce(metricName) {
  const start = performance.now();
  await UrlbarTestUtils.promiseAutocompleteResultPopup({
    window,
    value: SEARCH_QUERY,
    waitForFocus: SimpleTest.waitForFocus,
  });
  const latency = performance.now() - start;
  Assert.ok(
    await hasSemanticResult(),
    "The urlbar view shows a semantic history result"
  );
  await UrlbarTestUtils.promisePopupClose(window, () => gURLBar.blur());
  const measurements = {};
  measurements[metricName] = latency;
  return measurements;
}

add_setup(async function () {
  UrlbarTestUtils.init(this);
  await SpecialPowers.pushPrefEnv({
    set: [["places.semanticHistory.featureGate", true]],
  });

  semanticManager = createSemanticManager();
  Assert.ok(
    semanticManager.qualifiedForSemanticSearch,
    "Semantic history search is available on this machine"
  );

  batchSize = Services.prefs.getIntPref(
    "places.semanticHistory.defaultBatchChunksize",
    25
  );
  Assert.greaterOrEqual(
    batchSize,
    DESSERT_TITLES.length,
    "One chunk holds every dessert title"
  );

  registerCleanupFunction(async () => {
    if (semanticManager) {
      await semanticManager.shutdown();
    }
    await PlacesUtils.history.clear();
    Services.prefs.clearUserPref("places.semanticHistory.initialized");
  });
});

add_task(async function test_semantic_history_perf() {
  // The first, unreported sweep lands the model and the dessert entries.
  // Indexing has no user-facing first use or cold state: it runs in the
  // background on whatever engine is resident.
  await MLPerfTestUtils.runPerfScenario({
    metricPrefix: METRIC_PREFIX,
    scenario: indexBatchOnce,
    engines: [{ featureId: EMBEDDER_FEATURE_ID, metricName: "indexing" }],
    measureFirstUse: false,
    coldIterations: 0,
    warmIterations: 3,
    memoryIterations: 0,
  });

  // The eager indexing schedule kept polling via testFlag; silence it so the
  // no-op sweeps stop perturbing the query measurements.
  semanticManager.testFlag = false;

  // Indexing above already landed the model, so the query flow has no
  // measurable first use; its shipping states are cold (first search of a
  // session, engine not yet running) and warm (engine resident, timeoutMS -1).
  await MLPerfTestUtils.runPerfScenario({
    metricPrefix: METRIC_PREFIX,
    scenario: () => searchOnce(SEMANTIC_RESULT_LATENCY),
    engines: [{ featureId: EMBEDDER_FEATURE_ID }],
    measureFirstUse: false,
    coldIterations: 5,
    warmIterations: 5,
    memoryIterations: 3,
  });

  // Reranking is only meant to be used with the native backend, or with static
  // embeddings where it's not available.
  if (Services.env.get("MOZ_ML_BACKENDS") === "onnx") {
    info("Skipping the large history scenarios on the wasm backend");
    return;
  }

  // Compare searches with and without similarity-frecency reranking on the same
  // large history, since the cost of fetching more candidates depends on the
  // number of indexed pages. Only warm searches are measured, because reranking
  // happens after the embedding. The engine is pinned, but its series are not
  // declared above, as they would only repeat the ones already reported.
  const start = performance.now();
  await addSyntheticHistory(SYNTHETIC_PAGES_COUNT);
  info(`Added the synthetic history in ${performance.now() - start}ms`);
  const { indexed, matching } = await countIndexedPages();
  info(`${matching} of ${indexed} indexed pages match the query`);
  Assert.greaterOrEqual(
    indexed,
    SYNTHETIC_PAGES_COUNT,
    "Every synthetic page is indexed"
  );
  Assert.greaterOrEqual(
    matching,
    Services.prefs.getIntPref(RERANK_CANDIDATES_PREF),
    "Enough pages match the query to fill the reranking candidates"
  );

  const searchLargeHistory = (metricName, engineMetricName) =>
    MLPerfTestUtils.runPerfScenario({
      metricPrefix: METRIC_PREFIX,
      scenario: () => searchOnce(metricName),
      engines: [
        { featureId: EMBEDDER_FEATURE_ID, metricName: engineMetricName },
      ],
      measureFirstUse: false,
      coldIterations: 0,
      warmIterations: 10,
      memoryIterations: 0,
    });

  await searchLargeHistory(LARGE_HISTORY_RESULT_LATENCY, "large-history");

  await SpecialPowers.pushPrefEnv({ set: [[RERANKING_PREF, true]] });
  const { results } = await semanticManager.infer(
    { searchString: SEARCH_QUERY },
    UrlbarPrefs.get("places.semanticHistory.distanceThreshold")
  );
  Assert.ok(
    results.length && results.every(r => typeof r.score == "number"),
    "Semantic results are reranked by similarity and frecency"
  );
  await searchLargeHistory(RERANKED_RESULT_LATENCY, "reranked");
  await SpecialPowers.popPrefEnv();
});
