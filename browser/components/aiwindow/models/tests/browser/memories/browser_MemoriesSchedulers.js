/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { MemoriesSchedulers } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesSchedulers.sys.mjs"
);
const { MemoriesManager } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesManager.sys.mjs"
);
const { JourneyManager } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/journeys/JourneyManager.sys.mjs"
);
const { DigestManager } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/digests/DigestManager.sys.mjs"
);
const { JourneyStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/journeys/JourneyStore.sys.mjs"
);
const { MemoryStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoryStore.sys.mjs"
);
const {
  PREF_GENERATE_MEMORIES_FROM_HISTORY,
  PREF_GENERATE_MEMORIES_FROM_CONVERSATION,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesConstants.sys.mjs"
);
const { ChatStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/ChatStore.sys.mjs"
);
const { PURPOSES } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs"
);
const { MockEngineManager } = ChromeUtils.importESModule(
  "resource://testing-common/AIWindowTestUtils.sys.mjs"
);

const PREF_FIRSTRUN_HAS_COMPLETED = "browser.smartwindow.firstrun.hasCompleted";
const PREF_TOU_CONSENT_TIME = "browser.smartwindow.tos.consentTime";
const PREF_LAST_USAGE_TIME = "browser.smartwindow.lastSmartWindowUsageTime";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// Mirror the cooldown and maintenance interval defaults in firefox.js.
const COOLDOWN_MS = 4 * HOUR_MS;
const MAINTENANCE_INTERVAL_MS = 4 * HOUR_MS;
const PREF_COOLDOWN = "browser.smartwindow.memoriesSchedulerCooldownInMs";
const PREF_MAINTENANCE_INTERVAL =
  "browser.smartwindow.memoriesMaintenanceIntervalInMs";

let gAIWindow;
let gMemorySeq = 0;
let gMockEngineManager;

/**
 * Remove every memory (including soft-deleted ones) so each task starts from a
 * known-empty MemoryStore.
 */
async function clearMemories() {
  const memories = await MemoryStore.getMemories({ includeSoftDeleted: true });
  for (const memory of memories) {
    await MemoryStore.hardDeleteMemory(memory.id);
  }
}

/**
 * Store a memory that is due for maintenance (last aged two days ago) and
 * strong enough to survive the decay check, so a completed maintenance pass is
 * observable as a bumped `updated_at` rather than a deletion.
 *
 * @returns {Promise<{id: string, updatedAt: number}>}  The stored memory's id and updated_at.
 */
async function addDueMemory() {
  const twoDaysAgo = Date.now() - 2 * DAY_MS;
  const memory = await MemoryStore.addMemory({
    memory_summary: `Scheduler test memory ${gMemorySeq++}`,
    created_at: twoDaysAgo,
    updated_at: twoDaysAgo,
    last_accessed: twoDaysAgo,
    lifetime_accessed_count: 100,
    merge_count: 5,
  });
  return { id: memory.id, updatedAt: memory.updated_at };
}

// The maintenance run recorded for a store holding one memory from
// addDueMemory: aged, too young to change type, and kept.
const DUE_MEMORY_MAINTENANCE_RUN = Object.freeze({
  memories_before: 1,
  soft_deleted_removed: 0,
  memories_skipped: 0,
  memories_aged: 1,
  promoted_to_long_term: 0,
  promoted_to_durable: 0,
  demoted_to_long_term: 0,
  demoted_to_short_term: 0,
  memories_decayed: 0,
  memories_after: 1,
  outcome: "success",
});

// The journey maintenance run recorded when no journeys are stored.
const EMPTY_JOURNEY_MAINTENANCE_RUN = Object.freeze({
  journeys_before: 0,
  journeys_removed: 0,
  journeys_after: 0,
  journeys_eligible_after: 0,
  outcome: "success",
});

/**
 * Read a memory's maintenance clock after a tick.
 *
 * @param {string} id            The memory ID
 * @returns {Promise<?number>}   `updated_at`, or null if the memory is gone.
 */
async function getUpdatedAt(id) {
  const [memory] = await MemoryStore.getMemories({
    includeSoftDeleted: true,
    memoryIds: new Set([id]),
  });
  return memory?.updated_at ?? null;
}

add_setup(async function () {
  await clearMemories();
  await PlacesUtils.history.clear();
  await ChatStore.deleteAllConversations();

  // The scheduler is a singleton shared with the rest of the browser. Drop any
  // instance an earlier test file left behind so each task here builds its own.
  MemoriesSchedulers.stop();

  // One mock for the whole file: MemoriesManager caches the generation
  // Conversation, so a per-task mock would leave later runs routed to an engine
  // whose _createEngine stub had already been restored.
  gMockEngineManager = new MockEngineManager();
  registerCleanupFunction(() => gMockEngineManager.cleanupMocks());

  // Hold both sources off while the window opens.
  await SpecialPowers.pushPrefEnv({
    set: [
      [PREF_GENERATE_MEMORIES_FROM_HISTORY, false],
      [PREF_GENERATE_MEMORIES_FROM_CONVERSATION, false],
    ],
  });

  gAIWindow = await AIWindowTestUtils.openAIWindow();
  await BrowserTestUtils.waitForMutationCondition(
    gAIWindow.document.documentElement,
    { attributes: true },
    () => AIWindowTestUtils.isAIWindow(gAIWindow)
  );

  registerCleanupFunction(async () => {
    MemoriesSchedulers.stop();
    await BrowserTestUtils.closeWindow(gAIWindow);
    await clearMemories();
    await PlacesUtils.history.clear();
    await ChatStore.deleteAllConversations();
    // Stamped by AIWindow when the window becomes active.
    Services.prefs.clearUserPref(PREF_LAST_USAGE_TIME);
  });
});

describe("MemoriesSchedulers", () => {
  let env = null;

  afterEach(async () => {
    await stopScheduler(env);
    env = null;
  });

  describe("when the generation cooldown has elapsed", () => {
    beforeEach(async () => {
      // Generation watermark set long enough that the gate should pass
      env = await startScheduler({
        watermarkMs: Date.now() - COOLDOWN_MS - HOUR_MS,
      });
    });

    /**
     * A full tick with the cooldown cleared and a real page visit pending runs
     * maintenance, journey maintenance, generation, merging, journey generation and
     * digest generation, in that order, and the maintenance pass actually ages the
     * store.
     */
    it("should run maintenance, journey maintenance, generation, merging, journey generation and digest generation in order", async () => {
      const {
        scheduler,
        maintenance,
        generate,
        merge,
        journeyMaintenance,
        journeys,
        digests,
      } = env;
      const memory = await addDueMemory();
      await visitPage("https://example.com/scheduler-tick");

      await scheduler.notify();

      Assert.ok(maintenance.calledOnce, "Maintenance should have run.");
      Assert.ok(generate.calledOnce, "Generation should have run.");
      Assert.ok(merge.calledOnce, "Merging should have run.");
      Assert.ok(journeys.calledOnce, "Journey generation should have run.");
      Assert.ok(digests.calledOnce, "Digest generation should have run.");
      sinon.assert.callOrder(
        maintenance,
        journeyMaintenance,
        generate,
        merge,
        journeys,
        digests
      );
      Assert.ok(
        journeys.firstCall.args[0].some(({ id }) => id === memory.id),
        "Journey generation should receive the live memories."
      );

      Assert.greater(
        await getUpdatedAt(memory.id),
        memory.updatedAt,
        "Maintenance should have aged the memory for real."
      );
    });

    /**
     * Maintenance also ignores the evidence accumulation check that gates
     * generation and merging.
     */
    it("should run maintenance when no generation trigger is met", async () => {
      const {
        scheduler,
        maintenance,
        generate,
        merge,
        journeyMaintenance,
        journeys,
      } = env;
      const memory = await addDueMemory();
      await JourneyStore.addOrUpdateJourney({
        memoryId: "orphan",
        headline: "Orphan",
        status: "Started",
      });

      // No page visited and the chat source is off, so generation shouldn't run
      // despite the watermark being old enough
      await scheduler.notify();

      Assert.ok(
        maintenance.calledOnce,
        "Maintenance should run with no generation trigger met."
      );
      Assert.ok(generate.notCalled, "Generation needs a trigger.");
      Assert.ok(merge.notCalled, "Merging needs a trigger.");
      Assert.ok(journeys.notCalled, "Journey generation needs a trigger.");
      Assert.ok(
        journeyMaintenance.calledOnce,
        "Journey maintenance should run with no generation trigger met."
      );

      Assert.greater(
        await getUpdatedAt(memory.id),
        memory.updatedAt,
        "The memory should have been aged with no trigger armed."
      );
      Assert.equal(
        await JourneyStore.get("orphan"),
        null,
        "The orphaned journey should have been removed with no trigger armed."
      );
      assertGenerationRunEvent(
        Glean.smartWindow.memoriesMaintenanceRun,
        DUE_MEMORY_MAINTENANCE_RUN
      );
      assertGenerationRunEvent(Glean.smartWindow.journeysMaintenanceRun, {
        journeys_before: 1,
        journeys_removed: 1, // The orphaned journey
        journeys_after: 0,
        journeys_eligible_after: 0,
        outcome: "success",
      });
    });

    /**
     * Maintenance should run based on its own clock across scheduler ticks. Make
     * sure maintenance doesn't trigger on ticks within its cooldown.
     */
    it("should skip maintenance on ticks within its interval", async () => {
      const { scheduler, maintenance, journeyMaintenance } = env;
      await addDueMemory();

      await scheduler.notify();
      await scheduler.notify();
      await scheduler.notify();

      Assert.ok(
        maintenance.calledOnce,
        "Maintenance should run once across three back-to-back ticks."
      );
      Assert.ok(
        journeyMaintenance.calledOnce,
        "Journey maintenance should run once across three back-to-back ticks."
      );
      assertGenerationRunEvent(
        Glean.smartWindow.memoriesMaintenanceRun,
        DUE_MEMORY_MAINTENANCE_RUN
      );
      assertGenerationRunEvent(
        Glean.smartWindow.journeysMaintenanceRun,
        EMPTY_JOURNEY_MAINTENANCE_RUN
      );
    });

    /**
     * Maintenance stays behind the LLM 429 backoff gate. It makes no LLM call, but a
     * backed-off scheduler is deliberately left fully idle.
     */
    it("should skip maintenance during the LLM 429 backoff", async () => {
      const { scheduler, maintenance, generate, journeyMaintenance, journeys } =
        env;
      const memory = await addDueMemory();
      await visitPage("https://example.com/backoff");

      // A rate-limited generation backs the scheduler off.
      generate.rejects({ status: 429 });
      await scheduler.notify();
      Assert.ok(generate.calledOnce, "Generation should have been attempted.");
      maintenance.resetHistory();
      journeyMaintenance.resetHistory();
      generate.resetHistory();
      journeys.resetHistory();
      Services.fog.testResetFOG();
      const backedOffUpdatedAt = await getUpdatedAt(memory.id);

      // Maintenance is due on every tick with an interval of 0, so only the
      // backoff can hold it.
      await SpecialPowers.pushPrefEnv({
        set: [[PREF_MAINTENANCE_INTERVAL, 0]],
      });
      await scheduler.notify();

      Assert.ok(maintenance.notCalled, "Backoff should skip maintenance.");
      Assert.ok(
        journeyMaintenance.notCalled,
        "Backoff should skip journey maintenance."
      );
      Assert.ok(generate.notCalled, "Backoff should skip generation.");
      Assert.ok(journeys.notCalled, "Backoff should skip journey generation.");

      Assert.equal(
        await getUpdatedAt(memory.id),
        backedOffUpdatedAt,
        "The memory should be untouched while backed off."
      );
      Assert.equal(
        Glean.smartWindow.memoriesMaintenanceRun.testGetValue(),
        null,
        "No maintenance run should be recorded while backed off."
      );
      Assert.equal(
        Glean.smartWindow.journeysMaintenanceRun.testGetValue(),
        null,
        "No journey maintenance run should be recorded while backed off."
      );

      // The backoff lasts until it expires or the browser restarts.
      await restartScheduler().notify();
      await SpecialPowers.popPrefEnv();

      Assert.ok(
        maintenance.calledOnce,
        "Maintenance should resume once the backoff clears."
      );
      Assert.ok(
        journeyMaintenance.calledOnce,
        "Journey maintenance should resume once the backoff clears."
      );
    });

    /**
     * A failing maintenance pass is contained: generation still runs, and the
     * attempt is stamped so the next tick does not immediately retry.
     */
    it("should contain a maintenance failure and not retry it on the next tick", async () => {
      const {
        scheduler,
        sandbox,
        maintenance,
        generate,
        merge,
        journeyMaintenance,
        journeys,
      } = env;
      Services.fog.testResetFOG();
      // Merge is stubbed, so record the status the real merge would.
      merge.callsFake(async ({ stats } = {}) => {
        stats.merge_status = "ran";
      });
      // Stub getMemories to simulate a broken maintenance run
      sandbox
        .stub(MemoryStore, "getMemories")
        .rejects(new Error("Memory store unavailable"));
      await visitPage("https://example.com/maintenance-failure");

      await scheduler.notify();

      Assert.ok(
        maintenance.calledOnce,
        "Maintenance should have been attempted."
      );
      Assert.ok(
        generate.calledOnce,
        "A maintenance failure should not block generation."
      );
      Assert.ok(
        merge.calledOnce,
        "A maintenance failure should not block merging."
      );
      Assert.ok(
        journeyMaintenance.calledOnce,
        "A memory maintenance failure should not block journey maintenance."
      );
      // The broken store also fails the memory read that feeds journey generation.
      Assert.ok(
        journeys.notCalled,
        "Journey generation should not run when the memory store is unavailable."
      );

      await scheduler.notify();

      Assert.ok(
        maintenance.calledOnce,
        "A failed maintenance pass should not retry on the next tick but wait until enough time has elapsed based on its watermark."
      );

      // The run is still recorded. The memory counts can't be read from the
      // broken store, so they are left out rather than failing the run.
      assertGenerationRunEvent(Glean.smartWindow.memoriesGenerationRun, {
        generation_triggered: true,
        merge_status: "ran",
        outcome: "success",
      });
      // The failed maintenance run is recorded once, with nothing counted.
      assertGenerationRunEvent(Glean.smartWindow.memoriesMaintenanceRun, {
        outcome: "error",
        error_type: "firefox_internal",
      });
      // Journey maintenance reads memories from the same broken store. Only
      // the stored journey count, which doesn't, is recorded.
      assertGenerationRunEvent(Glean.smartWindow.journeysMaintenanceRun, {
        journeys_after: 0,
        outcome: "error",
        error_type: "firefox_internal",
      });
    });

    /**
     * A failed journey maintenance pass is contained: memory maintenance,
     * generation, merging and journey generation still run, and the failed attempt
     * is stamped so the next tick does not immediately retry.
     */
    it("should contain a journey maintenance failure and not retry it on the next tick", async () => {
      const {
        scheduler,
        sandbox,
        maintenance,
        generate,
        merge,
        journeyMaintenance,
        journeys,
      } = env;
      // Replace the spy with a stub to simulate a broken journey maintenance run
      journeyMaintenance.restore();
      const failingJourneyMaintenance = sandbox
        .stub(JourneyManager, "runJourneyMaintenance")
        .rejects(new Error("Journey store unavailable"));
      await addDueMemory();
      await visitPage("https://example.com/journey-maintenance-failure");

      await scheduler.notify();

      Assert.ok(
        failingJourneyMaintenance.calledOnce,
        "Journey maintenance should have been attempted."
      );
      Assert.ok(
        maintenance.calledOnce,
        "A journey maintenance failure should not block memory maintenance."
      );
      Assert.ok(
        generate.calledOnce,
        "A journey maintenance failure should not block generation."
      );
      Assert.ok(
        merge.calledOnce,
        "A journey maintenance failure should not block merging."
      );
      Assert.ok(
        journeys.calledOnce,
        "A journey maintenance failure should not block journey generation."
      );

      await scheduler.notify();

      Assert.ok(
        failingJourneyMaintenance.calledOnce,
        "A failed journey maintenance pass should not retry on the next tick."
      );
      const events =
        Glean.smartWindow.journeysMaintenanceRun.testGetValue() ?? [];
      Assert.equal(
        events.length,
        1,
        "Only the failed journey maintenance run should be recorded."
      );
      Assert.equal(
        events[0].extra.outcome,
        "error",
        "A journey maintenance run that fails before reading anything is recorded as an error."
      );
    });

    /**
     * The cooldown clock is persisted, so a scheduler standing up fresh the way it
     * would after a browser restart is still held by a run from before it existed.
     */
    it("should hold a new scheduler with the persisted cooldown", async () => {
      const { scheduler, generate, merge } = env;
      await visitPage("https://example.com/persisted-cooldown");

      await scheduler.notify();
      Assert.ok(generate.calledOnce, "The first tick should generate.");

      Assert.greater(
        await MemoriesManager.getLastGenerationRunTimestamp(),
        await MemoriesManager.getLastSessionMemoryTimestamp(),
        "The run should be stamped at wall clock, ahead of the watermark the stubbed run left behind."
      );

      MemoriesSchedulers.stop();
      const restarted = MemoriesSchedulers.maybeRunAndSchedule();
      // Arm the new instance's own trigger, so only the cooldown can hold it.
      await visitPage("https://example.com/persisted-cooldown-restart");
      await restarted.notify();

      Assert.ok(
        generate.calledOnce,
        "A restarted scheduler should still be held by the persisted cooldown, and generation should not be called again."
      );
      Assert.ok(
        merge.calledOnce,
        "Merging should be held with generation, and merge should not be called again."
      );
    });

    /**
     * A tick that finds no evidence stamps the cooldown clock, so the scheduler
     * waits out a full cooldown before looking again instead of re-checking every
     * two minutes. Accumulated browsing evidence survives that wait.
     */
    it("should stamp the cooldown clock on a tick with no trigger met", async () => {
      const { scheduler, generate } = env;
      const beforeTickMs = Date.now();

      // Cooldown elapsed, but nothing visited and the chat source is off.
      await scheduler.notify();

      Assert.ok(generate.notCalled, "Generation needs a trigger.");
      Assert.greaterOrEqual(
        await MemoriesManager.getLastGenerationRunTimestamp(),
        beforeTickMs,
        "A tick with no trigger met should stamp the persisted cooldown clock, so the wait survives a restart."
      );

      // Add a visit to check the cooldown clock is respected
      await visitPage("https://example.com/no-trigger-then-visit");
      await scheduler.notify();

      Assert.ok(
        generate.notCalled,
        "Evidence arriving right after a no-trigger tick should be held by the freshly stamped cooldown. Generation should not trigger."
      );

      // A cooldown of 0 has always elapsed, as four hours of ticks would.
      await SpecialPowers.pushPrefEnv({ set: [[PREF_COOLDOWN, 0]] });
      await scheduler.notify();
      await SpecialPowers.popPrefEnv();

      Assert.ok(
        generate.calledOnce,
        "The page visited during the wait should still be pending, and generation should run once the cooldown clears."
      );
    });

    /**
     * A retryable generation failure leaves the clock unstamped, so the run stays
     * governed by the short transient backoff instead of the four-hour cooldown.
     */
    it("should leave the cooldown clock unstamped after a retryable generation failure", async () => {
      const { scheduler, generate, merge, journeys } = env;
      generate.rejects({ status: 503 });
      await addDueMemory();
      await visitPage("https://example.com/retryable-failure");

      await scheduler.notify();

      Assert.ok(generate.calledOnce, "Generation should have been attempted.");
      Assert.ok(merge.notCalled, "A failed generation should not merge.");
      Assert.ok(
        journeys.notCalled,
        "A failed generation should not generate journeys."
      );
      Assert.equal(
        (await MemoryStore.getMeta()).last_generation_run_ts,
        0,
        "A retryable failure should not stamp the persisted cooldown clock."
      );

      generate.resolves([{}]);
      // The backoff lasts until it expires or the browser restarts.
      const restarted = restartScheduler();
      await visitPage("https://example.com/retryable-retry");
      await restarted.notify();

      Assert.equal(
        generate.callCount,
        2,
        "Generation should retry once the transient backoff clears rather than wait out the cooldown."
      );
      Assert.ok(
        journeys.calledOnce,
        "Journey generation should run once generation succeeds."
      );
    });

    /**
     * A permanent generation failure, such as failing to create the ML engine,
     * stamps the cooldown clock so the scheduler waits out a full cooldown instead
     * of retrying on every tick.
     */
    it("should stamp the cooldown clock after a permanent generation failure", async () => {
      const { scheduler, generate, merge } = env;
      generate.rejects(new Error("Failed to create engine"));
      await visitPage("https://example.com/permanent-failure");
      const beforeTickMs = Date.now();

      await scheduler.notify();

      Assert.ok(generate.calledOnce, "Generation should have been attempted.");
      Assert.ok(merge.notCalled, "A failed generation should not merge.");
      Assert.greaterOrEqual(
        await MemoriesManager.getLastGenerationRunTimestamp(),
        beforeTickMs,
        "A permanent failure should stamp the persisted cooldown clock."
      );

      await visitPage("https://example.com/permanent-failure-retry");
      await scheduler.notify();

      Assert.ok(
        generate.calledOnce,
        "Generate should not get an additional call because cooldown period has not elapsed."
      );
    });

    /**
     * A retryable digest generation failure puts the scheduler into the transient
     * backoff after journey generation has run.
     */
    it("should back off after a retryable digest generation failure", async () => {
      const { scheduler, sandbox, maintenance, generate, journeys, digests } =
        env;
      // Replace the spy with a stub to simulate a retryable digest failure
      digests.restore();
      const failingDigests = sandbox
        .stub(DigestManager, "generateAndPersistDigestSuggestions")
        .rejects({ status: 503 });
      await addDueMemory();
      await visitPage("https://example.com/retryable-digest-failure");

      await scheduler.notify();

      Assert.ok(generate.calledOnce, "Generation should have run.");
      Assert.ok(journeys.calledOnce, "Journey generation should have run.");
      Assert.ok(
        failingDigests.calledOnce,
        "Digest generation should have been attempted."
      );
      sinon.assert.callOrder(journeys, failingDigests);

      // Maintenance is due on every tick with an interval of 0, so only the
      // backoff can hold it.
      await SpecialPowers.pushPrefEnv({
        set: [[PREF_MAINTENANCE_INTERVAL, 0]],
      });
      await scheduler.notify();
      await SpecialPowers.popPrefEnv();

      Assert.ok(
        maintenance.calledOnce,
        "The transient backoff should skip the next tick."
      );
      Assert.ok(
        failingDigests.calledOnce,
        "Digest generation should not run again during the backoff."
      );
    });

    /**
     * A retryable journey generation failure puts the scheduler into the transient
     * backoff, but the generation clock is already stamped so memories are not
     * regenerated when the backoff clears.
     */
    it("should back off after a retryable journey generation failure without regenerating memories", async () => {
      const {
        scheduler,
        sandbox,
        maintenance,
        generate,
        merge,
        journeys,
        digests,
      } = env;
      Services.fog.testResetFOG();
      // Merge is stubbed, so record the status the real merge would.
      merge.callsFake(async ({ stats } = {}) => {
        stats.merge_status = "ran";
      });
      // Replace the spy with a stub to simulate a retryable journey failure
      journeys.restore();
      const failingJourneys = sandbox
        .stub(JourneyManager, "generateAndPersistJourneys")
        .rejects({ status: 503 });
      await addDueMemory();
      await visitPage("https://example.com/retryable-journey-failure");

      await scheduler.notify();

      Assert.ok(generate.calledOnce, "Generation should have run.");
      Assert.ok(merge.calledOnce, "Merging should have run.");
      Assert.ok(
        failingJourneys.calledOnce,
        "Journey generation should have been attempted."
      );
      Assert.ok(
        digests.calledOnce,
        "Digest generation should still run after a journey failure."
      );
      Assert.greater(
        (await MemoryStore.getMeta()).last_generation_run_ts,
        0,
        "A journey failure should not leave the generation clock unstamped."
      );

      // Maintenance is due on every tick with an interval of 0, so only the
      // backoff can hold it.
      await SpecialPowers.pushPrefEnv({
        set: [[PREF_MAINTENANCE_INTERVAL, 0]],
      });
      await scheduler.notify();
      await SpecialPowers.popPrefEnv();

      Assert.ok(
        maintenance.calledOnce,
        "The transient backoff should skip the next tick."
      );

      // The backoff lasts until it expires or the browser restarts.
      await restartScheduler().notify();

      Assert.ok(
        generate.calledOnce,
        "Memories should not be regenerated after a journey failure."
      );

      // Journey generation isn't part of the run, so its failure doesn't
      // change the recorded outcome.
      assertGenerationRunEvent(Glean.smartWindow.memoriesGenerationRun, {
        generation_triggered: true,
        memories_before: 1,
        merge_status: "ran",
        memories_after: 1,
        outcome: "success",
      });
      // The stub throws before filling in any stats, so the scheduler records
      // it as other.
      assertGenerationRunEvent(Glean.smartWindow.journeysGenerationRun, {
        journeys_eligible_after: 0,
        outcome: "error",
        error_stage: "other",
        error_type: "transient",
      });
    });
  });

  describe("when the generation cooldown has not elapsed", () => {
    beforeEach(async () => {
      // Generation watermark set to `now`, so generation should not run, only maintenance
      env = await startScheduler({ watermarkMs: Date.now() });
    });

    /**
     * Maintenance is on its own clock, so it runs even when the generation cooldown
     * has not elapsed.
     */
    it("should run maintenance and journey maintenance but hold generation", async () => {
      const {
        scheduler,
        maintenance,
        generate,
        merge,
        journeyMaintenance,
        journeys,
      } = env;
      const memory = await addDueMemory();
      await visitPage("https://example.com/cooldown-unmet");

      await scheduler.notify();

      Assert.ok(
        maintenance.calledOnce,
        "Maintenance should run despite the generation cooldown."
      );
      Assert.ok(
        generate.notCalled,
        "Generation should be held by the cooldown."
      );
      Assert.ok(merge.notCalled, "Merging should be held by the cooldown.");
      Assert.ok(
        journeyMaintenance.calledOnce,
        "Journey maintenance should run despite the generation cooldown."
      );
      Assert.ok(
        journeys.notCalled,
        "Journey generation should be held by the cooldown."
      );

      Assert.greater(
        await getUpdatedAt(memory.id),
        memory.updatedAt,
        "The memory should have been aged while generation was held."
      );
      assertGenerationRunEvent(
        Glean.smartWindow.memoriesMaintenanceRun,
        DUE_MEMORY_MAINTENANCE_RUN
      );
      assertGenerationRunEvent(
        Glean.smartWindow.journeysMaintenanceRun,
        EMPTY_JOURNEY_MAINTENANCE_RUN
      );
    });

    /**
     * Once the maintenance interval has elapsed, the next tick runs it again.
     */
    it("should run maintenance again once its interval has elapsed", async () => {
      const { scheduler, maintenance, journeyMaintenance } = env;
      await addDueMemory();

      await scheduler.notify();
      Assert.ok(
        maintenance.calledOnce,
        "Maintenance should run on first tick."
      );
      assertGenerationRunEvent(
        Glean.smartWindow.memoriesMaintenanceRun,
        DUE_MEMORY_MAINTENANCE_RUN
      );
      assertGenerationRunEvent(
        Glean.smartWindow.journeysMaintenanceRun,
        EMPTY_JOURNEY_MAINTENANCE_RUN
      );
      Services.fog.testResetFOG();

      // An interval of 0 has always elapsed, so the next tick runs it again.
      await SpecialPowers.pushPrefEnv({
        set: [[PREF_MAINTENANCE_INTERVAL, 0]],
      });
      await scheduler.notify();
      await SpecialPowers.popPrefEnv();

      Assert.equal(
        maintenance.callCount,
        2,
        "Maintenance should run again once its interval has elapsed."
      );
      Assert.equal(
        journeyMaintenance.callCount,
        2,
        "Journey maintenance should run again once its interval has elapsed."
      );
      // The first run aged the memory, so the second skips it.
      assertGenerationRunEvent(Glean.smartWindow.memoriesMaintenanceRun, {
        ...DUE_MEMORY_MAINTENANCE_RUN,
        memories_skipped: 1,
        memories_aged: 0,
      });
      assertGenerationRunEvent(
        Glean.smartWindow.journeysMaintenanceRun,
        EMPTY_JOURNEY_MAINTENANCE_RUN
      );
    });
  });

  describe("when the persisted run time has aged out but the watermark is fresh", () => {
    beforeEach(async () => {
      env = await startScheduler({
        watermarkMs: Date.now(),
        lastGenerationMs: Date.now() - COOLDOWN_MS - HOUR_MS,
      });
    });

    /**
     * Generation resumes once the persisted run time has aged out, even though the
     * watermark says the last processed event was a moment ago.
     */
    it("should resume generation", async () => {
      const { scheduler, generate } = env;
      await visitPage("https://example.com/cooldown-elapsed");

      await scheduler.notify();

      Assert.ok(
        generate.calledOnce,
        "A fresh watermark should not hold generation once the run time has aged out."
      );
    });
  });

  describe("when generation pulls sources past the watermark", () => {
    /**
     * The watermark is the last timestamp already processed, so the chat trigger must
     * read strictly past it or pull messages that were included in the last processed
     * session.
     */
    it("should not pull a chat message sitting exactly on the watermark", async () => {
      const boundaryMs = Date.now() - 10 * HOUR_MS;
      const laterMs = boundaryMs + HOUR_MS;
      const boundaryBody = "Planning a trip to Lisbon in April";
      const laterBody = "Looking for hotels near Alfama";

      env = await startScheduler({
        watermarkMs: boundaryMs,
        conversationEnabled: true,
        // Chat is the only armed trigger, so the pull can only come from it.
        historyEnabled: false,
        stubGeneration: false,
      });
      const { scheduler, sandbox, generate } = env;
      await addChatMessage(boundaryMs, boundaryBody);
      await addChatMessage(laterMs, laterBody);

      const findMessagesByDate = sandbox.spy(ChatStore, "findMessagesByDate");

      const tick = scheduler.notify();

      const turn = await gMockEngineManager.captureRequest({
        purpose: PURPOSES.MEMORY_GENERATION,
      });

      Assert.ok(
        generate.calledOnce,
        "A genuinely new message should still trigger generation."
      );

      Assert.equal(
        findMessagesByDate.callCount,
        2,
        "The trigger and generation should each have pulled chats."
      );
      for (const call of findMessagesByDate.getCalls()) {
        Assert.equal(
          call.args[0].getTime(),
          boundaryMs + 1,
          "Every chat pull should start one ms past the watermark."
        );
        Assert.deepEqual(
          (await call.returnValue).map(message => message.content?.body),
          [laterBody],
          "Only the message past the watermark should be pulled; the one exactly on the watermark was already consumed."
        );
      }

      const serializedArgs = JSON.stringify(turn.request.args);
      Assert.ok(
        serializedArgs.includes(laterBody),
        "The prompt should carry the message past the watermark."
      );
      Assert.ok(
        !serializedArgs.includes(boundaryBody),
        "The prompt should not carry the message sitting exactly on the watermark."
      );

      // No candidates, so the pipeline returns before the filter step and makes
      // no further request.
      turn.respond("[]");
      await tick;

      Assert.equal(
        await MemoriesManager.getLastSessionMemoryTimestamp(),
        laterMs,
        "The watermark should have advanced to exactly the last processed message."
      );

      gMockEngineManager.assertAllRequestsHandled();
    });

    /**
     * The watermark is the last timestamp already processed, so the browsing trigger must
     * read strictly past it or pull webpages that were included in the last processed
     * session.
     */
    it("should not pull a page visit sitting exactly on the watermark", async () => {
      const boundaryMs = Date.now() - 10 * HOUR_MS;
      const laterMs = boundaryMs + 60 * 1000;
      const boundaryUrl = "https://example.com/sourdough-starter";
      const laterUrl = "https://example.com/cast-iron-skillet";
      const boundaryTitle = "Sourdough starter guide";
      const laterTitle = "Cast iron skillet care";

      env = await startScheduler({
        watermarkMs: boundaryMs,
        conversationEnabled: false,
        historyEnabled: true,
        stubGeneration: false,
      });
      const { scheduler, sandbox, generate } = env;
      await writePageVisitToMozPlaces(boundaryUrl, boundaryTitle, boundaryMs);
      await writePageVisitToMozPlaces(laterUrl, laterTitle, laterMs);

      const getRecentHistory = sandbox.spy(
        MemoriesManager,
        "_getRecentHistory"
      );

      // Arm the browsing trigger. This page gets no moz_places_metadata row, so
      // it cannot turn up in the pull being asserted on.
      await visitPage("https://example.com/history-boundary-trigger");

      const tick = scheduler.notify();

      const turn = await gMockEngineManager.captureRequest({
        purpose: PURPOSES.MEMORY_GENERATION,
      });

      Assert.ok(generate.calledOnce, "Generation should have run for real.");
      Assert.ok(
        getRecentHistory.calledOnce,
        "The run should have made exactly one history pull."
      );

      const pulled = await getRecentHistory.firstCall.returnValue;
      Assert.deepEqual(
        pulled.map(row => row.url),
        [laterUrl],
        "Only the visit past the watermark should be pulled; the one exactly on the watermark was already processed."
      );

      Assert.equal(
        getRecentHistory.firstCall.args[0].sinceMicros,
        (boundaryMs + 1) * 1000,
        "The pull should start one ms past the watermark."
      );

      const serializedArgs = JSON.stringify(turn.request.args);
      Assert.ok(
        serializedArgs.includes(laterTitle),
        "The prompt should carry the visit past the watermark."
      );
      Assert.ok(
        !serializedArgs.includes(boundaryTitle),
        "The prompt should not carry the visit sitting exactly on the watermark."
      );

      // No candidates, so the pipeline returns before the filter step and makes
      // no further request.
      turn.respond("[]");
      await tick;

      Assert.equal(
        await MemoriesManager.getLastSessionMemoryTimestamp(),
        laterMs,
        "The watermark should have advanced to exactly the last processed visit."
      );

      gMockEngineManager.assertAllRequestsHandled();
    });
  });
});

/**
 * Start a freshly constructed scheduler with every enablement gate genuinely
 * satisfied: a real AI Window is open, and the source, firstrun and ToU consent
 * prefs are really set.
 *
 * Maintenance is spied rather than stubbed, so it runs for real against the
 * MemoryStore and tests can assert both that it was reached and what it did.
 * Generation and merging are the only stubs for now. Both are tested in
 * browser_MemoriesManager.js.
 *
 * Each test gets a new scheduler, so `#lastMaintenanceMs` always starts at 0
 * and the first tick is due for maintenance unless the test says otherwise.
 *
 * @param {object} options
 * @param {number} options.watermarkMs            Session-memory watermark to persist
 * @param {number} [options.lastGenerationMs]     Persisted cooldown clock. Left at 0
 *                                                so it seeds from `watermarkMs`; set
 *                                                it to drive the cooldown directly.
 * @param {boolean} [options.conversationEnabled] Whether the chat source is on
 * @param {boolean} [options.historyEnabled]      Whether the browsing source is on.
 *                                                Turn it off to attribute a run to
 *                                                the chat trigger alone.
 * @param {boolean} [options.stubGeneration]      Whether to stub generation out.
 *                                                Pass false to run the real pipeline,
 *                                                which a test must keep clear of the
 *                                                model. `generate` is then a spy.
 * @returns {Promise<object>}  `{ scheduler, sandbox, maintenance, generate, merge,
 *                             journeyMaintenance, journeys, digests }`, to pass to
 *                             stopScheduler.
 */
async function startScheduler({
  watermarkMs,
  lastGenerationMs = 0,
  conversationEnabled = false,
  historyEnabled = true,
  stubGeneration = true,
}) {
  // Clear the browser state and set prefs clean
  await clearMemories();
  await JourneyStore.clear();
  await SpecialPowers.pushPrefEnv({
    set: [
      [PREF_GENERATE_MEMORIES_FROM_HISTORY, historyEnabled],
      [PREF_GENERATE_MEMORIES_FROM_CONVERSATION, conversationEnabled],
      [PREF_FIRSTRUN_HAS_COMPLETED, true],
      [PREF_TOU_CONSENT_TIME, Math.floor(Date.now() / 1000)],
    ],
  });
  await MemoriesManager.setLastSessionMemoryTimestamp(watermarkMs);
  await MemoriesManager.setLastGenerationRunTimestamp(lastGenerationMs);
  Services.fog.testResetFOG();

  const sandbox = sinon.createSandbox();
  const maintenance = sandbox.spy(MemoriesManager, "runMemoryMaintenance");
  const generate = stubGeneration
    ? sandbox
        .stub(MemoriesManager, "generateMemoriesFromSessions")
        .resolves([{}])
    : sandbox.spy(MemoriesManager, "generateMemoriesFromSessions");
  const merge = sandbox.stub(MemoriesManager, "mergeMemories").resolves();
  const journeyMaintenance = sandbox.spy(
    JourneyManager,
    "runJourneyMaintenance"
  );
  const journeys = sandbox.spy(JourneyManager, "generateAndPersistJourneys");
  const digests = sandbox.spy(
    DigestManager,
    "generateAndPersistDigestSuggestions"
  );

  // Restart the memories scheduler clean
  MemoriesSchedulers.stop();
  const scheduler = MemoriesSchedulers.maybeRunAndSchedule();
  Assert.ok(
    scheduler,
    "Scheduler should start with a real AI Window open and every pref set."
  );

  return {
    scheduler,
    sandbox,
    maintenance,
    generate,
    merge,
    journeyMaintenance,
    journeys,
    digests,
  };
}

/**
 * Stop the scheduler and reset the state startScheduler set up.
 *
 * @param {?object} env  What startScheduler returned, or null if it didn't
 *                       finish, in which case its sandbox and prefs are left.
 */
async function stopScheduler(env) {
  MemoriesSchedulers.stop();
  env?.sandbox.restore();
  await JourneyStore.clear();
  if (env) {
    await SpecialPowers.popPrefEnv();
  }
  await MemoriesManager.setLastSessionMemoryTimestamp(0);
  await MemoriesManager.setLastGenerationRunTimestamp(0);
  await PlacesUtils.history.clear();
  await ChatStore.deleteAllConversations();
}

/**
 * Starts the scheduler over, as a browser restart would. Its persisted clocks
 * carry over, and its in-memory backoff and maintenance clock start fresh.
 *
 * @returns {MemoriesSchedulers}
 */
function restartScheduler() {
  MemoriesSchedulers.stop();
  return MemoriesSchedulers.maybeRunAndSchedule();
}
