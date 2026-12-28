/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  sinon: "resource://testing-common/Sinon.sys.mjs",
  getPlacesSemanticHistoryManager:
    "resource://gre/modules/PlacesSemanticHistoryManager.sys.mjs",
  PlacesSemanticHistoryDatabase:
    "resource://gre/modules/PlacesSemanticHistoryDatabase.sys.mjs",
  Region: "resource://gre/modules/Region.sys.mjs",
});

ChromeUtils.defineLazyGetter(this, "QuickSuggestTestUtils", () => {
  const { QuickSuggestTestUtils: module } = ChromeUtils.importESModule(
    "resource://testing-common/QuickSuggestTestUtils.sys.mjs"
  );
  module.init(this);
  return module;
});

function approxEqual(a, b, tolerance = 1e-6) {
  return Math.abs(a - b) < tolerance;
}

/**
 * Returns a vector of zeros, except for the given components.
 *
 * @param {number} size
 * @param {{[index: number]: number}} components
 * @returns {number[]}
 */
function makeVector(size, components) {
  let v = Array(size).fill(0);
  for (let [i, val] of Object.entries(components)) {
    v[i] = val;
  }
  return v;
}

function createPlacesSemanticHistoryManager(options = {}) {
  return getPlacesSemanticHistoryManager(
    Object.assign(
      {
        rowLimit: 10,
      },
      options
    ),
    true
  );
}

/**
 * Mock engine that simulates the ML embedding engine picked for an embedder.
 */
class MockMLEngine {
  #embeddingSize;
  #isStatic;
  #entries;
  /**
   * @param {EmbeddingsGenerator} embedder - The embedder the mock stands in
   *   for. Its backend decides the request shape (static engines get the
   *   texts as `args`, contextual ones get a text or an array of texts as
   *   `args[0]`) and its `embeddingSize` the length of generated fallback
   *   vectors.
   * @param {Array} entries - Array of entries with title and vector properties.
   */
  constructor(embedder, entries = []) {
    this.#embeddingSize = embedder.embeddingSize;
    this.#isStatic = embedder.options.backend == "static-embeddings";
    this.#entries = entries;
  }

  async run(request) {
    const texts = this.#isStatic ? request.args : [request.args[0]].flat();
    // add small delay for test
    await new Promise(resolve => do_timeout(10, resolve));
    return texts.map(text => {
      if (typeof text !== "string" || text.trim() === "") {
        throw new Error("Invalid input: text must be a non-empty string");
      }
      let entry = this.#entries.find(e => e.title === text);
      if (entry) {
        return entry.vector;
      }
      return Array(this.#embeddingSize).fill(0);
    });
  }
}

add_setup(async function () {
  Services.fog.initializeFOG();
  let cleanup = await QuickSuggestTestUtils.setRegionAndLocale({
    region: "US",
    locale: "en-US",
  });
  registerCleanupFunction(cleanup);
});

add_task(async function test_tensorToSQLBindable() {
  let tensor = [0.3, 0.3, 0.3, 0.3];
  let bindable = PlacesUtils.tensorToSQLBindable(tensor);
  Assert.equal(
    Object.prototype.toString.call(bindable),
    "[object Uint8ClampedArray]",
    "tensorToSQLBindable should return a Uint8ClampedArray"
  );
  let floatArray = new Float32Array(bindable.buffer);
  Assert.equal(
    floatArray.length,
    4,
    "Float32Array should have the same length as tensor"
  );
  for (let i = 0; i < 4; i++) {
    Assert.ok(
      approxEqual(floatArray[i], tensor[i]),
      "Element " +
        i +
        " matches expected value within tolerance. " +
        "Expected: " +
        tensor[i] +
        ", got: " +
        floatArray[i]
    );
  }
});

add_task(async function test_shutdown_no_error() {
  const semanticManager = createPlacesSemanticHistoryManager();

  sinon.stub(semanticManager.semanticDB, "closeConnection").resolves();
  await semanticManager.shutdown();

  Assert.ok(
    semanticManager.semanticDB.closeConnection.called,
    "Connection close() should be invoked"
  );
  sinon.reset();
});

add_task(async function test_canUseSemanticSearch_all_conditions_met() {
  const semanticManager = createPlacesSemanticHistoryManager();

  Services.prefs.setBoolPref("browser.ml.enable", true);
  Services.prefs.setBoolPref("places.semanticHistory.featureGate", true);

  semanticManager.qualifiedForSemanticSearch = true;
  semanticManager.enoughEntries = true;

  Assert.ok(
    semanticManager.canUseSemanticSearch,
    "Semantic search should be enabled when all conditions met."
  );
});

add_task(async function test_canUseSemanticSearch_ml_disabled() {
  const semanticManager = createPlacesSemanticHistoryManager();

  Services.prefs.setBoolPref("browser.ml.enable", false);
  Services.prefs.setBoolPref("places.semanticHistory.featureGate", true);

  semanticManager.qualifiedForSemanticSearch = true;
  semanticManager.enoughEntries = true;

  Assert.ok(
    !semanticManager.canUseSemanticSearch,
    "Semantic search should be disabled when ml disabled."
  );
});

add_task(async function test_canUseSemanticSearch_featureGate_disabled() {
  const semanticManager = createPlacesSemanticHistoryManager();

  Services.prefs.setBoolPref("browser.ml.enable", true);
  Services.prefs.setBoolPref("places.semanticHistory.featureGate", false);

  semanticManager.qualifiedForSemanticSearch = true;
  semanticManager.enoughEntries = true;

  Assert.ok(
    !semanticManager.canUseSemanticSearch,
    "Semantic search should be disabled when featureGate disabled."
  );
});

add_task(async function test_canUseSemanticSearch_not_qualified() {
  const semanticManager = createPlacesSemanticHistoryManager();

  Services.prefs.setBoolPref("browser.ml.enable", true);
  Services.prefs.setBoolPref("places.semanticHistory.featureGate", true);

  semanticManager.qualifiedForSemanticSearch = false;
  semanticManager.enoughEntries = true;

  Assert.ok(
    !semanticManager.canUseSemanticSearch,
    "Semantic search should be disabled when not qualified."
  );
});

add_task(async function test_canUseSemanticSearch_region_locale() {
  const semanticManager = createPlacesSemanticHistoryManager();

  Services.prefs.setBoolPref("browser.ml.enable", true);
  Services.prefs.setBoolPref("places.semanticHistory.featureGate", true);

  semanticManager.qualifiedForSemanticSearch = true;
  semanticManager.enoughEntries = true;

  let tests = [
    { region: "US", locale: "en-US", supported: true },
    { region: "FR", locale: "fr-FR", supported: true },
    { region: "FR", locale: "de-DE", supported: false },
    {
      region: "IT",
      locale: "it-IT",
      supported: true,
      setPref: '[["IT",["it-*"]]]',
    },
    {
      region: "US",
      locale: "en-US",
      supported: false,
      setPref: '[["IT",["it-*"]]]',
    },
    {
      region: "US",
      locale: "en-US",
      supported: false,
      setPref: "[]", // empty list means disable
    },
    {
      region: "US",
      locale: "en-US",
      supported: false,
      setPref: "", // empty string means disable
    },
    {
      region: "US",
      locale: "en-US",
      supported: true,
      setPref: "invalid json", // invalid, should use default.
    },
    {
      region: "IT",
      locale: "it", // short locale format
      supported: true,
      setPref: '[["IT",["it-*"]]]',
    },
    {
      region: "US",
      locale: "en-US",
      supported: true,
      setPref: '[["US",["en-US"]]]',
    },
    {
      region: "US",
      locale: "es-MX",
      supported: false,
      setPref: '[["US",["en-US"]]]',
    },
    {
      region: "US",
      locale: "es-MX",
      supported: true,
      setPref: '[["US",["en-*","es-*"]]]',
    },
    {
      region: "US",
      locale: "en-US",
      supported: true,
      setPref: '[["US",["en-*","es-*"]]]',
    },
  ];
  for (let { region, locale, supported, setPref } of tests) {
    if (setPref !== undefined) {
      info("Setting `supportedRegions` pref to " + setPref);
      Services.prefs.setCharPref(
        "places.semanticHistory.supportedRegions",
        setPref
      );
    }
    await QuickSuggestTestUtils.withRegionAndLocale({
      region,
      locale,
      skipSuggestReset: true,
      callback() {
        Assert.equal(
          semanticManager.canUseSemanticSearch,
          supported,
          `Check region ${region} and locale ${locale}`
        );
      },
    });
    if (setPref !== undefined) {
      Services.prefs.clearUserPref("places.semanticHistory.supportedRegions");
    }
  }
});

add_task(async function test_removeDatabaseFilesOnDisable() {
  // Ensure Places has been initialized.
  Assert.equal(
    PlacesUtils.history.databaseStatus,
    PlacesUtils.history.DATABASE_STATUS_CREATE,
    "Places database should be initialized."
  );
  let semanticManager = createPlacesSemanticHistoryManager();
  await semanticManager.getConnection();

  Assert.ok(await IOUtils.exists(semanticManager.semanticDB.databaseFilePath));
  Assert.ok(
    await IOUtils.exists(semanticManager.semanticDB.databaseFilePath + "-wal")
  );

  Services.fog.testResetFOG();
  await PlacesDBUtils.telemetry();
  Assert.equal(
    Glean.places.databaseSemanticHistoryFilesize.testGetValue().count,
    1,
    "Check for file size being collected"
  );

  await semanticManager.shutdown();

  // Create a new instance of the manager after disabling the feature.
  Services.prefs.setBoolPref("places.semanticHistory.featureGate", false);
  semanticManager = createPlacesSemanticHistoryManager();

  Assert.ok(
    !semanticManager.canUseSemanticSearch,
    "Semantic search should be disabled."
  );

  await TestUtils.waitForCondition(async () => {
    return (
      !(await IOUtils.exists(semanticManager.semanticDB.databaseFilePath)) &&
      !(await IOUtils.exists(
        semanticManager.semanticDB.databaseFilePath + "-wal"
      ))
    );
  }, "Wait for database files to be removed");
});

add_task(async function test_removeDatabaseFilesOnStartup() {
  // Ensure Places has been initialized.
  Assert.equal(
    PlacesUtils.history.databaseStatus,
    PlacesUtils.history.DATABASE_STATUS_CREATE,
    "Places database should be initialized."
  );

  Services.prefs.setBoolPref("places.semanticHistory.featureGate", true);
  let semanticManager = createPlacesSemanticHistoryManager();

  Assert.ok(
    semanticManager.canUseSemanticSearch,
    "Semantic search should be enabled."
  );
  await semanticManager.getConnection();

  Assert.ok(await IOUtils.exists(semanticManager.semanticDB.databaseFilePath));
  Assert.ok(
    await IOUtils.exists(semanticManager.semanticDB.databaseFilePath + "-wal")
  );
  await semanticManager.shutdown();

  // Create a new instance of the manager after setting the pref.
  Services.prefs.setBoolPref("places.semanticHistory.removeOnStartup", true);
  semanticManager = createPlacesSemanticHistoryManager();

  Assert.ok(
    !Services.prefs.getBoolPref(
      "places.semanticHistory.removeOnStartup",
      false
    ),
    "Pref should have been reset."
  );

  await TestUtils.waitForCondition(async () => {
    return (
      !(await IOUtils.exists(semanticManager.semanticDB.databaseFilePath)) &&
      !(await IOUtils.exists(
        semanticManager.semanticDB.databaseFilePath + "-wal"
      ))
    );
  }, "Wait for database files to be removed");
  await semanticManager.shutdown();
});

add_task(async function test_managerReconcilesModelOnConnect() {
  // Pre-seed the DB with a model row whose embeddingDimension differs from
  // what the manager will resolve on construction. On first getConnection()
  // the manager's #reconcileModelState() should detect the mismatch and call
  // replaceEmbeddingTables, rewriting both the row and vec_history.
  const PRESEED_DIM = 64;

  let seedDb = new PlacesSemanticHistoryDatabase({
    embeddingSize: PRESEED_DIM,
    fileName: "places_semantic.sqlite",
  });
  let conn = await seedDb.getConnection();
  await seedDb.replaceEmbeddingTables(
    {
      featureId: "simple-text-embedder",
      modelId: "test/legacy",
      embeddingDimension: PRESEED_DIM,
    },
    conn
  );
  let preseeded = await seedDb.getActiveModelConfig(conn);
  Assert.equal(preseeded.embeddingDimension, PRESEED_DIM, "Pre-seeded dim");
  Assert.equal(preseeded.modelId, "test/legacy", "Pre-seeded modelId");
  await seedDb.closeConnection();

  Services.prefs.setBoolPref("browser.ml.enable", true);
  Services.prefs.setBoolPref("places.semanticHistory.featureGate", true);
  let semanticManager = createPlacesSemanticHistoryManager();
  semanticManager.qualifiedForSemanticSearch = true;
  semanticManager.enoughEntries = true;
  Assert.ok(
    semanticManager.canUseSemanticSearch,
    "canUseSemanticSearch must be true for getConnection to run reconcile"
  );

  const desired = semanticManager.embedder.modelContext;
  Assert.notEqual(
    desired.embeddingDimension,
    PRESEED_DIM,
    "Desired must differ from pre-seeded to exercise reconcile"
  );

  conn = await semanticManager.getConnection();
  Assert.ok(conn, "Connection should be returned");

  const after = await semanticManager.semanticDB.getActiveModelConfig(conn);
  Assert.equal(
    after.embeddingDimension,
    desired.embeddingDimension,
    "Reconciliation should rewrite the row to the manager's dim"
  );
  Assert.equal(
    after.modelId,
    desired.modelId,
    "Reconciliation should rewrite modelId to match the manager"
  );
  Assert.ok(
    !!(
      await conn.execute(
        `SELECT INSTR(sql, :needle) > 0
         FROM sqlite_master WHERE name = 'vec_history'`,
        { needle: `FLOAT[${desired.embeddingDimension}]` }
      )
    )[0].getResultByIndex(0),
    "vec_history should be at the manager's dim"
  );
  Assert.equal(
    (
      await conn.execute(`SELECT count(*) FROM vec_history`)
    )[0].getResultByIndex(0),
    0,
    "Embeddings from the pre-seeded DB should have been dropped"
  );

  await semanticManager.shutdown();
});

add_task(async function test_empty_region() {
  // Test that if region is empty (uninitialized) creating a semantic manager
  // will try to initialize Region.
  let stub = sinon.stub(Region, "home").get(() => "");
  let spy = sinon.spy(Region, "init");
  let semanticManager = createPlacesSemanticHistoryManager();
  Assert.ok(
    !semanticManager.canUseSemanticSearch,
    `Check semantic search disabled when region not set`
  );
  Assert.ok(spy.calledOnce, "Region.init should have been called");
  spy.restore();
  stub.restore();
});

add_task(async function test_chunksTelemetry() {
  await PlacesTestUtils.addVisits([
    { url: "https://test1.moz.com/", title: "test 1" },
    { url: "https://test2.moz.com/", title: "test 2" },
  ]);

  Services.fog.testResetFOG();

  Assert.strictEqual(
    Glean.places.semanticHistoryFindChunksTime.testGetValue(),
    null,
    "No value initially"
  );
  Assert.strictEqual(
    Glean.places.semanticHistoryChunkCalculateTime.testGetValue(),
    null,
    "No value initially"
  );
  Assert.strictEqual(
    Glean.places.semanticHistoryMaxChunksCount.testGetValue(),
    null,
    "No value initially"
  );
  Services.prefs.setBoolPref("places.semanticHistory.featureGate", true);

  let semanticManager = createPlacesSemanticHistoryManager({
    deferredTaskInterval: 100, // lower time to avoid timeouts.
  });
  await semanticManager.getConnection();
  semanticManager.embedder.setEngine(
    new MockMLEngine(semanticManager.embedder)
  );
  await TestUtils.topicObserved(
    "places-semantichistorymanager-update-complete"
  );

  Assert.equal(
    Glean.places.semanticHistoryFindChunksTime.testGetValue().count,
    1
  );
  Assert.greater(
    Glean.places.semanticHistoryFindChunksTime.testGetValue().sum,
    0
  );

  Assert.equal(
    Glean.places.semanticHistoryChunkCalculateTime.testGetValue().count,
    1
  );
  Assert.greater(
    Glean.places.semanticHistoryChunkCalculateTime.testGetValue().sum,
    0
  );

  Assert.equal(Glean.places.semanticHistoryMaxChunksCount.testGetValue(), 1);

  Assert.notEqual(
    Glean.places.databaseSemanticHistoryNumEntries.testGetValue(),
    null,
    "Number of embeddings should be reported to telemetry"
  );

  await semanticManager.shutdown();
});

add_task(async function test_duplicate_urlhash() {
  const urls = [
    { url: "https://test1.moz.com/", title: "test 1" },
    { url: "https://test2.moz.com/", title: "test 2" },
    { url: "https://test3.moz.com/", title: "test 3" },
  ];
  await PlacesTestUtils.addVisits(urls);
  // We're manually editing the database to create a duplicate url hash.
  const urlHash = PlacesUtils.history.hashURL(urls[0].url);
  await PlacesUtils.withConnectionWrapper("test", async db => {
    await db.execute(
      `UPDATE moz_places SET url_hash = :urlHash WHERE url = :url`,
      { urlHash, url: urls[1].url }
    );
  });

  let semanticManager = createPlacesSemanticHistoryManager({
    deferredTaskInterval: 100, // lower time to avoid timeouts.
  });
  let conn = await semanticManager.getConnection();
  semanticManager.embedder.setEngine(
    new MockMLEngine(semanticManager.embedder)
  );
  await TestUtils.topicObserved(
    "places-semantichistorymanager-update-complete"
  );

  // Check the update continued despite the duplicate url hash.
  let rows = await conn.execute(`SELECT url_hash FROM vec_history_mapping`);
  Assert.equal(rows.length, 2, "There should be two entries");
  Assert.equal(
    rows[0].getResultByName("url_hash"),
    PlacesUtils.history.hashURL(urls[0].url),
    "First URL hash should match"
  );
  Assert.equal(
    rows[1].getResultByName("url_hash"),
    PlacesUtils.history.hashURL(urls[2].url),
    "Third URL hash should match"
  );
  await semanticManager.shutdown();
});

add_task(async function test_rowid_relations() {
  await PlacesUtils.history.clear();

  let semanticManager = createPlacesSemanticHistoryManager({
    changeThresholdCount: 1,
    deferredTaskInterval: 100, // lower time to avoid timeouts.
  });
  const embeddingSize = semanticManager.embedder.embeddingSize;
  const entries = Array(6)
    .fill(0)
    .map((r, i) => ({
      url: `https://test${i}.moz.com/`,
      urlHash: PlacesUtils.history.hashURL(`https://test${i}.moz.com/`),
      title: `test ${i}`,
      vector: Array(embeddingSize).fill(i / 10),
    }));

  // Add the first 5 entries to history.
  await PlacesTestUtils.addVisits(entries.slice(0, 5));

  // Ensure we start from an empty database.
  await semanticManager.semanticDB.removeDatabaseFiles();
  let conn = await semanticManager.getConnection();
  semanticManager.embedder.setEngine(
    new MockMLEngine(semanticManager.embedder, entries)
  );
  await TestUtils.topicObserved(
    "places-semantichistorymanager-update-complete"
  );

  async function checkRowids(count) {
    // Collect the rowids of the entries and verify the relations.
    let rows = await conn.execute(`
      SELECT m.rowid, url_hash, vec_to_json(embedding) vector
      FROM vec_history_mapping m
      JOIN vec_history USING (rowid)
    `);
    Assert.equal(rows.length, count, "Found the expected amount of matches");
    for (let i = 0; i < rows.length; i++) {
      let rowid = rows[i].getResultByName("rowid");
      let urlHash = rows[i].getResultByName("url_hash");
      info("Found rowid: " + rowid + ", urlHash: " + urlHash);
      let vector = JSON.parse(rows[i].getResultByName("vector"));
      let entry = entries.find(e => e.urlHash === urlHash);
      entry.rowid = rowid;
      Assert.deepEqual(entry.vector, vector, "Vector should match");
    }
  }

  info("Check initial rowids after adding entries.");
  await checkRowids(5);

  info("Remove a URL from history and insert a new one.");
  await PlacesUtils.history.remove(entries[2].url);
  await PlacesTestUtils.addVisits(entries[5]);
  await TestUtils.topicObserved(
    "places-semantichistorymanager-update-complete"
  );
  info("Check rowids after removal and insertion.");
  await checkRowids(5);

  info("Remove and reinsert the last entry");
  await PlacesUtils.history.remove(entries[5].url);
  await TestUtils.topicObserved(
    "places-semantichistorymanager-update-complete"
  );
  await PlacesTestUtils.addVisits(entries[5]);
  await TestUtils.topicObserved(
    "places-semantichistorymanager-update-complete"
  );
  info("Check rowids after second removal and insertion.");
  await checkRowids(5);

  await semanticManager.shutdown();
});

add_task(async function test_rowid_conflict() {
  // Test management of a rowid conflict.
  await PlacesUtils.history.clear();

  let semanticManager = createPlacesSemanticHistoryManager({
    changeThresholdCount: 1,
    deferredTaskInterval: 100, // lower time to avoid timeouts.
  });
  const embeddingSize = semanticManager.embedder.embeddingSize;
  let entry = {
    url: `https://test.moz.com/`,
    urlHash: PlacesUtils.history.hashURL(`https://test.moz.com/`),
    title: `test page`, // must be at least 5 characters long
    vector: Array(embeddingSize).fill(0.15),
  };

  // Ensure we start from an empty database.
  await semanticManager.semanticDB.removeDatabaseFiles();
  let conn = await semanticManager.getConnection();
  semanticManager.embedder.setEngine(
    new MockMLEngine(semanticManager.embedder, [entry])
  );
  // Let's insert a vector to ensure we will end up reinserting with the same
  // rowid.
  await conn.execute(
    `
    INSERT INTO vec_history (rowid, embedding)
    VALUES (1, :vector)
    `,
    {
      vector: PlacesUtils.tensorToSQLBindable(Array(embeddingSize).fill(0.1)),
    }
  );

  await PlacesTestUtils.addVisits(entry);
  await TestUtils.topicObserved(
    "places-semantichistorymanager-update-complete"
  );

  let rows = await conn.execute(`
    SELECT m.rowid, vec_to_json(embedding) vector
    FROM vec_history_mapping m
    JOIN vec_history USING (rowid)
  `);
  Assert.equal(rows.length, 1, "There should be one entry");
  let rowid = rows[0].getResultByName("rowid");
  Assert.equal(rowid, 1, "Rowid should be the one we inserted");
  let vector = JSON.parse(rows[0].getResultByName("vector"));
  Assert.deepEqual(entry.vector, vector, "Vector should be the new one");

  await semanticManager.shutdown();
});

add_task(async function test_infer_respects_distance_threshold() {
  await PlacesUtils.history.clear();
  Services.prefs.setBoolPref("places.semanticHistory.featureGate", true);

  // Build a query vector and two entries: one pointing in nearly the same
  // direction (cosine distance ~0) and one orthogonal to it (cosine distance
  // ~1).
  const searchString = "search query string";
  const embeddingSize =
    createPlacesSemanticHistoryManager().embedder.embeddingSize;
  const queryVector = makeVector(embeddingSize, { 0: 1 });
  const entries = [
    {
      url: "https://near.moz.com/",
      title: "near entry page",
      vector: makeVector(embeddingSize, { 0: 1, 1: 0.05 }),
    },
    {
      url: "https://far.moz.com/",
      title: "far entry page",
      vector: makeVector(embeddingSize, { 1: 1 }),
    },
  ];

  await PlacesTestUtils.addVisits(entries);

  // Run infer() with the given threshold and return the resulting URLs. On the
  // first call the entries are indexed into a fresh semantic database; later
  // calls reuse it. The "search query string" entry is only used to embed the
  // query and is not added to history.
  async function inferUrls(distanceThreshold, { index = false } = {}) {
    let manager = createPlacesSemanticHistoryManager({
      changeThresholdCount: 1,
      deferredTaskInterval: 100, // lower time to avoid timeouts.
    });
    if (index) {
      await manager.semanticDB.removeDatabaseFiles();
    }
    await manager.getConnection();
    manager.embedder.setEngine(
      new MockMLEngine(manager.embedder, [
        ...entries,
        { title: searchString, vector: queryVector },
      ])
    );
    if (index) {
      await TestUtils.topicObserved(
        "places-semantichistorymanager-update-complete"
      );
    }
    let { results } = await manager.infer({ searchString }, distanceThreshold);
    await manager.shutdown();
    return results;
  }

  let results = await inferUrls(0.5, { index: true });
  let urls = results.map(r => r.url);
  Assert.ok(
    urls.includes("https://near.moz.com/"),
    "Entry within the distance threshold should be returned"
  );
  Assert.ok(
    !urls.includes("https://far.moz.com/"),
    "Entry beyond the distance threshold should be filtered out"
  );
  for (let r of results) {
    Assert.lessOrEqual(
      r.distance,
      0.5,
      "Every returned distance should be within the threshold"
    );
  }

  // With a permissive threshold the far entry should come back, proving the
  // threshold value is actually honored rather than ignored.
  let permissiveUrls = (await inferUrls(1.5)).map(r => r.url);
  Assert.ok(
    permissiveUrls.includes("https://far.moz.com/"),
    "Far entry should be returned when the threshold is permissive"
  );
});

add_task(async function test_infer_domain_scoped_search() {
  await PlacesUtils.history.clear();
  Services.prefs.setBoolPref("places.semanticHistory.featureGate", true);

  const searchString = "github.com/firefox-bugs";
  const embeddingSize =
    createPlacesSemanticHistoryManager().embedder.embeddingSize;
  const queryVector = makeVector(embeddingSize, { 0: 1 });
  // Pages outside github.com are the nearest to the query, so they would be
  // returned by an unscoped search.
  const entries = [
    {
      url: "https://github.com/firefox",
      title: "github firefox page",
      vector: makeVector(embeddingSize, { 0: 1, 1: 0.2 }),
    },
    {
      url: "https://gist.github.com/firefox",
      title: "gist firefox page",
      vector: makeVector(embeddingSize, { 0: 1, 1: 0.3 }),
    },
    {
      url: "https://other.com/firefox",
      title: "other firefox page",
      vector: makeVector(embeddingSize, { 0: 1 }),
    },
    {
      url: "https://notgithub.com/firefox",
      title: "notgithub firefox page",
      vector: makeVector(embeddingSize, { 0: 1, 1: 0.01 }),
    },
  ];
  await PlacesTestUtils.addVisits(entries);

  let manager = createPlacesSemanticHistoryManager({
    changeThresholdCount: 1,
    deferredTaskInterval: 100,
  });
  await manager.semanticDB.removeDatabaseFiles();
  await manager.getConnection();
  manager.embedder.setEngine(
    new MockMLEngine(manager.embedder, [
      ...entries,
      { title: searchString, vector: queryVector },
      { title: "firefox bugs", vector: queryVector },
    ])
  );
  await TestUtils.topicObserved(
    "places-semantichistorymanager-update-complete"
  );

  let { results } = await manager.infer({ searchString }, 0.4);
  Assert.ok(
    results.some(r => r.url == "https://other.com/firefox"),
    "Unscoped search should return pages outside the domain"
  );

  ({ results } = await manager.inferWithDomain(
    "firefox bugs",
    "github.com",
    0.4
  ));
  Assert.deepEqual(
    results.map(r => r.url),
    ["https://github.com/firefox", "https://gist.github.com/firefox"],
    "Scoped search should only return pages from the domain and subdomains"
  );

  ({ results } = await manager.inferWithDomain(
    "firefox bugs",
    "github.com",
    0.03
  ));
  Assert.deepEqual(
    results.map(r => r.url),
    ["https://github.com/firefox"],
    "Scoped search should respect the distance threshold"
  );

  Assert.equal(
    await manager.inferWithDomain("firefox bugs", "unvisited.com", 0.4),
    null,
    "Scoped search should return null for a domain without indexed pages"
  );

  await manager.shutdown();
});

/**
 * Adds visits for the given entries, indexes them into a fresh semantic
 * database and returns a manager whose engine embeds the entries' titles and
 * the given extra entries.
 *
 * @param {object[]} entries
 * @param {object[]} queries
 *   Extra `{ title, vector }` entries used to embed search strings.
 */
async function setupIndexedManager(entries, queries) {
  await PlacesUtils.history.clear();
  Services.prefs.setBoolPref("places.semanticHistory.featureGate", true);
  await PlacesTestUtils.addVisits(entries);
  let manager = createPlacesSemanticHistoryManager({
    changeThresholdCount: 1,
    deferredTaskInterval: 100,
  });
  await manager.semanticDB.removeDatabaseFiles();
  await manager.getConnection();
  manager.embedder.setEngine(
    new MockMLEngine(manager.embedder, [...entries, ...queries])
  );
  await TestUtils.topicObserved(
    "places-semantichistorymanager-update-complete"
  );
  return manager;
}

add_task(async function test_infer_similarity_frecency_reranking() {
  const embeddingSize =
    createPlacesSemanticHistoryManager().embedder.embeddingSize;
  const searchString = "rerank query string";
  const queryVector = makeVector(embeddingSize, { 0: 1 });
  // Sorted by ascending distance from the query, with the nearest pages having
  // the lowest frecency. Frecency is the day, since the epoch, on which the
  // page's decaying score would drop to 1.
  const today = Math.round(Date.now() / 86400000);
  const entries = [
    {
      url: "https://a.moz.com/",
      title: "page a nearest",
      t: 0,
      frecency: today - 30,
    },
    {
      url: "https://b.moz.com/",
      title: "page b near",
      t: 0.1,
      frecency: today - 30,
    },
    {
      url: "https://c.moz.com/",
      title: "page c far",
      t: 0.3,
      frecency: today + 400,
    },
    {
      url: "https://d.moz.com/",
      title: "page d farthest",
      t: 0.5,
      frecency: today + 300,
    },
  ].map(e => ({ ...e, vector: makeVector(embeddingSize, { 0: 1, 1: e.t }) }));

  let manager = await setupIndexedManager(entries, [
    { title: searchString, vector: queryVector },
  ]);
  let setFrecency = (url, frecency) =>
    PlacesUtils.withConnectionWrapper("setFrecency", db =>
      db.execute(
        `UPDATE moz_places
         SET frecency = :frecency, alt_frecency = :frecency
         WHERE url = :url`,
        { url, frecency }
      )
    );
  for (let { url, frecency } of entries) {
    await setFrecency(url, frecency);
  }

  let inferUrls = async () =>
    (await manager.infer({ searchString }, 0.5)).results.map(r => r.url);
  let inferDomainUrls = async () =>
    (await manager.inferWithDomain(searchString, "moz.com", 0.5)).results.map(
      r => r.url
    );
  const NEAREST = ["https://a.moz.com/", "https://b.moz.com/"];
  const MOST_FRECENT = ["https://c.moz.com/", "https://d.moz.com/"];

  Assert.deepEqual(
    await inferUrls(),
    NEAREST,
    "Reranking disabled: the 2 nearest pages are returned"
  );
  Assert.deepEqual(
    await inferDomainUrls(),
    NEAREST,
    "Reranking disabled: domain search returns the 2 nearest pages"
  );

  Services.prefs.setBoolPref("places.semanticHistory.rerank.enabled", true);
  let { results } = await manager.infer({ searchString }, 0.5);
  Assert.deepEqual(
    results.map(r => r.url),
    MOST_FRECENT,
    "Reranking with a 50/50 split favors frecent pages among close candidates"
  );
  Assert.equal(results.length, 2, "Only the top 2 are returned");
  for (let r of results) {
    Assert.ok(r.score > 0 && r.score <= 1, "Results have a 0-1 score");
  }
  Assert.greater(results[0].score, results[1].score, "Sorted by score");
  Assert.deepEqual(
    await inferDomainUrls(),
    MOST_FRECENT,
    "Domain search is reranked too"
  );

  Services.prefs.setCharPref(
    "places.semanticHistory.rerank.similarityWeight",
    "1"
  );
  Assert.deepEqual(
    await inferUrls(),
    NEAREST,
    "With only similarity weighted the nearest pages win"
  );

  Services.prefs.setCharPref(
    "places.semanticHistory.rerank.similarityWeight",
    "0"
  );
  Assert.deepEqual(
    await inferUrls(),
    MOST_FRECENT,
    "With only frecency weighted the most frecent pages win"
  );

  for (let [weight, expected, message] of [
    ["5", NEAREST, "A weight above 1 is clamped to 1"],
    ["-5", MOST_FRECENT, "A weight below 0 is clamped to 0"],
    ["invalid", MOST_FRECENT, "An invalid weight falls back to the default"],
  ]) {
    Services.prefs.setCharPref(
      "places.semanticHistory.rerank.similarityWeight",
      weight
    );
    Assert.deepEqual(await inferUrls(), expected, message);
  }
  Services.prefs.setCharPref(
    "places.semanticHistory.rerank.similarityWeight",
    "0"
  );

  Services.prefs.setIntPref("places.semanticHistory.rerank.candidates", 3);
  Assert.deepEqual(
    await inferUrls(),
    ["https://c.moz.com/", "https://a.moz.com/"],
    "Only the configured number of nearest candidates is considered"
  );

  Services.prefs.setIntPref("places.semanticHistory.rerank.candidates", 1);
  ({ results } = await manager.infer({ searchString }, 0.5));
  Assert.deepEqual(
    results.map(r => r.url),
    NEAREST,
    "Candidates are never fewer than the number of returned results"
  );
  Assert.ok(
    results.every(r => Number.isFinite(r.score)),
    "Results are scored even when there are no extra candidates"
  );

  Services.prefs.clearUserPref("places.semanticHistory.rerank.candidates");
  let scoreOf = async url =>
    (await manager.infer({ searchString }, 0.5)).results.find(r => r.url == url)
      ?.score;
  // Today is rounded in the test, so allow for up to half a day of drift.
  let assertScore = async (url, expected, message) =>
    Assert.ok(
      approxEqual(await scoreOf(url), expected, 0.005),
      `${message}: ${await scoreOf(url)} ~= ${expected}`
    );
  // Frecency is normalized against a bookmarked page with 100 visits today.
  let referenceDays =
    PlacesUtils.history.pageFrecencyThreshold(0, 100, true) - today;
  await assertScore(
    "https://c.moz.com/",
    1,
    "A page more frecent than the reference scores 1"
  );
  await assertScore(
    "https://d.moz.com/",
    300 / referenceDays,
    "A page less frecent than the reference scores proportionally"
  );
  await setFrecency("https://c.moz.com/", today + 1000000);
  await assertScore(
    "https://c.moz.com/",
    1,
    "The score of a page dated far in the future is capped"
  );
  await assertScore(
    "https://d.moz.com/",
    300 / referenceDays,
    "A page dated far in the future doesn't change the score of other pages"
  );
  await setFrecency("https://c.moz.com/", today + 400);

  Services.prefs.clearUserPref(
    "places.semanticHistory.rerank.similarityWeight"
  );
  Assert.deepEqual(
    (await manager.infer({ searchString }, 0.02)).results.map(r => r.url),
    NEAREST,
    "Candidates beyond the distance threshold are not reranked"
  );

  Services.prefs.clearUserPref("places.semanticHistory.rerank.enabled");
  await manager.shutdown();
});

// In a light profile, where every page was visited once, frecency should only
// decide between pages with a similar distance.
add_task(async function test_infer_reranking_light_profile() {
  const embeddingSize =
    createPlacesSemanticHistoryManager().embedder.embeddingSize;
  const searchString = "light profile query";
  const VISITED_TODAY = "https://today.moz.com/";
  const NEAREST_OLD = "https://old.moz.com/";
  const FAR_VISITED_TODAY = "https://far.moz.com/";
  const entries = [
    { url: NEAREST_OLD, similarity: 1, visitDaysAgo: 60 },
    { url: VISITED_TODAY, similarity: 0.98, visitDaysAgo: 0 },
    { url: FAR_VISITED_TODAY, similarity: 0.75, visitDaysAgo: 0 },
  ].map(({ url, similarity, visitDaysAgo }) => ({
    url,
    title: `page at ${url}`,
    visitDate: PlacesUtils.toPRTime(Date.now() - visitDaysAgo * 86400000),
    vector: makeVector(embeddingSize, {
      0: similarity,
      1: Math.sqrt(1 - similarity ** 2),
    }),
  }));
  let manager = await setupIndexedManager(entries, [
    { title: searchString, vector: makeVector(embeddingSize, { 0: 1 }) },
  ]);
  Services.prefs.setBoolPref("places.semanticHistory.rerank.enabled", true);

  let { results } = await manager.infer({ searchString }, 0.5);
  Assert.deepEqual(
    results.map(r => r.url),
    [VISITED_TODAY, NEAREST_OLD],
    "A recent visit wins between close pages, but doesn't promote a far page"
  );

  Services.prefs.setCharPref(
    "places.semanticHistory.rerank.similarityWeight",
    "0"
  );
  ({ results } = await manager.infer({ searchString }, 0.5));
  Assert.less(
    results[0].score,
    0.5,
    "A single visit today is far from the maximum frecency score"
  );
  Assert.greater(results[0].score, 0.3, "A single visit today still counts");

  Services.prefs.clearUserPref(
    "places.semanticHistory.rerank.similarityWeight"
  );
  Services.prefs.clearUserPref("places.semanticHistory.rerank.enabled");
  await manager.shutdown();
});

add_task(async function test_infer_slow_embedding() {
  const embeddingSize =
    createPlacesSemanticHistoryManager().embedder.embeddingSize;
  const searchString = "embed time query";
  const vector = makeVector(embeddingSize, { 0: 1 });
  let manager = await setupIndexedManager(
    [{ url: "https://embed.moz.com/", title: "embed time page", vector }],
    [{ title: searchString, vector }]
  );
  let isEngineReady = true;
  sinon.stub(manager.embedder, "isEngineReady").get(() => isEngineReady);
  let onSlowEmbedding = sinon.stub();

  await manager.infer({ searchString }, 0.4, onSlowEmbedding);
  Assert.ok(
    onSlowEmbedding.notCalled,
    "Not called when embedding within the default limit"
  );

  let embedding;
  manager.embedder.setEngine({
    run() {
      embedding = Promise.withResolvers();
      return embedding.promise;
    },
  });
  let nextSlowEmbedding = () =>
    new Promise(resolve => {
      onSlowEmbedding = sinon.spy(resolve);
    });
  Services.prefs.setIntPref("places.semanticHistory.maxQueryEmbedMs", 1);

  for (let infer of [
    () => manager.infer({ searchString }, 0.4, onSlowEmbedding),
    () =>
      manager.inferWithDomain(searchString, "moz.com", 0.4, onSlowEmbedding),
  ]) {
    let slow = nextSlowEmbedding();
    let inference = infer();
    await slow;
    Assert.ok(true, "Called while the embedding is still running");
    embedding.resolve([vector]);
    Assert.equal(
      (await inference).results.length,
      1,
      "The slow embedding still returns results"
    );
    Assert.ok(onSlowEmbedding.calledOnce, "Called only once");
  }

  let slow = nextSlowEmbedding();
  let inference = manager.infer({ searchString }, 0.4, onSlowEmbedding);
  await slow;
  embedding.reject(new Error("Embedding failed"));
  await inference;
  Assert.ok(
    onSlowEmbedding.calledOnce,
    "Called for a slow embedding that fails"
  );

  let assertNotCalled = async message => {
    onSlowEmbedding = sinon.stub();
    inference = manager.infer({ searchString }, 0.4, onSlowEmbedding);
    await new Promise(resolve => do_timeout(50, resolve));
    embedding.resolve([vector]);
    await inference;
    Assert.ok(onSlowEmbedding.notCalled, message);
  };

  isEngineReady = false;
  await assertNotCalled("Not called when the engine has to reload the model");
  let ensureEngineStub = sinon
    .stub(manager.embedder, "ensureEngine")
    .callsFake(async () => {
      isEngineReady = true;
    });
  await assertNotCalled("Not called when the engine is created by the query");
  ensureEngineStub.restore();

  Services.prefs.setIntPref("places.semanticHistory.maxQueryEmbedMs", 0);
  await assertNotCalled("A limit of 0 disables the check");

  Services.prefs.clearUserPref("places.semanticHistory.maxQueryEmbedMs");
  await manager.shutdown();
});

// Adds enough history to require several indexing chunks. The throttle only
// evaluates once it has a full window (CHUNK_LATENCY_MONITORING_WINDOW, 9) of
// recent chunk samples, so with the default chunk size of 20 we need clearly
// more than 9 * 20 = 180 entries for the throttle check to run while work still
// remains.
async function addManyVisits(prefix, count = 275) {
  let entries = Array.from({ length: count }, (_, i) => ({
    url: `https://${prefix}${i}.moz.com/`,
    title: `${prefix} entry ${i}`,
  }));
  await PlacesTestUtils.addVisits(entries);
  return entries;
}

async function countMappings(conn) {
  let [row] = await conn.execute(
    `SELECT COUNT(*) AS c FROM vec_history_mapping`
  );
  return row.getResultByName("c");
}

add_task(async function test_failsafe_blocks_indexing() {
  await PlacesUtils.history.clear();
  let manager = createPlacesSemanticHistoryManager({
    rowLimit: 1000,
    changeThresholdCount: 1,
    deferredTaskInterval: 100,
  });
  await manager.semanticDB.removeDatabaseFiles();

  Services.prefs.setBoolPref("places.semanticHistory.featureGate", true);
  // Any non-zero chunk duration trips the failsafe.
  Services.prefs.setIntPref("places.semanticHistory.maxChunkTimeMsFailsafe", 0);
  Services.fog.testResetFOG();

  let entries = await addManyVisits("failsafe");

  let semanticManager = createPlacesSemanticHistoryManager({
    rowLimit: 1000,
    changeThresholdCount: 1,
    deferredTaskInterval: 100,
  });
  let conn = await semanticManager.getConnection();
  semanticManager.embedder.setEngine(
    new MockMLEngine(semanticManager.embedder)
  );

  // The failsafe needs a full window of chunk timings, which can take several
  // seconds on slow machines.
  await TestUtils.waitForCondition(
    () => Glean.places.semanticHistoryIndexingStopped.failsafe.testGetValue(),
    "Indexing should stop because of the failsafe threshold",
    100,
    300
  );

  Assert.equal(
    Glean.places.semanticHistoryIndexingStopped.failsafe.testGetValue(),
    1,
    "Failsafe stop should be recorded once"
  );

  let indexed = await countMappings(conn);
  Assert.greater(indexed, 0, "Some entries should have been indexed");
  Assert.less(
    indexed,
    entries.length,
    "Indexing should have stopped before completing"
  );

  // The failsafe is a hard block for the session: even relaxing the thresholds
  // and triggering the usual Places observer events must not resume indexing.
  Services.prefs.setIntPref(
    "places.semanticHistory.maxChunkTimeMsFailsafe",
    600000
  );
  let runsBefore = semanticManager.getUpdateTaskLatency().length;
  await PlacesTestUtils.addVisits([
    { url: "https://failsafe-blocked.moz.com/", title: "failsafe blocked" },
  ]);
  await semanticManager.onPagesRankChanged();
  // Give the deferred task several intervals to (not) run.
  await new Promise(resolve => do_timeout(600, resolve));

  Assert.equal(
    semanticManager.getUpdateTaskLatency().length,
    runsBefore,
    "Update task should not run again after the failsafe block"
  );
  Assert.equal(
    await countMappings(conn),
    indexed,
    "No further entries should be indexed while blocked"
  );

  Services.prefs.clearUserPref("places.semanticHistory.maxChunkTimeMsFailsafe");
  await semanticManager.shutdown();
});

add_task(async function test_soft_threshold_gated_by_min_entries() {
  // Median chunk time always exceeds the soft threshold; the failsafe stays out
  // of the way so only the soft logic can stop indexing.
  Services.prefs.setBoolPref("places.semanticHistory.featureGate", true);
  Services.prefs.setIntPref("places.semanticHistory.maxChunkTimeMs", 0);
  Services.prefs.setIntPref(
    "places.semanticHistory.maxChunkTimeMsFailsafe",
    600000
  );

  // Below the minimum: indexing keeps going until it completes.
  await PlacesUtils.history.clear();
  Services.prefs.setIntPref(
    "places.semanticHistory.minEntriesBeforeThrottle",
    100000
  );
  Services.fog.testResetFOG();
  let entries = await addManyVisits("softlow");

  let manager = createPlacesSemanticHistoryManager({
    rowLimit: 1000,
    changeThresholdCount: 1,
    deferredTaskInterval: 100,
  });
  manager.embedder.setEngine(new MockMLEngine(manager.embedder));
  await manager.semanticDB.removeDatabaseFiles();
  let conn = await manager.getConnection();

  await TestUtils.topicObserved(
    "places-semantichistorymanager-update-complete"
  );
  Assert.strictEqual(
    Glean.places.semanticHistoryIndexingStopped.soft.testGetValue(),
    null,
    "Soft threshold should not stop indexing below the minimum"
  );
  Assert.greaterOrEqual(
    await countMappings(conn),
    entries.length,
    "All entries should be indexed when below the minimum"
  );
  await manager.shutdown();

  // Above the minimum: indexing stops once enough embeddings exist.
  await PlacesUtils.history.clear();
  Services.prefs.setIntPref(
    "places.semanticHistory.minEntriesBeforeThrottle",
    10
  );
  Services.fog.testResetFOG();
  entries = await addManyVisits("softhigh");

  manager = createPlacesSemanticHistoryManager({
    rowLimit: 1000,
    changeThresholdCount: 1,
    deferredTaskInterval: 100,
  });
  manager.embedder.setEngine(new MockMLEngine(manager.embedder));
  await manager.semanticDB.removeDatabaseFiles();
  conn = await manager.getConnection();

  await TestUtils.waitForCondition(
    () => Glean.places.semanticHistoryIndexingStopped.soft.testGetValue(),
    "Indexing should stop because of the soft threshold"
  );
  Assert.equal(
    Glean.places.semanticHistoryIndexingStopped.soft.testGetValue(),
    1,
    "Soft stop should be recorded once"
  );
  Assert.less(
    await countMappings(conn),
    entries.length,
    "Indexing should have stopped before completing"
  );
  await manager.shutdown();

  Services.prefs.clearUserPref("places.semanticHistory.maxChunkTimeMs");
  Services.prefs.clearUserPref("places.semanticHistory.maxChunkTimeMsFailsafe");
  Services.prefs.clearUserPref(
    "places.semanticHistory.minEntriesBeforeThrottle"
  );
});

add_task(async function test_soft_threshold_min_chunk_size() {
  Services.prefs.setBoolPref("places.semanticHistory.featureGate", true);
  // Every full window of chunks trips the soft threshold.
  Services.prefs.setIntPref("places.semanticHistory.maxChunkTimeMs", 0);
  Services.prefs.setIntPref(
    "places.semanticHistory.maxChunkTimeMsFailsafe",
    600000
  );
  Services.prefs.setIntPref(
    "places.semanticHistory.minEntriesBeforeThrottle",
    0
  );
  Services.prefs.setIntPref("places.semanticHistory.minBatchChunksize", 0);

  await PlacesUtils.history.clear();
  Services.fog.testResetFOG();
  // Each chunk size, from 20 to 1, is used for 9 chunks before it's halved.
  let entries = await addManyVisits("minchunk", 9 * (20 + 10 + 5 + 2 + 1) + 20);

  let manager = createPlacesSemanticHistoryManager({
    rowLimit: 1000,
    changeThresholdCount: 1,
    deferredTaskInterval: 10,
  });
  manager.embedder.setEngine(new MockMLEngine(manager.embedder));
  await manager.semanticDB.removeDatabaseFiles();
  let conn = await manager.getConnection();

  for (let expectedSize of [10, 5, 2, 1, 1]) {
    let stops =
      Glean.places.semanticHistoryIndexingStopped.soft.testGetValue() ?? 0;
    await manager.onPagesRankChanged();
    await TestUtils.waitForCondition(
      () =>
        Glean.places.semanticHistoryIndexingStopped.soft.testGetValue() > stops,
      "Indexing should stop because of the soft threshold",
      100,
      300
    );
    let { results } = await manager.findAddsChunk(conn);
    Assert.equal(
      results.length,
      expectedSize,
      `The chunk size should be reduced to ${expectedSize}`
    );
  }
  Assert.less(
    await countMappings(conn),
    entries.length,
    "There should still be entries to index"
  );
  await manager.shutdown();

  for (let pref of [
    "maxChunkTimeMs",
    "maxChunkTimeMsFailsafe",
    "minEntriesBeforeThrottle",
    "minBatchChunksize",
  ]) {
    Services.prefs.clearUserPref(`places.semanticHistory.${pref}`);
  }
});
