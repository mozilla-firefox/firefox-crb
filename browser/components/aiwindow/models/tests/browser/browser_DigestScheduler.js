/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { DigestManager, DigestReportError } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/digests/DigestManager.sys.mjs"
);
const {
  classifyRunError,
  DIGEST_RUN_ERROR_CLASS,
  DigestScheduler,
  DigestSchedulerImpl,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/digests/DigestScheduler.sys.mjs"
);
const { DigestStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/digests/DigestStore.sys.mjs"
);
const { DIGEST_SCHEDULE_TYPE, DIGEST_STATUS } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/digests/DigestConstants.sys.mjs"
);

const DAILY_SCHEDULE = { type: DIGEST_SCHEDULE_TYPE.DAILY, hour: 9, minute: 0 };
const HOUR_MS = 60 * 60 * 1000;
const THROTTLE_BACKOFF_MS = 15 * 60 * 1000;
const TRANSIENT_BACKOFF_MS = 5 * 60 * 1000;
// Allowed difference between a time the test computes and one the scheduler
// computes a moment earlier or later
const TIME_TOLERANCE_MS = 5000;

async function resetStore() {
  for (const { id } of await DigestStore.getDigests()) {
    await DigestStore.deleteDigest(id);
  }
}

add_setup(async function setup() {
  // Keep the scheduler started at idle startup from running test digests
  DigestScheduler.resetForTesting();
  registerCleanupFunction(resetStore);
  await resetStore();
});

/**
 * Adds an enabled daily digest.
 *
 * @param {object} overrides - Digest fields to set.
 * @returns {Promise<object>} The stored digest.
 */
function addDigest(overrides = {}) {
  return DigestStore.addDigest({
    memory_id: "mem.0000abcd",
    title: "Tourist news in Lisbon",
    description: "New openings and events for visitors to Lisbon.",
    status: DIGEST_STATUS.ENABLED,
    schedule: DAILY_SCHEDULE,
    next_run_time: Date.now() + HOUR_MS,
    ...overrides,
  });
}

/**
 * Runs a task with a new scheduler and DigestManager.generateDigestReport
 * stubbed. By default a stubbed run succeeds and schedules the digest an hour
 * from now, as a real run would.
 *
 * @param {object} timing - Scheduler delays, in milliseconds.
 * @param {number} [timing.startupDelayMs=0]
 * @param {number} [timing.runSpacingMs=0]
 * @param {Function} task - Called with the scheduler and the stub.
 */
async function withScheduler({ startupDelayMs = 0, runSpacingMs = 0 }, task) {
  const scheduler = new DigestSchedulerImpl({
    startupDelayMs,
    runSpacingMs,
  });
  const generateDigestReport = sinon
    .stub(DigestManager, "generateDigestReport")
    .callsFake(async id => {
      await DigestStore.updateDigest(id, {
        last_run_time: Date.now(),
        next_run_time: Date.now() + HOUR_MS,
      });
      return null;
    });
  try {
    await task(scheduler, generateDigestReport);
  } finally {
    scheduler.uninit();
    generateDigestReport.restore();
    await resetStore();
  }
}

/**
 * Tests that nothing is scheduled while Smart Window is blocked, and that
 * scheduling resumes when the block is lifted
 */
add_task(async function test_blocked_state() {
  await withScheduler({}, async (scheduler, generateDigestReport) => {
    const digest = await addDigest();
    const isBlocked = sinon.stub(AIWindow, "isBlocked").get(() => true);
    try {
      // Start blocked
      await scheduler.init();
      Assert.strictEqual(
        scheduler.scheduledTime,
        null,
        "Nothing is scheduled while blocked"
      );

      // Lift the block
      isBlocked.get(() => false);
      await scheduler.onBlockedStateChanged();
      Assert.equal(
        scheduler.scheduledTime,
        digest.next_run_time,
        "Scheduling resumes when unblocked"
      );

      // Block again
      isBlocked.get(() => true);
      await scheduler.onBlockedStateChanged();
      Assert.strictEqual(
        scheduler.scheduledTime,
        null,
        "Scheduling is suspended when blocked again"
      );
      await scheduler.reschedule();
      Assert.strictEqual(
        scheduler.scheduledTime,
        null,
        "Rescheduling while blocked schedules nothing"
      );
    } finally {
      isBlocked.restore();
    }
    Assert.ok(generateDigestReport.notCalled, "No digest ran");
  });
});

/**
 * Tests that the timer is armed for the earliest next_run_time of an enabled
 * digest
 */
add_task(async function test_arms_at_earliest_next_run_time() {
  await withScheduler({}, async scheduler => {
    const now = Date.now();
    const earliest = await addDigest({ next_run_time: now + HOUR_MS });
    await addDigest({ next_run_time: now + 2 * HOUR_MS });
    await addDigest({
      status: DIGEST_STATUS.DISABLED,
      next_run_time: now + HOUR_MS / 2,
    });
    await addDigest({
      status: DIGEST_STATUS.SUGGESTED,
      next_run_time: now + HOUR_MS / 2,
    });
    await addDigest({
      schedule: { type: DIGEST_SCHEDULE_TYPE.ON_DEMAND },
      next_run_time: null,
    });

    await scheduler.init();
    Assert.equal(
      scheduler.scheduledTime,
      earliest.next_run_time,
      "Armed for the earliest enabled digest"
    );
  });
});

/**
 * Tests that nothing is armed without a scheduled digest, and that
 * reschedule picks up a newly scheduled one
 */
add_task(async function test_reschedule() {
  await withScheduler({}, async scheduler => {
    await scheduler.reschedule();
    Assert.strictEqual(
      scheduler.scheduledTime,
      null,
      "Rescheduling before init schedules anything"
    );

    await scheduler.init();
    Assert.strictEqual(
      scheduler.scheduledTime,
      null,
      "Nothing is armed without a scheduled digest"
    );

    const digest = await addDigest();
    await scheduler.reschedule();
    Assert.equal(
      scheduler.scheduledTime,
      digest.next_run_time,
      "Rescheduling arms for the new digest"
    );

    await DigestStore.deleteDigest(digest.id);
    await scheduler.reschedule();
    Assert.strictEqual(
      scheduler.scheduledTime,
      null,
      "Rescheduling after the digest is deleted disarms"
    );
  });
});

/**
 * Tests that the first run of an overdue digest waits for the startup delay
 */
add_task(async function test_startup_delay() {
  await withScheduler(
    { startupDelayMs: HOUR_MS },
    async (scheduler, generateDigestReport) => {
      await addDigest({ next_run_time: Date.now() - HOUR_MS });
      const before = Date.now();
      await scheduler.init();
      Assert.greaterOrEqual(
        scheduler.scheduledTime,
        before + HOUR_MS,
        "The overdue digest waits for the startup delay"
      );
      Assert.lessOrEqual(
        scheduler.scheduledTime,
        Date.now() + HOUR_MS,
        "The overdue digest runs right after the startup delay"
      );
      Assert.ok(generateDigestReport.notCalled, "No digest ran yet");
    }
  );
});

/**
 * Tests that due digests run one at a time, most overdue first, each once
 */
add_task(async function test_runs_due_digests_serially() {
  await withScheduler({}, async (scheduler, generateDigestReport) => {
    const now = Date.now();
    const first = await addDigest({ next_run_time: now - 3 * 24 * HOUR_MS });
    const third = await addDigest({ next_run_time: now - HOUR_MS });
    const second = await addDigest({ next_run_time: now - 2 * HOUR_MS });
    const notDue = await addDigest({ next_run_time: now + 2 * HOUR_MS });

    // Each run waits until the test lets it finish
    const finishRuns = [];
    generateDigestReport.callsFake(async id => {
      const { promise, resolve } = Promise.withResolvers();
      finishRuns.push(resolve);
      await promise;
      await DigestStore.updateDigest(id, {
        next_run_time: Date.now() + 3 * HOUR_MS,
      });
      return null;
    });

    await scheduler.init();
    for (let run = 1; run <= 3; run++) {
      await TestUtils.waitForCondition(
        () => finishRuns.length === run,
        `Run ${run} starts`
      );
      await TestUtils.waitForTick();
      Assert.equal(
        generateDigestReport.callCount,
        run,
        `Run ${run} is the only run started so far`
      );
      finishRuns[run - 1]();
    }
    await TestUtils.waitForCondition(
      () => scheduler.scheduledTime === notDue.next_run_time,
      "The timer is armed for the next scheduled digest"
    );
    Assert.deepEqual(
      generateDigestReport.args.map(([id]) => id),
      [first.id, second.id, third.id],
      "Digests run most overdue first, each once"
    );
  });
});

/**
 * Tests that digests due at the same time run at least the spacing apart
 */
add_task(async function test_run_spacing() {
  const runSpacingMs = 500;
  await withScheduler(
    { runSpacingMs },
    async (scheduler, generateDigestReport) => {
      const dueAt = Date.now() - HOUR_MS;
      await addDigest({ next_run_time: dueAt });
      await addDigest({ next_run_time: dueAt });

      const startTimes = [];
      generateDigestReport.callsFake(async id => {
        const now = Date.now();
        startTimes.push(now);
        await DigestStore.updateDigest(id, {
          last_run_time: now,
          next_run_time: now + HOUR_MS,
        });
        return null;
      });

      await scheduler.init();
      await TestUtils.waitForCondition(
        async () =>
          (await DigestManager.getDigests()).every(
            ({ last_run_time }) => last_run_time !== null
          ),
        "Both digests run and record their last run"
      );
      // Timers can fire a few milliseconds early
      Assert.greaterOrEqual(
        startTimes[1] - startTimes[0],
        runSpacingMs - 20,
        "The second run waits for the spacing"
      );

      const lastRunTimes = (await DigestManager.getDigests())
        .map(({ last_run_time }) => last_run_time)
        .sort((a, b) => a - b);
      Assert.deepEqual(
        lastRunTimes,
        startTimes,
        "Each digest's last_run_time is the time its run started"
      );
      Assert.greaterOrEqual(
        lastRunTimes[1] - lastRunTimes[0],
        runSpacingMs - 20,
        "The digests' last_run_times are at least the spacing apart"
      );
    }
  );
});

/**
 * Tests that a rate limited or transient failure holds every digest back for
 * its backoff and leaves the failed digest due
 */
add_task(async function test_backoff_holds_queue() {
  for (const [error, backoffMs, description] of [
    [
      Object.assign(new Error("Rate limited"), {
        searchErrorCategory: "http_error",
        httpStatus: 429,
      }),
      THROTTLE_BACKOFF_MS,
      "A rate limit",
    ],
    [
      Object.assign(new Error("Unavailable"), {
        searchErrorCategory: "http_error",
        httpStatus: 503,
      }),
      TRANSIENT_BACKOFF_MS,
      "A transient error",
    ],
  ]) {
    await withScheduler({}, async (scheduler, generateDigestReport) => {
      const now = Date.now();
      const failed = await addDigest({ next_run_time: now - 2 * HOUR_MS });
      await addDigest({ next_run_time: now - HOUR_MS });
      // generateDigestReport passes its errors to noteRunError
      generateDigestReport.callsFake(async () => {
        scheduler.noteRunError(error);
        throw error;
      });

      await scheduler.init();
      await TestUtils.waitForCondition(
        () => generateDigestReport.calledOnce && scheduler.scheduledTime,
        "The first digest runs and the timer is re-armed"
      );
      const expected = Date.now() + backoffMs;
      Assert.lessOrEqual(
        Math.abs(scheduler.scheduledTime - expected),
        TIME_TOLERANCE_MS,
        `${description} holds the queue for its backoff`
      );
      Assert.ok(
        generateDigestReport.calledOnceWith(failed.id),
        `${description} stops the other due digest from running`
      );
      Assert.deepEqual(
        await DigestManager.getDigestById(failed.id),
        failed,
        `${description} leaves the failed digest unchanged and due`
      );
    });
  }
});

/**
 * Tests that a backoff from a run the scheduler did not start, such as a
 * user's refresh, moves the armed timer
 */
add_task(async function test_note_run_error_moves_timer() {
  await withScheduler({}, async (scheduler, generateDigestReport) => {
    const digest = await addDigest({ next_run_time: Date.now() + 60 * 1000 });
    await scheduler.init();
    Assert.equal(scheduler.scheduledTime, digest.next_run_time, "Armed");

    Assert.equal(
      scheduler.noteRunError(
        new DigestReportError("Invalid", "invalid_format")
      ),
      DIGEST_RUN_ERROR_CLASS.PERMANENT,
      "A permanent error is classified"
    );
    Assert.equal(
      scheduler.scheduledTime,
      digest.next_run_time,
      "A permanent error does not move the timer"
    );
    for (const noError of [undefined, null]) {
      Assert.equal(
        scheduler.noteRunError(noError),
        DIGEST_RUN_ERROR_CLASS.PERMANENT,
        `A run rejecting with ${noError} is a permanent error, without throwing`
      );
    }

    Assert.equal(
      scheduler.noteRunError(makeStatusError(429)),
      DIGEST_RUN_ERROR_CLASS.THROTTLE,
      "A rate limit is classified"
    );
    await TestUtils.waitForCondition(
      () => scheduler.scheduledTime > digest.next_run_time,
      "The timer moves"
    );
    Assert.lessOrEqual(
      Math.abs(scheduler.scheduledTime - (Date.now() + THROTTLE_BACKOFF_MS)),
      TIME_TOLERANCE_MS,
      "The timer moves to the end of the backoff"
    );
    Assert.ok(generateDigestReport.notCalled, "No digest ran");
  });
});

/**
 * Tests that a permanent failure moves only the failed digest to its next
 * scheduled run
 */
add_task(async function test_permanent_failure_skips_digest() {
  await withScheduler({}, async (scheduler, generateDigestReport) => {
    const now = Date.now();
    const failed = await addDigest({
      next_run_time: now - 2 * HOUR_MS,
      last_run_time: now - 26 * HOUR_MS,
    });
    const other = await addDigest({ next_run_time: now - HOUR_MS });
    generateDigestReport
      .withArgs(failed.id)
      .rejects(new DigestReportError("Invalid page", "invalid_format"));

    await scheduler.init();
    await TestUtils.waitForCondition(
      () => generateDigestReport.calledTwice,
      "Both due digests run"
    );
    Assert.deepEqual(
      generateDigestReport.args.map(([id]) => id),
      [failed.id, other.id],
      "The other digest runs after the failure"
    );

    const updated = await DigestManager.getDigestById(failed.id);
    Assert.equal(
      updated.next_run_time,
      DigestManager.computeNextRunTime(DAILY_SCHEDULE, now),
      "The failed digest moves to its next scheduled run"
    );
    Assert.equal(
      updated.last_run_time,
      failed.last_run_time,
      "The failed digest keeps its last_run_time"
    );
  });
});

/**
 * Runs a task with a new scheduler driving the real
 * DigestManager.generateDigestReport, so edits, disables and deletes cancel its
 * runs as they do in the browser. The report itself, DigestManager's
 * _generateDigestReport, is stubbed: it waits until the test lets it finish or
 * its run is canceled, then schedules the digest 3 hours ahead.
 *
 * @param {Function} task - Called with the scheduler, the stub, a function
 *   that lets a waiting report finish, and the time the stubbed report
 *   schedules a digest at.
 */
async function withCancelableRuns(task) {
  const scheduler = new DigestSchedulerImpl({
    startupDelayMs: 0,
    runSpacingMs: 0,
  });
  const nextRunTime = Date.now() + 3 * HOUR_MS;
  const finish = Promise.withResolvers();
  const generateReport = sinon
    .stub(DigestManager, "_generateDigestReport")
    .callsFake(async (id, signal) => {
      const canceled = new Promise(resolve =>
        signal.addEventListener("abort", resolve, { once: true })
      );
      await Promise.race([finish.promise, canceled]);
      if (signal.aborted) {
        return null;
      }
      await DigestStore.updateDigest(id, {
        last_run_time: Date.now(),
        next_run_time: nextRunTime,
      });
      return { slug: "report" };
    });
  try {
    await task(scheduler, generateReport, finish.resolve, nextRunTime);
  } finally {
    scheduler.uninit();
    finish.resolve();
    generateReport.restore();
    await resetStore();
  }
}

/**
 * Tests that a scheduled run canceled by an edit counts as the digest's run
 * when the restarted run finishes, and the digest is not skipped
 */
add_task(async function test_run_canceled_by_edit_restarts() {
  await withCancelableRuns(
    async (scheduler, generateReport, finish, nextRunTime) => {
      const digest = await addDigest({ next_run_time: Date.now() - HOUR_MS });
      await scheduler.init();
      await TestUtils.waitForCondition(
        () => generateReport.calledOnce,
        "The scheduled run starts"
      );

      await DigestManager.editDigest(digest.id, { title: "An edited title" });
      await TestUtils.waitForCondition(
        () => generateReport.calledTwice,
        "The edit restarts the report"
      );
      finish();

      await TestUtils.waitForCondition(
        () => scheduler.scheduledTime !== null,
        "The timer is armed after the restarted run"
      );
      const updated = await DigestManager.getDigestById(digest.id);
      Assert.equal(updated.title, "An edited title", "The edit is kept");
      Assert.equal(
        updated.next_run_time,
        nextRunTime,
        "The restarted run scheduled the digest, rather than the scheduler skipping it"
      );
      Assert.equal(
        scheduler.scheduledTime,
        updated.next_run_time,
        "The timer is armed for the digest's new next run"
      );
      Assert.equal(
        generateReport.callCount,
        2,
        "The digest ran twice, once canceled"
      );
    }
  );
});

/**
 * Tests that blocking Smart Window cancels the scheduled run in progress, and
 * that the digest, left due, runs again once the block is lifted
 */
add_task(async function test_blocked_cancels_run() {
  await withCancelableRuns(
    async (scheduler, generateReport, finish, nextRunTime) => {
      const digest = await addDigest({ next_run_time: Date.now() - HOUR_MS });
      const dueTime = digest.next_run_time;
      const isBlocked = sinon.stub(AIWindow, "isBlocked").get(() => false);
      try {
        await scheduler.init();
        await TestUtils.waitForCondition(
          () => generateReport.calledOnce,
          "The scheduled run starts"
        );
        const signal = generateReport.firstCall.args[1];

        isBlocked.get(() => true);
        await scheduler.onBlockedStateChanged();
        Assert.ok(signal.aborted, "Blocking cancels the run in progress");
        Assert.ok(
          !DigestManager._reportRuns.has(digest.id),
          "The canceled run is no longer tracked"
        );
        await TestUtils.waitForCondition(
          () => !scheduler.scheduledTime,
          "Nothing is scheduled while blocked"
        );
        Assert.equal(
          (await DigestManager.getDigestById(digest.id)).next_run_time,
          dueTime,
          "The canceled digest is left due, not skipped"
        );
        Assert.ok(generateReport.calledOnce, "It does not rerun while blocked");

        isBlocked.get(() => false);
        await scheduler.onBlockedStateChanged();
        await TestUtils.waitForCondition(
          () => generateReport.calledTwice,
          "The digest runs again once unblocked"
        );
        finish();
        await TestUtils.waitForCondition(
          async () =>
            (await DigestManager.getDigestById(digest.id)).next_run_time ===
            nextRunTime,
          "The rerun completes"
        );
      } finally {
        isBlocked.restore();
      }
    }
  );
});

/**
 * Tests that a scheduled run canceled by disabling or deleting the digest
 * leaves the digest as that change left it, and the scheduler moves on
 */
add_task(async function test_run_canceled_by_disable_or_delete() {
  await withCancelableRuns(async (scheduler, generateReport, finish) => {
    const other = await addDigest({ next_run_time: Date.now() + 2 * HOUR_MS });
    for (const [description, cancel, check] of [
      [
        "disabled",
        id => DigestManager.disableDigest(id),
        async id => {
          const digest = await DigestManager.getDigestById(id);
          Assert.equal(
            digest.status,
            DIGEST_STATUS.DISABLED,
            "The digest stays disabled"
          );
          Assert.strictEqual(
            digest.next_run_time,
            null,
            "The digest is not scheduled"
          );
        },
      ],
      [
        "deleted",
        id => DigestManager.deleteDigest(id),
        async id =>
          Assert.strictEqual(
            await DigestManager.getDigestById(id),
            null,
            "The digest stays deleted"
          ),
      ],
    ]) {
      generateReport.resetHistory();
      const digest = await addDigest({ next_run_time: Date.now() - HOUR_MS });
      await scheduler.init();
      await TestUtils.waitForCondition(
        () => generateReport.calledOnce,
        `The run starts for the ${description} digest`
      );

      await cancel(digest.id);
      await TestUtils.waitForCondition(
        () => scheduler.scheduledTime === other.next_run_time,
        `The timer moves on to the next digest after the ${description} one`
      );
      await check(digest.id);
      Assert.ok(
        generateReport.calledOnce,
        `A ${description} digest is not rerun`
      );
      scheduler.uninit();
      scheduler.resetForTesting();
    }
    finish();
  });
});

/**
 * Tests that the scheduler starts at idle startup and stops at shutdown
 */
add_task(function test_registered_for_startup_and_shutdown() {
  const module =
    "moz-src:///browser/components/aiwindow/models/memories/digests/DigestScheduler.sys.mjs";
  Assert.equal(
    Services.catMan.getCategoryEntry("browser-idle-startup", module),
    "DigestScheduler.init",
    "init runs at idle startup"
  );
  Assert.equal(
    Services.catMan.getCategoryEntry(
      "browser-quit-application-granted",
      module
    ),
    "DigestScheduler.uninit",
    "uninit runs when quitting"
  );
});

/**
 * Tests that blocking and unblocking Smart Window in AI Controls notifies the
 * scheduler
 */
add_task(async function test_ai_controls_notify_scheduler() {
  const onBlockedStateChanged = sinon
    .stub(DigestScheduler, "onBlockedStateChanged")
    .resolves();
  try {
    // Make sure AIWindow is observing the pref before it changes
    Assert.ok(!AIWindow.isBlocked, "Smart Window starts unblocked");

    await SpecialPowers.pushPrefEnv({
      set: [["browser.ai.control.smartWindow", "blocked"]],
    });
    Assert.ok(AIWindow.isBlocked, "Smart Window is blocked");
    Assert.ok(
      onBlockedStateChanged.called,
      "Blocking Smart Window notifies the scheduler"
    );

    onBlockedStateChanged.resetHistory();
    await SpecialPowers.popPrefEnv();
    Assert.ok(!AIWindow.isBlocked, "Smart Window is unblocked");
    Assert.ok(
      onBlockedStateChanged.called,
      "Unblocking Smart Window notifies the scheduler"
    );
  } finally {
    onBlockedStateChanged.restore();
  }
});

/**
 * Tests that changing digests through DigestManager re-arms the scheduler
 * started at idle startup
 */
add_task(async function test_digest_changes_rearm_scheduler() {
  await withScheduler({}, async (_scheduler, generateDigestReport) => {
    try {
      await DigestScheduler.init();
      Assert.strictEqual(
        DigestScheduler.scheduledTime,
        null,
        "Nothing is armed without a scheduled digest"
      );

      let digest = await DigestManager.createDigest(
        {
          memory_id: "mem.0000abcd",
          title: "Tourist news in Lisbon",
          description: "New openings and events for visitors to Lisbon.",
          schedule: DAILY_SCHEDULE,
        },
        { enableNow: true }
      );
      Assert.equal(
        DigestScheduler.scheduledTime,
        digest.next_run_time,
        "Armed for a digest created enabled"
      );

      digest = await DigestManager.editDigest(digest.id, {
        schedule: { ...DAILY_SCHEDULE, hour: 18 },
      });
      Assert.equal(
        DigestScheduler.scheduledTime,
        digest.next_run_time,
        "Re-armed for the edited schedule"
      );

      await DigestManager.disableDigest(digest.id);
      Assert.strictEqual(
        DigestScheduler.scheduledTime,
        null,
        "Disarmed when the digest is disabled"
      );

      digest = await DigestManager.enableDigest(digest.id);
      Assert.equal(
        DigestScheduler.scheduledTime,
        digest.next_run_time,
        "Armed when the digest is enabled again"
      );

      await DigestManager.deleteDigest(digest.id);
      Assert.strictEqual(
        DigestScheduler.scheduledTime,
        null,
        "Disarmed when the digest is deleted"
      );
      Assert.ok(generateDigestReport.notCalled, "No digest ran");
    } finally {
      DigestScheduler.resetForTesting();
    }
  });
});

/**
 * Tests that uninit disarms the timer and nothing runs afterwards
 */
add_task(async function test_uninit() {
  await withScheduler({}, async (scheduler, generateDigestReport) => {
    const digest = await addDigest();
    await scheduler.init();
    Assert.equal(scheduler.scheduledTime, digest.next_run_time, "Armed");

    scheduler.uninit();
    Assert.strictEqual(scheduler.scheduledTime, null, "Disarmed by uninit");

    await DigestStore.updateDigest(digest.id, {
      next_run_time: Date.now() - HOUR_MS,
    });
    await scheduler.reschedule();
    await scheduler.init();
    Assert.strictEqual(
      scheduler.scheduledTime,
      null,
      "Nothing is scheduled after uninit"
    );
    Assert.ok(generateDigestReport.notCalled, "No digest ran");
  });
});

/**
 * Builds an error like the ones ExaSearchProvider.search throws.
 *
 * @param {string} category - searchErrorCategory
 * @param {number} httpStatus
 * @param {string} [message]
 * @returns {Error}
 */
function makeSearchError(category, httpStatus, message = "Search failed") {
  return Object.assign(new Error(message), {
    searchErrorCategory: category,
    httpStatus,
  });
}

/**
 * Builds an error with an HTTP status, like the ones LLM calls throw.
 *
 * @param {number} status
 * @returns {Error}
 */
function makeStatusError(status) {
  return Object.assign(new Error(`${status} status code`), { status });
}

/**
 * Tests how failed digest runs are classified
 */
add_task(function test_classify_run_error() {
  const { THROTTLE, TRANSIENT, PERMANENT } = DIGEST_RUN_ERROR_CLASS;
  for (const [error, expected, description] of [
    // Search errors
    [makeSearchError("http_error", 429), THROTTLE, "A rate limited search"],
    [makeSearchError("http_error", 503), TRANSIENT, "A search server error"],
    [makeSearchError("http_error", 408), TRANSIENT, "A search request timeout"],
    [makeSearchError("timeout", 0), TRANSIENT, "A timed out search"],
    [makeSearchError("network_error", 0), TRANSIENT, "A search network error"],
    [makeSearchError("http_error", 401), PERMANENT, "An unauthorized search"],
    [makeSearchError("config_error", 0), PERMANENT, "A search config error"],
    [
      makeSearchError("http_error", 400, "400 Bad Request — 429 status code"),
      PERMANENT,
      "A search error whose response body mentions a rate limit",
    ],

    // Report generation errors
    [
      new DigestReportError(
        "page generation failed: 429 status code (no body)",
        "generation_failed"
      ),
      THROTTLE,
      "A rate limited model call",
    ],
    [
      new DigestReportError(
        "page generation failed: 503 status code (no body)",
        "generation_failed"
      ),
      TRANSIENT,
      "A model server error",
    ],
    [
      new DigestReportError(
        "page generation failed: 401 status code (no body)",
        "generation_failed"
      ),
      PERMANENT,
      "An unauthorized model call",
    ],
    [
      new DigestReportError("the request timed out", "content_related"),
      PERMANENT,
      "A model output error, even one that mentions a timeout",
    ],
    [
      new DigestReportError("did not match the format", "invalid_format"),
      PERMANENT,
      "An invalid generated page",
    ],

    // Other errors
    [makeStatusError(429), THROTTLE, "Another rate limited error"],
    [makeStatusError(500), TRANSIENT, "Another server error"],
    [new TypeError("Invalid digest field"), PERMANENT, "A programming error"],
    [undefined, PERMANENT, "A rejection with undefined"],
    [null, PERMANENT, "A rejection with null"],
  ]) {
    Assert.equal(
      classifyRunError(error),
      expected,
      `${description} is ${expected}`
    );
  }
});
