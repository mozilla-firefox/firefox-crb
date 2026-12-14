/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { ResearchStore, ResearchStoreImpl, MAX_PROGRESS_LOG_ENTRIES } =
  ChromeUtils.importESModule(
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
  const reportId = overrides.reportId ?? overrides.id ?? "report-1";
  const topic = overrides.topic ?? "Best ultralight rain tents";
  return {
    id: reportId,
    reportId,
    topic,
    shortTitle: overrides.shortTitle ?? topic,
    reportTitle: overrides.reportTitle ?? "",
    question: overrides.question ?? topic,
    status: overrides.status ?? RESEARCH_STATUS.READY,
    phase: overrides.phase ?? RESEARCH_STEP_CODES.COMPLETED,
    startedAt: overrides.startedAt ?? 1700000000000,
    finishedAt:
      "finishedAt" in overrides ? overrides.finishedAt : 1700000005000,
    durationMs: overrides.durationMs ?? 5000,
    sources: overrides.sources ?? [
      {
        id: "result_1",
        url: "https://example.com/tents",
        title: "Tent Field Review",
        extracted: true,
        seenCount: 1,
      },
    ],
    pagesRead: overrides.pagesRead ?? 1,
    progressLog: overrides.progressLog ?? [
      {
        code: RESEARCH_STEP_CODES.COMPLETED,
        timestamp: 1700000005000,
        data: { pagesRead: 1 },
      },
    ],
    slug: overrides.slug ?? "best-ultralight-rain-tents",
    convId: overrides.convId ?? "conv-1",
    reportUrl:
      overrides.reportUrl ?? "about:smartpage?page=best-ultralight-rain-tents",
    dismissed: overrides.dismissed ?? false,
    error: "error" in overrides ? overrides.error : null,
    appliedMemories: overrides.appliedMemories ?? ["Prefers gear under 2 lb"],
    runInput:
      "runInput" in overrides
        ? overrides.runInput
        : {
            topic,
            tabs: [{ url: "https://example.com/notes", title: "Gear Notes" }],
            answers: [{ question: "Capacity?", text: "2-person" }],
            context: "Backpacking in Olympic NP",
            appliedMemories: ["Prefers gear under 2 lb"],
          },
  };
}

add_task(async function test_saveReport_persists_through_reopen() {
  await resetResearchStore();

  const older = makeReportRecord({
    reportId: "report-older",
    startedAt: 1700000001000,
  });
  const newer = makeReportRecord({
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
      appliedMemories: ["Prefers gear under 2 lb"],
      // Non-serializable live conversation object must be stripped on save.
      conversation: { save() {} },
    },
  });

  await ResearchStore.saveReport(older);
  await ResearchStore.saveReport(newer);
  await ResearchStore.close();

  const loaded = await ResearchStore.listReports();
  Assert.deepEqual(
    loaded.map(r => r.reportId),
    ["report-newer", "report-older"],
    "Reports persist across reopen and list newest first"
  );
  Assert.deepEqual(
    loaded[0].runInput.tabs,
    [{ url: "https://example.com/notes", title: "Gear Notes" }],
    "Stored runInput filters non-http(s) tabs"
  );
  Assert.ok(
    !("conversation" in loaded[0].runInput),
    "Non-serializable conversation handle is stripped before persistence"
  );
});

add_task(async function test_saveReport_rejects_invalid_shapes() {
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
    ResearchStore.saveReport(
      makeReportRecord({
        sources: [{ id: "result_1", url: "javascript:alert(1)", title: "Bad" }],
      })
    ),
    /Research report source URL is invalid/,
    "Non-http(s) source URL is rejected on save"
  );

  Assert.deepEqual(
    await ResearchStore.listReports(),
    [],
    "Rejected records are not persisted"
  );
});

add_task(async function test_listReports_recovers_corrupt_entries() {
  await resetResearchStore();

  const valid = makeReportRecord({
    reportId: "valid-report",
    startedAt: 1700000010000,
  });
  const oversizedLog = Array.from(
    { length: MAX_PROGRESS_LOG_ENTRIES + 5 },
    (_, i) => ({
      code: RESEARCH_STEP_CODES.SEARCHING,
      timestamp: 1700000000000 + i,
    })
  );
  const recoverable = makeReportRecord({
    reportId: "recoverable-report",
    startedAt: 1700000005000,
    sources: [
      { id: "bad", url: "about:config", title: "Bad" },
      {
        id: "result_1",
        url: "https://example.com/good",
        title: "Good",
        extracted: true,
      },
    ],
    progressLog: [null, ...oversizedLog, { code: "unknown", timestamp: 1 }],
  });
  const unrecoverable = makeReportRecord({
    reportId: "corrupt-status",
    status: "not-a-status",
  });

  await writeRawResearchRecords([valid, recoverable, unrecoverable]);

  const loaded = await ResearchStore.listReports();
  Assert.deepEqual(
    loaded.map(r => r.reportId),
    ["valid-report", "recoverable-report"],
    "Unrecoverable rows are skipped without losing valid reports"
  );
  Assert.equal(
    loaded[1].sources.length,
    1,
    "Invalid stored sources are dropped during recovery"
  );
  Assert.equal(
    loaded[1].progressLog.length,
    MAX_PROGRESS_LOG_ENTRIES,
    "Oversized progressLog is capped on load"
  );
});

add_task(async function test_deleteReport_removes_only_target() {
  await resetResearchStore();

  await ResearchStore.saveReport(makeReportRecord({ reportId: "keep-me" }));
  await ResearchStore.saveReport(makeReportRecord({ reportId: "delete-me" }));
  await ResearchStore.deleteReport("delete-me");

  Assert.deepEqual(
    (await ResearchStore.listReports()).map(r => r.reportId),
    ["keep-me"],
    "deleteReport removes only the targeted report"
  );
});

add_task(async function test_shutdown_blocker_waits_and_hides_pii() {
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
  const report = makeReportRecord({
    reportId: "private-report-secret-id",
    topic: "Confidential health query",
  });
  let writeFinished = false;
  const savePromise = store.saveReport(report).then(() => {
    writeFinished = true;
  });

  const state = fetchState();
  Assert.equal(
    state.pendingWrites.length,
    1,
    "Shutdown state tracks queued write"
  );
  Assert.ok(
    !JSON.stringify(state).includes("private-report-secret-id") &&
      !JSON.stringify(state).includes("Confidential"),
    "Shutdown state exposes neither report IDs nor topics"
  );

  const shutdownPromise = barrier.wait().then(() => {
    Assert.ok(writeFinished, "Shutdown waits for pending write to finish");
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
    const loaded = await verifyStore.listReports();
    Assert.equal(
      loaded.length,
      1,
      "Write protected by shutdown blocker persisted"
    );
    Assert.equal(loaded[0].reportId, "private-report-secret-id");
  } finally {
    await verifyStore.close();
  }
});
