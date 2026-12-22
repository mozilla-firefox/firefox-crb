/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const {
  ResearchStore,
  ResearchStoreImpl,
  MAX_PROGRESS_LOG_ENTRIES,
  MAX_STORED_SOURCES,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/agents/ResearchStore.sys.mjs"
);
const { RESEARCH_STATUS, RESEARCH_STEP_CODES } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/agents/Research.sys.mjs"
);
const { AsyncShutdown } = ChromeUtils.importESModule(
  "resource://gre/modules/AsyncShutdown.sys.mjs"
);
const { IndexedDB } = ChromeUtils.importESModule(
  "resource://gre/modules/IndexedDB.sys.mjs"
);

const REMOVE_DB_PREF =
  "browser.smartwindow.researchStore.removeDatabaseOnStartup";

registerCleanupFunction(async () => {
  await resetResearchStore();
});

async function resetResearchStore() {
  await ResearchStore.destroyDatabase();
  if (Services.prefs.prefHasUserValue(REMOVE_DB_PREF)) {
    Services.prefs.clearUserPref(REMOVE_DB_PREF);
  }
}

/**
 * Writes records straight to IndexedDB, bypassing ResearchStore validation.
 *
 * @param {object[]} records
 */
async function writeRawResearchRecords(records) {
  await ResearchStore.close();
  const db = await IndexedDB.open(
    ResearchStore.databaseName,
    ResearchStore.databaseVersion,
    database => {
      if (!database.objectStoreNames.contains(ResearchStore.objectStoreName)) {
        database.createObjectStore(ResearchStore.objectStoreName, {
          keyPath: "id",
        });
      }
    }
  );
  const transaction = db.transaction(
    ResearchStore.objectStoreName,
    "readwrite"
  );
  const transactionComplete = transaction.promiseComplete();
  try {
    const store = transaction.objectStore(ResearchStore.objectStoreName);
    for (const record of records) {
      await store.put(record);
    }
    await transactionComplete;
  } catch (error) {
    transactionComplete.catch(() => {});
    throw error;
  } finally {
    db.close();
  }
}

function makeReportRecord(overrides = {}) {
  const reportId = overrides.reportId ?? "report-1";
  const topic = overrides.topic ?? "Best ultralight rain tents";
  return {
    id: reportId,
    reportId,
    topic,
    shortTitle: topic,
    reportTitle: "",
    question: topic,
    status: RESEARCH_STATUS.READY,
    phase: RESEARCH_STEP_CODES.COMPLETED,
    startedAt: 1700000000000,
    finishedAt: 1700000005000,
    durationMs: 5000,
    sources: [
      {
        id: "result_1",
        url: "https://example.com/tents",
        title: "Tent Field Review",
        extracted: true,
        seenCount: 1,
      },
    ],
    pagesRead: 1,
    progressLog: [
      {
        code: RESEARCH_STEP_CODES.COMPLETED,
        timestamp: 1700000005000,
        data: { pagesRead: 1 },
      },
    ],
    slug: "best-ultralight-rain-tents",
    convId: "conv-1",
    reportUrl: "about:smartpage?page=best-ultralight-rain-tents",
    dismissed: false,
    error: null,
    appliedMemories: [],
    runInput: {
      topic,
      tabs: [{ url: "https://example.com/notes", title: "Gear Notes" }],
      answers: [{ question: "Capacity?", text: "2-person" }],
      context: "Backpacking in Olympic NP",
    },
    ...overrides,
  };
}

add_task(async function test_saveReport_persists_through_reopen() {
  await resetResearchStore();

  await ResearchStore.saveReport(
    makeReportRecord({ reportId: "report-older", startedAt: 1700000001000 })
  );
  await ResearchStore.saveReport(
    makeReportRecord({
      reportId: "report-newer",
      startedAt: 1700000009000,
      runInput: {
        topic: "Best ultralight rain tents",
        tabs: [
          { url: "https://example.com/notes", title: "Gear Notes" },
          { url: "about:preferences", title: "Internal" },
        ],
        answers: [{ question: "Budget?", text: "Under $400" }],
        context: "Rainy coastal trip",
        conversation: { id: "live-conversation", save() {} },
      },
    })
  );
  await ResearchStore.close();

  const loaded = await ResearchStore.listReports();
  Assert.deepEqual(
    loaded.map(r => r.reportId),
    ["report-newer", "report-older"],
    "Reports persist across reopen and list newest first"
  );
  Assert.deepEqual(
    loaded[0].runInput,
    {
      topic: "Best ultralight rain tents",
      tabs: [{ url: "https://example.com/notes", title: "Gear Notes" }],
      answers: [{ question: "Budget?", text: "Under $400" }],
      context: "Rainy coastal trip",
    },
    "Retry inputs persist without the live conversation or non-http(s) tabs"
  );
  Assert.equal(
    loaded[0].reportUrl,
    "about:smartpage?page=best-ultralight-rain-tents",
    "Smart Page URL persists"
  );
});

add_task(async function test_saveReport_updates_existing_report() {
  await resetResearchStore();

  await ResearchStore.saveReport(
    makeReportRecord({
      status: RESEARCH_STATUS.RUNNING,
      phase: RESEARCH_STEP_CODES.SEARCHING,
      finishedAt: null,
      slug: "",
      reportUrl: "",
    })
  );
  await ResearchStore.saveReport(makeReportRecord({ dismissed: true }));

  const loaded = await ResearchStore.listReports();
  Assert.equal(loaded.length, 1, "Saving the same id replaces the record");
  Assert.equal(loaded[0].status, RESEARCH_STATUS.READY, "Status is updated");
  Assert.equal(loaded[0].slug, "best-ultralight-rain-tents", "Slug is updated");
  Assert.ok(loaded[0].dismissed, "Dismissed state is updated");
});

add_task(async function test_saveReport_drops_non_serializable_state() {
  await resetResearchStore();

  await ResearchStore.saveReport(
    makeReportRecord({
      controller: new AbortController(),
      runPromise: Promise.resolve(),
      progressLog: [
        {
          code: RESEARCH_STEP_CODES.SEARCHING,
          timestamp: 1700000001000,
          data: {
            count: 2,
            callback() {},
            when: new Date(1700000001000),
            seen: new Map([["a", 1]]),
            nested: { label: "kept" },
          },
        },
      ],
    })
  );

  const [loaded] = await ResearchStore.listReports();
  Assert.ok(
    !("controller" in loaded) && !("runPromise" in loaded),
    "Unknown runtime fields are not persisted"
  );
  Assert.deepEqual(
    loaded.progressLog[0].data,
    { count: 2, nested: { label: "kept" } },
    "Functions and built-in objects in progress data are dropped, plain objects kept"
  );
});

add_task(async function test_source_cap_keeps_extracted_sources() {
  await resetResearchStore();

  const sources = Array.from({ length: MAX_STORED_SOURCES + 20 }, (_, i) => ({
    id: `result_${i + 1}`,
    url: `https://example.com/result-${i + 1}`,
    title: `Result ${i + 1}`,
    extracted: i === 0 || i >= MAX_STORED_SOURCES + 15,
  }));
  await ResearchStore.saveReport(makeReportRecord({ sources }));

  const [loaded] = await ResearchStore.listReports();
  Assert.equal(
    loaded.sources.length,
    MAX_STORED_SOURCES,
    "Stored sources are capped"
  );
  Assert.deepEqual(
    loaded.sources.filter(source => source.extracted).map(source => source.id),
    sources.filter(source => source.extracted).map(source => source.id),
    "Extracted sources past the cap are kept"
  );
  Assert.deepEqual(
    loaded.sources.map(source => source.id),
    sources
      .filter(source => loaded.sources.some(kept => kept.id === source.id))
      .map(source => source.id),
    "Kept sources stay in their original order"
  );
});

add_task(async function test_saveReport_validates_records() {
  await resetResearchStore();

  await Assert.rejects(
    ResearchStore.saveReport(makeReportRecord({ status: "bogus" })),
    /Research report status is invalid/,
    "Unknown status is rejected on save"
  );
  await Assert.rejects(
    ResearchStore.saveReport(makeReportRecord({ dismissed: "false" })),
    /Research report dismissed state is invalid/,
    "Non-boolean dismissed is rejected on save"
  );
  await Assert.rejects(
    ResearchStore.saveReport(makeReportRecord({ reportId: " " })),
    /Research report ID is invalid/,
    "Empty id is rejected on save"
  );
  Assert.deepEqual(
    await ResearchStore.listReports(),
    [],
    "Rejected records are not persisted"
  );

  await ResearchStore.saveReport(
    makeReportRecord({
      sources: [
        { id: "bad", url: "javascript:alert(1)", title: "Bad" },
        { id: "result_1", url: "https://example.com/good", title: "Good" },
      ],
    })
  );
  const [loaded] = await ResearchStore.listReports();
  Assert.deepEqual(
    loaded.sources.map(source => source.url),
    ["https://example.com/good"],
    "Non-http(s) sources are dropped without losing the report"
  );
});

add_task(async function test_listReports_recovers_corrupt_entries() {
  await resetResearchStore();

  const oversizedLog = Array.from(
    { length: MAX_PROGRESS_LOG_ENTRIES + 5 },
    (_, i) => ({
      code: RESEARCH_STEP_CODES.SEARCHING,
      timestamp: 1700000000000 + i,
    })
  );
  await writeRawResearchRecords([
    makeReportRecord({ reportId: "valid-report", startedAt: 1700000010000 }),
    makeReportRecord({
      reportId: "recoverable-report",
      startedAt: 1700000005000,
      sources: [
        { id: "bad", url: "about:config", title: "Bad" },
        { id: "result_1", url: "https://example.com/good", title: "Good" },
      ],
      progressLog: [null, ...oversizedLog, { code: "unknown", timestamp: 1 }],
      runInput: "not an object",
    }),
    makeReportRecord({ reportId: "corrupt-status", status: "not-a-status" }),
    { id: "not-a-report" },
  ]);

  const loaded = await ResearchStore.listReports();
  Assert.deepEqual(
    loaded.map(r => r.reportId),
    ["valid-report", "recoverable-report"],
    "Unrecoverable rows are skipped without losing valid reports"
  );
  Assert.equal(
    loaded[1].sources.length,
    1,
    "Invalid stored sources are dropped"
  );
  Assert.equal(
    loaded[1].progressLog.length,
    MAX_PROGRESS_LOG_ENTRIES,
    "Invalid progress entries are dropped and the log is capped"
  );
  Assert.strictEqual(
    loaded[1].runInput,
    null,
    "Invalid stored retry inputs are dropped"
  );
});

add_task(async function test_deleteReport_removes_only_target() {
  await resetResearchStore();

  await ResearchStore.saveReport(makeReportRecord({ reportId: "keep-me" }));
  await ResearchStore.saveReport(makeReportRecord({ reportId: "delete-me" }));
  await ResearchStore.deleteReport("delete-me");
  await ResearchStore.close();

  Assert.deepEqual(
    (await ResearchStore.listReports()).map(r => r.reportId),
    ["keep-me"],
    "deleteReport removes only the targeted report"
  );
});

add_task(async function test_queued_writes_apply_in_order() {
  await resetResearchStore();

  // Not awaited: every write is queued before the first one runs.
  const writes = [
    ResearchStore.saveReport(
      makeReportRecord({
        status: RESEARCH_STATUS.RUNNING,
        phase: RESEARCH_STEP_CODES.SEARCHING,
      })
    ),
    ResearchStore.saveReport(
      makeReportRecord({
        status: RESEARCH_STATUS.STOPPED,
        phase: RESEARCH_STEP_CODES.STOPPED,
      })
    ),
    ResearchStore.saveReport(makeReportRecord({ reportId: "deleted" })),
    ResearchStore.deleteReport("deleted"),
  ];

  const loaded = await ResearchStore.listReports();
  Assert.deepEqual(
    loaded.map(r => [r.reportId, r.status]),
    [["report-1", RESEARCH_STATUS.STOPPED]],
    "listReports sees queued writes, and a newer snapshot or delete wins"
  );
  await Promise.all(writes);
});

add_task(async function test_shutdown_blocker_waits_and_hides_private_data() {
  await resetResearchStore();

  const barrier = new AsyncShutdown.Barrier("ResearchStore test shutdown");
  let fetchState;
  const shutdownClient = {
    addBlocker(name, blocker, options) {
      fetchState = options.fetchState;
      return barrier.client.addBlocker(name, blocker, options);
    },
    removeBlocker: (...args) => barrier.client.removeBlocker(...args),
  };

  const store = new ResearchStoreImpl(shutdownClient);
  let writeFinished = false;
  const savePromise = store
    .saveReport(
      makeReportRecord({
        reportId: "private-report-secret-id",
        topic: "Confidential health query",
      })
    )
    .then(() => {
      writeFinished = true;
    });

  const state = fetchState();
  Assert.equal(
    state.pendingWrites.length,
    1,
    "Shutdown state tracks the queued write"
  );
  Assert.ok(
    !JSON.stringify(state).includes("private-report-secret-id") &&
      !JSON.stringify(state).includes("Confidential"),
    "Shutdown state exposes neither report ids nor topics"
  );

  const shutdownPromise = barrier.wait().then(() => {
    Assert.ok(writeFinished, "Shutdown waits for the pending write to finish");
  });

  await Assert.rejects(
    store.saveReport(makeReportRecord({ reportId: "after-shutdown" })),
    /Research store is shutting down/,
    "Writes after shutdown starts are rejected"
  );
  await Promise.all([savePromise, shutdownPromise]);

  const verifyBarrier = new AsyncShutdown.Barrier(
    "ResearchStore verify shutdown"
  );
  const verifyStore = new ResearchStoreImpl(verifyBarrier.client);
  try {
    Assert.deepEqual(
      (await verifyStore.listReports()).map(r => r.reportId),
      ["private-report-secret-id"],
      "The write protected by the shutdown blocker persisted"
    );
  } finally {
    await verifyStore.close();
  }
});

add_task(async function test_close_waits_for_queued_writes() {
  await resetResearchStore();

  let blockers = 0;
  const shutdownClient = {
    addBlocker: () => blockers++,
    removeBlocker: () => blockers--,
  };
  const store = new ResearchStoreImpl(shutdownClient);

  const queuedSave = store.saveReport(
    makeReportRecord({ reportId: "queued-before-close" })
  );
  const closing = store.close();
  const lateSave = store.saveReport(
    makeReportRecord({ reportId: "queued-after-close" })
  );

  await closing;
  await queuedSave;
  Assert.equal(
    blockers,
    1,
    "The shutdown blocker stays while a write queued after close is pending"
  );

  await lateSave;
  await store.close();
  Assert.equal(blockers, 0, "Closing with nothing queued removes the blocker");

  Assert.deepEqual(
    (await ResearchStore.listReports()).map(r => r.reportId).sort(),
    ["queued-after-close", "queued-before-close"],
    "Writes queued before and after close both persist"
  );
});
