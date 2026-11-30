/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { DigestManager } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/digests/DigestManager.sys.mjs"
);
const { DigestStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/digests/DigestStore.sys.mjs"
);
const { DIGEST_STATUS, DIGEST_SCHEDULE_TYPE } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/digests/DigestConstants.sys.mjs"
);
const { MEMORY_FILTER_COMPARATOR } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/services/MemoryStoreConstants.sys.mjs"
);
const { MemoryStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/services/MemoryStore.sys.mjs"
);
const { PlacesTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/PlacesTestUtils.sys.mjs"
);
const { ChatStore, ChatConversation, ChatMessage, MESSAGE_ROLE } =
  ChromeUtils.importESModule(
    "moz-src:///browser/components/aiwindow/ui/modules/ChatStore.sys.mjs"
  );
const {
  MODEL_FEATURES,
  PURPOSES,
  _setRemoteClientForTesting,
  _clearRemoteClientForTesting,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs"
);
const { MockEngineManager } = ChromeUtils.importESModule(
  "resource://testing-common/AIWindowTestUtils.sys.mjs"
);

const path = PathUtils.join(
  PathUtils.profileDir,
  "memories",
  "digests.json.lz4"
);

let gMockEngineManager;

const WEEKLY_SCHEDULE = {
  type: DIGEST_SCHEDULE_TYPE.WEEKLY,
  weekday: 3,
  hour: 7,
  minute: 15,
};

/**
 * Builds the fields required to create a digest, with optional overrides.
 *
 * @param {object} overrides - Optional digest attribute overrides
 * @returns {object}
 */
function makeDigestPartial(overrides = {}) {
  return {
    memory_id: "mem.0000abcd",
    title: "Tourist news in Lisbon",
    description: "Give me general tourism news from Lisbon.",
    schedule: { type: DIGEST_SCHEDULE_TYPE.DAILY, hour: 9, minute: 30 },
    ...overrides,
  };
}

/**
 * Resets the DigestStore and deletes the DigestStore file
 */
async function resetStore() {
  await DigestStore.testOnlyFlushAndResetCache();
  await IOUtils.remove(path, { ignoreAbsent: true });
}

/**
 * Builds Remote Settings records for the digest suggestion feature.
 *
 * @returns {object[]}
 */
function makeDigestPromptRecords() {
  const feature = MODEL_FEATURES.DIGEST_SUGGESTION_GENERATION;
  const model = "test-digest-model";
  const modules = ["system-instructions", "user-data"];
  return [
    {
      id: `${feature}--params--${model}`,
      kind: "params",
      feature,
      model,
      version: "1.0",
      is_default: true,
      service_type: "memories",
      parameters: {},
      modules: modules.map(name => ({ name, version: "1.0" })),
    },
    ...modules.map(module => ({
      id: `${feature}--${module}--${model}`,
      kind: "module",
      feature,
      module,
      model,
      version: "1.0",
      prompts:
        module === "user-data"
          ? "Memories:\n{memoryInput}"
          : "Digest system prompt",
    })),
  ];
}

/**
 * Adds memories that rank above any other test's as digest candidates.
 *
 * @param {Array<object>} partials - Memory fields, strongest first.
 * @returns {Promise<Array<object>>} The stored memories.
 */
async function addCandidateMemories(partials) {
  const memories = [];
  for (const [index, partial] of partials.entries()) {
    memories.push(
      await MemoryStore.addMemory({
        tags: ["intent:Monitor / Track"],
        strength: 2000 - index,
        ...partial,
      })
    );
  }
  return memories;
}

/**
 * Wait for the next digest suggestion request to the model.
 *
 * @returns {Promise<object>} The captured request, with respond and reject.
 */
function nextDigestSuggestionRequest() {
  return gMockEngineManager.captureRequest({
    purpose: PURPOSES.MEMORY_GENERATION,
  });
}

/**
 * Answer the next digest suggestion request.
 *
 * @param {*} results - Model output, serialized as JSON.
 */
async function answerDigestSuggestions(results) {
  (await nextDigestSuggestionRequest()).respond(JSON.stringify(results));
}

/**
 * Run digest suggestion generation while answering its model requests.
 *
 * @param {Function} answerRequests - Answers every request the run sends.
 * @returns {Promise<Array<object>>} The saved digests.
 */
async function runDigestGeneration(answerRequests) {
  const run = DigestManager.generateAndPersistDigestSuggestions({
    retryDelayMs: 0,
  });
  await answerRequests();
  return run;
}

/**
 * Run a task with history enabled and the digest suggestion records served
 * from Remote Settings, then check every model request was answered and
 * reset memories, history, and digests.
 *
 * @param {object} options
 * @param {object[]} [options.records] - Remote Settings records to serve.
 * @param {Function} task
 */
async function withDigestGeneration(
  { records = makeDigestPromptRecords() },
  task
) {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["places.history.enabled", true],
      ["browser.privatebrowsing.autostart", false],
    ],
  });
  _setRemoteClientForTesting({ get: async () => records });
  try {
    await task();
    gMockEngineManager.assertAllRequestsHandled();
  } finally {
    await gMockEngineManager.rejectAllRequests();
    _clearRemoteClientForTesting();
    const memories = await MemoryStore.getMemories({
      includeSoftDeleted: true,
    });
    for (const { id } of memories) {
      await MemoryStore.hardDeleteMemory(id);
    }
    await PlacesUtils.history.clear();
    await SpecialPowers.popPrefEnv();
    await resetStore();
  }
}

add_setup(async function setup() {
  gMockEngineManager = new MockEngineManager();
  registerCleanupFunction(() => gMockEngineManager.cleanupMocks());
  registerCleanupFunction(resetStore);
  await resetStore();
});

/**
 * Tests getDigests passes digest IDs and attribute filters to the store
 */
add_task(async function test_get_digests_passes_options_through() {
  const first = await DigestManager.createDigest(makeDigestPartial());
  const second = await DigestManager.createDigest(makeDigestPartial(), {
    enableNow: true,
  });
  const third = await DigestManager.createDigest(makeDigestPartial(), {
    enableNow: true,
  });

  Assert.equal(
    (await DigestManager.getDigests()).length,
    3,
    "No options returns every digest"
  );
  Assert.deepEqual(
    await DigestManager.getDigests({ digestIds: new Set([first.id]) }),
    [first],
    "getDigests passes digest IDs through to the store for filtering"
  );
  Assert.deepEqual(
    await DigestManager.getDigests({
      attributeFilters: [
        {
          field: "status",
          comparator: MEMORY_FILTER_COMPARATOR.EQUAL_TO,
          value: DIGEST_STATUS.ENABLED,
        },
      ],
    }),
    [second, third],
    "getDigests passes attribute filters through to the store for filtering"
  );
  Assert.deepEqual(
    await DigestManager.getDigests({
      digestIds: new Set([first.id, second.id]),
      attributeFilters: [
        {
          field: "status",
          comparator: MEMORY_FILTER_COMPARATOR.EQUAL_TO,
          value: DIGEST_STATUS.ENABLED,
        },
      ],
    }),
    [second],
    "getDigests passes digest IDs and attribute filters through to the store for filtering"
  );

  await resetStore();
});

/**
 * Tests getDigestById returns the matching digest or null
 */
add_task(async function test_get_digest_by_id() {
  const created = await DigestManager.createDigest(makeDigestPartial());
  await DigestManager.createDigest(makeDigestPartial());

  Assert.deepEqual(
    await DigestManager.getDigestById(created.id),
    created,
    "Returns the digest with that id"
  );
  Assert.strictEqual(
    await DigestManager.getDigestById("unknown"),
    null,
    "Returns null for an unknown id"
  );

  await resetStore();
});

/**
 * Tests getSuggestedDigests returns only suggested digests
 */
add_task(async function test_get_suggested_digests() {
  const firstSuggested = await DigestManager.createDigest(makeDigestPartial());
  await DigestManager.createDigest(makeDigestPartial(), { enableNow: true });
  const disabled = await DigestManager.createDigest(makeDigestPartial());
  await DigestManager.disableDigest(disabled.id);
  const secondSuggested = await DigestManager.createDigest(makeDigestPartial());

  Assert.deepEqual(
    await DigestManager.getSuggestedDigests(),
    [firstSuggested, secondSuggested],
    "Returns only suggested digests in stored order"
  );

  await resetStore();
  Assert.deepEqual(
    await DigestManager.getSuggestedDigests(),
    [],
    "No suggested digests in an empty store"
  );
});

/**
 * Tests getEnabledDigests returns only enabled digests
 */
add_task(async function test_get_enabled_digests() {
  const firstEnabled = await DigestManager.createDigest(makeDigestPartial(), {
    enableNow: true,
  });
  await DigestManager.createDigest(makeDigestPartial());
  const disabled = await DigestManager.createDigest(makeDigestPartial());
  await DigestManager.disableDigest(disabled.id);
  const secondEnabled = await DigestManager.createDigest(makeDigestPartial(), {
    enableNow: true,
  });

  Assert.deepEqual(
    await DigestManager.getEnabledDigests(),
    [firstEnabled, secondEnabled],
    "Returns only enabled digests in stored order"
  );

  await resetStore();
  Assert.deepEqual(
    await DigestManager.getEnabledDigests(),
    [],
    "No enabled digests in an empty store"
  );
});

/**
 * Tests getUnreadDigests returns only unread enabled digests
 */
add_task(async function test_get_unread_digests() {
  await DigestManager.createDigest(makeDigestPartial());
  const firstUnread = await DigestStore.addDigest(
    makeDigestPartial({
      status: DIGEST_STATUS.ENABLED,
      unread: true,
      last_run_time: 1000,
    })
  );
  await DigestStore.addDigest(
    makeDigestPartial({
      status: DIGEST_STATUS.DISABLED,
      unread: true,
      last_run_time: 1000,
    })
  );
  await DigestStore.addDigest(
    makeDigestPartial({
      status: DIGEST_STATUS.ENABLED,
      unread: false,
      last_run_time: 1000,
    })
  );
  const secondUnread = await DigestStore.addDigest(
    makeDigestPartial({
      status: DIGEST_STATUS.ENABLED,
      unread: true,
      last_run_time: 1000,
    })
  );

  Assert.deepEqual(
    (await DigestManager.getUnreadDigests()).map(d => d.id),
    [firstUnread.id, secondUnread.id],
    "Returns only unread enabled digests, in stored order"
  );

  await resetStore();
  Assert.deepEqual(
    await DigestManager.getUnreadDigests(),
    [],
    "No unread digests in an empty store"
  );
});

/**
 * Tests getDigestsByMemoryId returns that memory's digests of any status
 */
add_task(async function test_get_digests_by_memory_id() {
  const suggested = await DigestManager.createDigest(
    makeDigestPartial({ memory_id: "mem.first" })
  );
  await DigestManager.createDigest(
    makeDigestPartial({ memory_id: "mem.second" })
  );
  const enabled = await DigestManager.createDigest(
    makeDigestPartial({ memory_id: "mem.first" }),
    { enableNow: true }
  );
  const disabled = await DigestManager.createDigest(
    makeDigestPartial({ memory_id: "mem.first" })
  );
  await DigestManager.disableDigest(disabled.id);

  Assert.deepEqual(
    (await DigestManager.getDigestsByMemoryId("mem.first")).map(d => d.id),
    [suggested.id, enabled.id, disabled.id],
    "Returns every digest for that memory, in stored order"
  );
  Assert.deepEqual(
    await DigestManager.getDigestsByMemoryId("mem.unknown"),
    [],
    "Returns no digests for a memory without any"
  );
  await Assert.rejects(
    DigestManager.getDigestsByMemoryId(undefined),
    /TypeError/,
    "Rejects a missing memory ID"
  );

  await resetStore();
});

/**
 * Tests createDigest stores a suggested digest with defaults
 */
add_task(async function test_create_digest() {
  const partial = makeDigestPartial({ domains: ["timeout.com"] });
  const created = await DigestManager.createDigest(partial);

  Assert.ok(
    created.id,
    "createDigest's call through to the store generates an id"
  );
  Assert.equal(
    created.status,
    DIGEST_STATUS.SUGGESTED,
    "Defaults to suggested"
  );
  Assert.strictEqual(
    created.next_run_time,
    null,
    "New suggested digest is not scheduled"
  );
  for (const [field, value] of Object.entries(partial)) {
    Assert.deepEqual(created[field], value, `Stores ${field}`);
  }
  Assert.deepEqual(
    await DigestManager.getDigests(),
    [created],
    "The digest is stored"
  );

  await DigestStore.testOnlyFlushAndResetCache();
  Assert.deepEqual(
    await DigestManager.getDigests(),
    [created],
    "The digest persists after reloading from the file"
  );

  await resetStore();
});

/**
 * Tests createDigest with enableNow stores an enabled, scheduled digest rather than a suggested one
 */
add_task(async function test_create_digest_enable_now() {
  const before = Date.now();
  const created = await DigestManager.createDigest(makeDigestPartial(), {
    enableNow: true,
  });

  Assert.equal(created.status, DIGEST_STATUS.ENABLED, "Status is enabled");
  Assert.greater(created.next_run_time, before, "Next run is after now");
  Assert.deepEqual(
    await DigestManager.getDigests(),
    [created],
    "Only the enabled digest is stored"
  );

  const onDemand = await DigestManager.createDigest(
    makeDigestPartial({ schedule: { type: DIGEST_SCHEDULE_TYPE.ON_DEMAND } }),
    { enableNow: true }
  );
  Assert.equal(
    onDemand.status,
    DIGEST_STATUS.ENABLED,
    "On-demand status is enabled"
  );
  Assert.strictEqual(
    onDemand.next_run_time,
    null,
    "On-demand is not scheduled"
  );

  Assert.deepEqual(
    await DigestManager.getDigests(),
    [created, onDemand],
    "Both the enabled digests are stored"
  );

  await DigestStore.testOnlyFlushAndResetCache();
  Assert.deepEqual(
    await DigestManager.getDigests(),
    [created, onDemand],
    "Both digests persist after reloading from the file"
  );

  await resetStore();
});

/**
 * Tests createDigest rejects fields that cannot be set on creation
 */
add_task(async function test_create_digest_rejects_other_fields() {
  const invalidCreationFields = {
    id: "3b241101-e2bb-4255-8caf-4136c566a962",
    status: DIGEST_STATUS.ENABLED,
    unread: true,
    ai_tab_slug: "lisbon-news",
    last_run_time: 1000,
    last_read_time: 1000,
    next_run_time: 2000,
    created_at: 500,
    updated_at: 500,
    unknown_field: true,
    "": true,
  };
  for (const [field, value] of Object.entries(invalidCreationFields)) {
    await Assert.rejects(
      DigestManager.createDigest(makeDigestPartial({ [field]: value })),
      /TypeError/,
      `createDigest rejects ${field}`
    );
  }
  const withoutMemoryId = makeDigestPartial();
  delete withoutMemoryId.memory_id;
  await Assert.rejects(
    DigestManager.createDigest(withoutMemoryId),
    /TypeError: A digest requires a memory_id/,
    "createDigest rejects a missing memory_id"
  );
  Assert.deepEqual(
    await DigestManager.getDigests(),
    [],
    "Rejected creations store nothing"
  );
});

/**
 * Tests editDigest changes and stores content fields
 */
add_task(async function test_edit_digest_content() {
  const created = await DigestManager.createDigest(makeDigestPartial());

  const edits = {
    title: "Food news in Lisbon",
    description: "Give me restaurant news from Lisbon.",
    domains: ["timeout.com"],
  };
  const edited = await DigestManager.editDigest(created.id, edits);
  for (const [field, value] of Object.entries(edits)) {
    Assert.deepEqual(edited[field], value, `Edits ${field}`);
    Assert.notDeepEqual(
      edited[field],
      created[field],
      `${field} differs from the original created digest`
    );
  }
  Assert.equal(
    created.id,
    edited.id,
    "Created and edited digest copies reference the same ID"
  );
  Assert.deepEqual(
    await DigestManager.getDigestById(created.id),
    edited,
    "The edited version is stored"
  );

  await resetStore();
});

/**
 * Tests editDigest rejects fields that cannot be user-edited
 */
add_task(async function test_edit_digest_rejects_other_fields() {
  const created = await DigestManager.createDigest(makeDigestPartial());

  const invalidEditFields = {
    id: "3b241101-e2bb-4255-8caf-4136c566a962",
    memory_id: "mem.other",
    status: DIGEST_STATUS.ENABLED,
    unread: true,
    ai_tab_slug: "lisbon-news",
    last_run_time: 1000,
    last_read_time: 1000,
    next_run_time: 2000,
    created_at: 500,
    updated_at: 500,
    unknown_field: true,
    "": true,
  };
  for (const [field, value] of Object.entries(invalidEditFields)) {
    await Assert.rejects(
      DigestManager.editDigest(created.id, { [field]: value }),
      /TypeError/,
      `editDigest rejects ${field}`
    );
  }
  Assert.deepEqual(
    await DigestManager.getDigestById(created.id),
    created,
    "Rejected edits change nothing"
  );

  await resetStore();
});

/**
 * Tests editDigest rejects invalid values for editable fields
 */
add_task(async function test_edit_digest_rejects_invalid_values() {
  const created = await DigestManager.createDigest(makeDigestPartial());

  const invalidEditValues = [
    { title: "" },
    { description: "  " },
    { domains: "timeout.com" },
    { domains: [""] },
  ];
  for (const edits of invalidEditValues) {
    await Assert.rejects(
      DigestManager.editDigest(created.id, edits),
      /TypeError/,
      `editDigest rejects ${JSON.stringify(edits)}`
    );
  }
  Assert.deepEqual(
    await DigestManager.getDigestById(created.id),
    created,
    "Rejected edits change nothing"
  );

  await resetStore();
});

/**
 * Tests editDigest returns null for an unknown id
 */
add_task(async function test_edit_digest_unknown_id() {
  const digests = [
    await DigestManager.createDigest(makeDigestPartial()),
    await DigestManager.createDigest(makeDigestPartial(), { enableNow: true }),
  ];

  Assert.strictEqual(
    await DigestManager.editDigest("unknown", { title: "Unknown" }),
    null,
    "Returns null for an unknown id"
  );
  Assert.deepEqual(
    await DigestManager.getDigests(),
    digests,
    "Existing digests are unchanged"
  );

  await resetStore();
});

/**
 * Tests editDigest replaces the schedule of a digest of any status, and
 * schedules a next run only for an enabled digest on a daily or weekly
 * schedule
 */
add_task(async function test_edit_digest_schedule_by_status() {
  const suggested = await DigestManager.createDigest(makeDigestPartial());
  const disabled = await DigestManager.createDigest(makeDigestPartial(), {
    enableNow: true,
  });
  await DigestManager.disableDigest(disabled.id);
  const enabled = await DigestManager.createDigest(makeDigestPartial(), {
    enableNow: true,
  });

  for (const [status, digest] of [
    ["suggested", suggested],
    ["disabled", disabled],
  ]) {
    const updated = await DigestManager.editDigest(digest.id, {
      schedule: WEEKLY_SCHEDULE,
    });
    Assert.deepEqual(
      updated.schedule,
      WEEKLY_SCHEDULE,
      `editDigest replaces a ${status} digest's schedule`
    );
    Assert.notDeepEqual(
      updated.schedule,
      digest.schedule,
      `A ${status} digest's schedule differs from the original`
    );
    Assert.strictEqual(
      updated.next_run_time,
      null,
      `A ${status} digest's next_run_time stays unscheduled`
    );
  }

  const onDemandSchedule = { type: DIGEST_SCHEDULE_TYPE.ON_DEMAND };
  const onDemand = await DigestManager.editDigest(enabled.id, {
    schedule: onDemandSchedule,
  });
  Assert.deepEqual(
    onDemand.schedule,
    onDemandSchedule,
    "editDigest replaces an enabled digest's schedule with on-demand"
  );
  Assert.notDeepEqual(
    enabled.schedule,
    onDemand.schedule,
    "Original and updated schedules are different"
  );
  Assert.strictEqual(
    onDemand.next_run_time,
    null,
    "Switching an enabled digest to on-demand clears the next run"
  );

  await resetStore();
});

/**
 * Tests editDigest without a schedule keeps an enabled digest's next run
 */
add_task(async function test_edit_digest_content_keeps_next_run() {
  const enabled = await DigestManager.createDigest(makeDigestPartial(), {
    enableNow: true,
  });

  const edited = await DigestManager.editDigest(enabled.id, {
    title: "Food news in Lisbon",
  });
  Assert.strictEqual(
    edited.next_run_time,
    enabled.next_run_time,
    "An edit without a schedule keeps the next run"
  );
  Assert.deepEqual(
    edited.schedule,
    enabled.schedule,
    "An edit without a schedule keeps the schedule"
  );

  await resetStore();
});

/**
 * Tests editDigest does not recompute next_run_time when the edits include
 * a schedule update that is the same as the digest's existing schedule.
 */
add_task(async function test_edit_digest_same_schedule_keeps_next_run() {
  const enabled = await DigestStore.addDigest(
    makeDigestPartial({
      status: DIGEST_STATUS.ENABLED,
      last_run_time: 1000,
      next_run_time: 2000,
    })
  );

  // Set up an edit with the exact same schedule as the existing digest
  const edited = await DigestManager.editDigest(enabled.id, {
    title: "Food news in Lisbon",
    description: enabled.description,
    schedule: Object.fromEntries(Object.entries(enabled.schedule).reverse()),
    domains: enabled.domains,
  });
  Assert.equal(edited.title, "Food news in Lisbon", "Edits the title");
  Assert.strictEqual(
    edited.next_run_time,
    2000,
    "Resubmitting the same schedule keeps the due next run"
  );

  await resetStore();
});

/**
 * Tests editDigest reschedules an enabled digest on its new schedule
 */
add_task(async function test_edit_digest_schedule_reschedules_enabled() {
  const enabled = await DigestManager.createDigest(makeDigestPartial(), {
    enableNow: true,
  });

  const before = Date.now();
  const updated = await DigestManager.editDigest(enabled.id, {
    schedule: WEEKLY_SCHEDULE,
  });
  Assert.deepEqual(
    updated.schedule,
    WEEKLY_SCHEDULE,
    "editDigest replaces an enabled digest's schedule"
  );
  Assert.notDeepEqual(
    enabled.schedule,
    updated.schedule,
    "Original and updated schedules are different"
  );
  const nextRun = new Date(updated.next_run_time);
  Assert.greater(nextRun.getTime(), before, "Next run is after now");
  Assert.deepEqual(
    [nextRun.getDay(), nextRun.getHours(), nextRun.getMinutes()],
    [3, 7, 15],
    "Next run follows the new schedule"
  );
  Assert.deepEqual(
    await DigestManager.getDigestById(enabled.id),
    updated,
    "The new schedule is stored"
  );

  await resetStore();
});

/**
 * Tests editDigest rejects an invalid schedule without applying any of the
 * edits
 */
add_task(async function test_edit_digest_rejects_invalid_schedule() {
  const enabled = await DigestManager.createDigest(makeDigestPartial(), {
    enableNow: true,
  });

  await Assert.rejects(
    DigestManager.editDigest(enabled.id, {
      title: "Weather in Lisbon",
      schedule: { type: DIGEST_SCHEDULE_TYPE.DAILY, hour: 25, minute: 0 },
    }),
    /TypeError/,
    "Rejects an invalid schedule"
  );
  Assert.deepEqual(
    await DigestManager.getDigestById(enabled.id),
    enabled,
    "A rejected schedule changes nothing, including other edits"
  );

  await resetStore();
});

/**
 * Tests createDigest with enableNow and a schedule edit on an enabled digest
 * each write to the store once
 */
add_task(async function test_scheduling_writes_once() {
  const sandbox = sinon.createSandbox();
  const addSpy = sandbox.spy(DigestStore, "addDigest");
  const updateSpy = sandbox.spy(DigestStore, "updateDigest");

  const enabled = await DigestManager.createDigest(makeDigestPartial(), {
    enableNow: true,
  });
  Assert.equal(addSpy.callCount, 1, "createDigest adds the digest once");
  Assert.equal(
    updateSpy.callCount,
    0,
    "createDigest with enableNow does not update after adding"
  );

  await DigestManager.editDigest(enabled.id, {
    title: "Food news in Lisbon",
    schedule: WEEKLY_SCHEDULE,
  });
  Assert.equal(
    updateSpy.callCount,
    1,
    "A schedule edit on an enabled digest updates once"
  );
  Assert.ok(
    Object.hasOwn(updateSpy.firstCall.args[1], "next_run_time"),
    "The single update includes the recomputed next run because of the updated schedule"
  );

  sandbox.restore();
  await resetStore();
});

/**
 * Tests deleteDigest removes a digest once
 */
add_task(async function test_delete_digest() {
  const created = await DigestManager.createDigest(makeDigestPartial());

  Assert.ok(
    await DigestManager.deleteDigest(created.id),
    "Returns true when a digest is removed"
  );
  Assert.strictEqual(
    await DigestManager.getDigestById(created.id),
    null,
    "The digest is gone"
  );
  Assert.ok(
    !(await DigestManager.deleteDigest(created.id)),
    "Returns false when no digest has that id"
  );

  await resetStore();
});

/**
 * Tests store validation errors reach the caller unchanged
 */
add_task(async function test_invalid_input_rejects() {
  await Assert.rejects(
    DigestManager.createDigest(makeDigestPartial({ title: "" })),
    /TypeError/,
    "createDigest rejects an invalid field"
  );
  await Assert.rejects(
    DigestManager.getDigests({ digestIds: ["not-a-set"] }),
    /TypeError/,
    "getDigests rejects a malformed option"
  );
  Assert.deepEqual(
    await DigestManager.getDigests(),
    [],
    "Rejected writes store nothing"
  );
});

/**
 * Tests deleting a digest or a memory leaves the other in place
 */
add_task(async function test_memories_and_digests_are_independent() {
  const memory = await MemoryStore.addMemory({
    memory_summary: "Planning a trip to Lisbon",
  });
  // Extra cleanup function for this test, the only one in this file that touches MemoryStore
  registerCleanupFunction(() => MemoryStore.hardDeleteMemory(memory.id));

  const first = await DigestManager.createDigest(
    makeDigestPartial({ memory_id: memory.id })
  );
  await DigestManager.deleteDigest(first.id);
  Assert.equal(
    (await MemoryStore.getMemories({ memoryIds: new Set([memory.id]) })).length,
    1,
    "Deleting a digest leaves its memory"
  );

  const second = await DigestManager.createDigest(
    makeDigestPartial({ memory_id: memory.id })
  );
  await MemoryStore.hardDeleteMemory(memory.id);
  Assert.deepEqual(
    await DigestManager.getDigestById(second.id),
    second,
    "Deleting a memory leaves its digests"
  );

  await resetStore();
});

/**
 * Tests _getDigestCandidateMemories returns the strongest live memories with a
 * digest intent
 */
add_task(async function test_get_digest_candidate_memories() {
  // Strengths are far above any other test's so these memories rank first
  const partials = [
    {
      summary: "Researching home espresso machines",
      intent: "Research / Learn",
      strength: 1001,
    },
    {
      summary: "Planning a weekend in Porto",
      intent: "Plan / Organize",
      strength: 1003,
    },
    {
      summary: "Tracking Lisbon apartment prices",
      intent: "Monitor / Track",
      strength: 1002,
    },
    {
      summary: "Watching cooking shows",
      intent: "Entertain / Relax",
      strength: 1005,
    },
    { summary: "Buying a road bike", intent: "Buy / Acquire", strength: 1004 },
  ];
  const memories = [];
  for (const { summary, intent, strength } of partials) {
    memories.push(
      await MemoryStore.addMemory({
        memory_summary: summary,
        tags: ["category:Hobbies & Leisure", `intent:${intent}`],
        strength,
      })
    );
  }
  const deleted = await MemoryStore.addMemory({
    memory_summary: "Revisiting old Lisbon photos",
    tags: ["intent:Resume / Revisit"],
    strength: 1006,
  });
  await MemoryStore.softDeleteMemory(deleted.id);
  const sensitive = await MemoryStore.addMemory({
    memory_summary: "Researching treatment options for a diagnosis",
    tags: ["intent:Research / Learn"],
    sensitivity_category: "sensitive",
    strength: 1007,
  });
  const cleanup = async () => {
    for (const { id } of [...memories, deleted, sensitive]) {
      await MemoryStore.hardDeleteMemory(id);
    }
  };
  registerCleanupFunction(cleanup);

  const [research, plan, monitor] = memories;
  Assert.deepEqual(
    (await DigestManager._getDigestCandidateMemories()).map(({ id }) => id),
    [plan.id, monitor.id, research.id],
    "Returns 3 memories with digest intents by default, strongest first"
  );
  Assert.deepEqual(
    (await DigestManager._getDigestCandidateMemories({ limit: 2 })).map(
      ({ id }) => id
    ),
    [plan.id, monitor.id],
    "Returns at most the requested number of memories"
  );

  await DigestManager.createDigest(makeDigestPartial({ memory_id: plan.id }));
  Assert.deepEqual(
    (await DigestManager._getDigestCandidateMemories()).map(({ id }) => id),
    [plan.id, monitor.id, research.id],
    "A memory backing a suggested digest is kept"
  );

  await DigestManager.createDigest(makeDigestPartial({ memory_id: plan.id }), {
    enableNow: true,
  });
  Assert.deepEqual(
    (await DigestManager._getDigestCandidateMemories({ limit: 2 })).map(
      ({ id }) => id
    ),
    [monitor.id, research.id],
    "A memory backing an enabled digest is excluded before the limit applies"
  );

  await DigestStore.addDigest(
    makeDigestPartial({
      memory_id: monitor.id,
      status: DIGEST_STATUS.DISABLED,
    })
  );
  Assert.deepEqual(
    (await DigestManager._getDigestCandidateMemories()).map(({ id }) => id),
    [research.id],
    "A memory backing a disabled digest is excluded"
  );

  await cleanup();
  await resetStore();
});

/**
 * Tests _attachPagesToMemories keeps each memory's most recent pages and
 * _buildMemoryInputBlock lists their titles
 */
add_task(async function test_attach_pages_to_memories() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["places.history.enabled", true],
      ["browser.privatebrowsing.autostart", false],
    ],
  });
  registerCleanupFunction(() => PlacesUtils.history.clear());

  // Page 11 is the most recent visit
  const now = Date.now();
  const pages = Array.from({ length: 12 }, (_, i) => ({
    url: `https://example.com/page-${i}`,
    title: `Page ${i}`,
    visitDate: new Date(now - (12 - i) * 60_000),
  }));
  await PlacesTestUtils.addVisits(pages);

  const withPages = {
    memory_summary: "Planning a weekend in Porto",
    reasoning: "Visited Porto travel pages.",
    source_ids: {
      history_source_ids: [
        ...pages.map(({ url }) => PlacesUtils.history.hashURL(url)),
        PlacesUtils.history.hashURL("https://example.com/never-visited"),
      ],
    },
  };
  const withoutPages = {
    memory_summary: "Tracking Lisbon apartment prices",
    reasoning: "Asked about rents in Lisbon.",
    source_ids: { history_source_ids: [] },
  };

  const entries = await DigestManager._attachPagesToMemories([
    withPages,
    withoutPages,
  ]);
  Assert.deepEqual(
    entries.map(({ memory }) => memory),
    [withPages, withoutPages],
    "Memories keep their order"
  );
  Assert.deepEqual(
    entries[0].pages.map(({ title }) => title),
    [11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map(i => `Page ${i}`),
    "Keeps the 10 most recent visited pages, newest first"
  );
  Assert.deepEqual(entries[1].pages, [], "No history sources gives no pages");

  const block = DigestManager._buildMemoryInputBlock(entries[0], 0);
  Assert.ok(block.includes("\nWeb Pages:\n"), "The block lists pages");
  Assert.ok(block.includes("Page 11"), "The block includes page titles");
  Assert.ok(!block.includes('Page 1"'), "The block omits older pages");
  Assert.ok(!block.includes("https://"), "The block omits URLs");
  Assert.ok(
    block.includes("\nDomains:\n  - example.com"),
    "The block lists domains"
  );
  Assert.ok(
    !DigestManager._buildMemoryInputBlock(entries[1], 1).includes("Web Pages:"),
    "A memory without pages has no pages section"
  );

  await PlacesUtils.history.clear();
  await SpecialPowers.popPrefEnv();
});

/**
 * Tests _attachPagesToMemories collects candidate domains from all of a
 * memory's pages
 */
add_task(async function test_attach_domains_to_memories() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["places.history.enabled", true],
      ["browser.privatebrowsing.autostart", false],
    ],
  });
  registerCleanupFunction(() => PlacesUtils.history.clear());

  // news22.example.org is the most recent visit; excluded and duplicate
  // domains are visited more recently than any kept domain
  const now = Date.now();
  const pages = [
    ...Array.from({ length: 23 }, (_, i) => ({
      url: `https://news${i}.example.org/story`,
      title: `Story ${i}`,
      visitDate: new Date(now - (30 - i) * 60_000),
    })),
    {
      url: "https://www.news22.example.org/other",
      title: "Other story",
      visitDate: new Date(now - 5 * 60_000),
    },
    {
      url: "https://www.google.com/search?q=porto",
      title: "porto - Google Search",
      visitDate: new Date(now - 4 * 60_000),
    },
    {
      url: "https://accounts.google.com/signin",
      title: "Sign in",
      visitDate: new Date(now - 3 * 60_000),
    },
  ];
  await PlacesTestUtils.addVisits(pages);

  const [{ domains }] = await DigestManager._attachPagesToMemories([
    {
      memory_summary: "Following Porto news",
      source_ids: {
        history_source_ids: pages.map(({ url }) =>
          PlacesUtils.history.hashURL(url)
        ),
      },
    },
  ]);
  Assert.deepEqual(
    domains,
    Array.from({ length: 20 }, (_, i) => `news${22 - i}.example.org`),
    "Keeps 20 unique domains without www, newest first, beyond the 10 pages " +
      "and without search engines or sign-in pages"
  );

  await PlacesUtils.history.clear();
  await SpecialPowers.popPrefEnv();
});

/**
 * Tests _attachChatsToMemories keeps each memory's most recent user messages
 * and _buildMemoryInputBlock lists them
 */
add_task(async function test_attach_chats_to_memories() {
  const now = Date.now();
  let ordinal = 0;
  const makeMessage = (role, body, minutesAgo, overrides = {}) =>
    new ChatMessage({
      ordinal: ordinal++,
      role,
      content: { type: "text", body },
      createdDate: now - minutesAgo * 60_000,
      ...overrides,
    });

  // Message 11 is the most recent user message, split across two chats
  const older = new ChatConversation({
    title: "Porto trip",
    messages: [
      ...Array.from({ length: 6 }, (_, i) =>
        makeMessage(MESSAGE_ROLE.USER, `Message ${i}`, 100 - i)
      ),
      makeMessage(MESSAGE_ROLE.ASSISTANT, "Assistant reply", 1),
    ],
  });
  const newer = new ChatConversation({
    title: "Porto food",
    messages: [
      ...Array.from({ length: 5 }, (_, i) =>
        makeMessage(MESSAGE_ROLE.USER, `Message ${i + 6}`, 50 - i)
      ),
      makeMessage(MESSAGE_ROLE.USER, "Message\n11   spans lines", 10),
      makeMessage(MESSAGE_ROLE.USER, "Edited away", 5, {
        isActiveBranch: false,
      }),
    ],
  });
  for (const conversation of [older, newer]) {
    await ChatStore.updateConversation(conversation);
  }
  const cleanup = async () => {
    for (const { id } of [older, newer]) {
      await ChatStore.deleteConversationById(id);
    }
  };
  registerCleanupFunction(cleanup);

  const withChats = {
    memory_summary: "Planning a weekend in Porto",
    reasoning: "Asked about Porto.",
    source_ids: {
      conversation_source_ids: [older.id, newer.id, "missing-conversation"],
    },
  };
  const withoutChats = {
    memory_summary: "Tracking Lisbon apartment prices",
    reasoning: "Visited rental listings.",
    source_ids: { conversation_source_ids: [] },
  };
  const pages = [{ title: "Porto guide" }];

  const entries = await DigestManager._attachChatsToMemories([
    { memory: withChats, pages },
    { memory: withoutChats, pages: [] },
  ]);
  Assert.deepEqual(
    entries.map(({ memory }) => memory),
    [withChats, withoutChats],
    "Memories keep their order"
  );
  Assert.deepEqual(entries[0].pages, pages, "Attached pages are kept");
  Assert.deepEqual(
    entries[0].chatMessages,
    [
      "Message 11 spans lines",
      ...[10, 9, 8, 7, 6, 5, 4, 3, 2].map(i => `Message ${i}`),
    ],
    "Keeps the 10 most recent active user messages, newest first, on one line"
  );
  Assert.deepEqual(
    entries[1].chatMessages,
    [],
    "No conversation sources gives no messages"
  );

  const block = DigestManager._buildMemoryInputBlock(entries[0], 0);
  Assert.ok(
    block.includes("\nChat Messages:\n  - Message 11 spans lines\n"),
    "The block lists chat messages"
  );
  Assert.ok(!block.includes("Assistant reply"), "Omits assistant messages");
  Assert.ok(
    !DigestManager._buildMemoryInputBlock(entries[1], 1).includes(
      "Chat Messages:"
    ),
    "A memory without messages has no chat_messages section"
  );

  await cleanup();
});

/**
 * Tests generateAndPersistDigestSuggestions sends the Remote Settings prompts and the
 * candidate memories to the model, then saves its results as suggestions
 */
add_task(async function test_generate_and_persist_digest_suggestions() {
  await withDigestGeneration({}, async () => {
    const pageUrl = "https://www.portonews.example/match";
    await PlacesTestUtils.addVisits({
      url: pageUrl,
      title: "Porto wins again",
    });

    // Seed 3 memories
    const [suggested, porto] = await addCandidateMemories([
      { memory_summary: "Following Benfica transfers" },
      {
        memory_summary: "Following FC Porto matches",
        reasoning: "Read Porto match reports.",
        source_ids: {
          history_source_ids: [PlacesUtils.history.hashURL(pageUrl)],
        },
      },
      { memory_summary: "Tracking Lisbon apartment rents" },
    ]);

    // 1st memory already backs a digest
    const existing = await DigestManager.createDigest(
      makeDigestPartial({ memory_id: suggested.id })
    );

    const saved = await runDigestGeneration(async () => {
      const { request, respond } = await nextDigestSuggestionRequest();

      Assert.deepEqual(
        request.args.map(({ role }) => role),
        ["system", "user"],
        "Sends a system and a user message"
      );
      Assert.equal(
        request.args[0].content,
        "Digest system prompt",
        "The system message is the Remote Settings prompt"
      );
      const userPrompt = request.args[1].content;
      Assert.ok(
        userPrompt.startsWith("Memories:\n"),
        "The user message is rendered from the Remote Settings template"
      );

      // Check intended memory ordering in the prompt by index
      Assert.ok(
        userPrompt.includes("Memory ID: 0\nMemory Summary: Following FC Porto"),
        "The strongest memory without a suggestion comes first"
      );
      Assert.ok(
        userPrompt.includes("Memory ID: 1\nMemory Summary: Tracking Lisbon"),
        "The next memory follows"
      );

      // Memory that already backs a digest suggestion shouldn't be sent
      Assert.ok(
        !userPrompt.includes("Benfica"),
        "A memory with a suggestion is not sent again"
      );

      Assert.ok(
        userPrompt.includes("Porto wins again") &&
          userPrompt.includes("portonews.example"),
        "Page titles and domains are sent"
      );
      Assert.equal(
        request.inferenceParams.response_format.json_schema.name,
        "DigestSuggestions",
        "Requests the digest suggestion response format"
      );

      respond(
        JSON.stringify([
          {
            id: 0,
            title: "FC Porto Match News",
            description: "Cover FC Porto match results and reports.",
            domains: ["portonews.example"],
          },
        ])
      );
    });
    Assert.equal(saved.length, 1, "Saves the model's one result");
    Assert.equal(saved[0].memory_id, porto.id, "Saved for the right memory");
    Assert.equal(saved[0].title, "FC Porto Match News", "Saves the title");
    Assert.deepEqual(saved[0].domains, ["portonews.example"], "Saves domains");
    Assert.deepEqual(
      (await DigestManager.getSuggestedDigests()).map(({ id }) => id),
      [existing.id, saved[0].id],
      "The existing suggestion is kept alongside the new one"
    );
  });
});

/**
 * Tests the model's results are saved as suggested digests for the memory at
 * each id
 */
add_task(async function test_persist_digest_suggestions() {
  await withDigestGeneration({}, async () => {
    const manyDomains = Array.from({ length: 7 }, (_, i) => `site${i}.example`);
    const manyPages = manyDomains.map(domain => ({
      url: `https://${domain}/news`,
      title: `News on ${domain}`,
    }));
    const portoPages = [
      { url: "https://www.visitporto.travel/events", title: "Porto events" },
      { url: "https://porto.example/news", title: "Porto news" },
      { url: "https://www.porto.example/food", title: "Porto food" },
    ];
    await PlacesTestUtils.addVisits([...manyPages, ...portoPages]);
    const sourceIds = pages => ({
      history_source_ids: pages.map(({ url }) =>
        PlacesUtils.history.hashURL(url)
      ),
    });

    const [first, second, third] = await addCandidateMemories([
      { memory_summary: "Following Benfica transfers" },
      {
        memory_summary: "Reading local news sites",
        source_ids: sourceIds(manyPages),
      },
      {
        memory_summary: "Planning a weekend in Porto",
        source_ids: sourceIds(portoPages),
      },
    ]);

    Assert.deepEqual(
      await runDigestGeneration(() => answerDigestSuggestions({ id: 0 })),
      [],
      "Output that is not an array saves nothing"
    );
    Assert.deepEqual(await DigestManager.getDigests(), [], "Nothing is stored");

    const saved = await runDigestGeneration(() =>
      answerDigestSuggestions([
        {
          id: 2,
          title: " Porto Weekend Events ",
          description: "Keep me updated on events in Porto.",
          domains: [
            "https://www.visitporto.travel/events",
            "porto.example",
            "made-up.example",
            "www.porto.example",
          ],
        },
        { id: 0, title: "", description: "Blank titles are rejected." },
        {
          id: 7,
          title: "Unknown Memory",
          description: "No memory has this id.",
        },
        {
          id: 2,
          title: "Duplicate",
          description: "Only the first result for a duplicated ID counts.",
        },
      ])
    );
    Assert.equal(saved.length, 1, "Only the valid result is saved");
    const [digest] = saved;
    Assert.deepEqual(
      digest.domains,
      ["visitporto.travel", "porto.example"],
      "Keeps normalized domains offered for the memory, deduplicated, in order"
    );
    Assert.equal(digest.memory_id, third.id, "Saved for the memory at its id");
    Assert.equal(digest.status, DIGEST_STATUS.SUGGESTED, "Saved as suggested");
    Assert.equal(digest.title, "Porto Weekend Events", "Title is trimmed");
    Assert.equal(
      digest.description,
      "Keep me updated on events in Porto.",
      "Description is saved"
    );
    Assert.strictEqual(digest.schedule, null, "Saved without a schedule");
    Assert.deepEqual(
      await DigestManager.getDigests(),
      saved,
      "Nothing else is stored"
    );

    // The Porto memory now has a suggestion, so only the first two are sent
    const [capped, missing] = await runDigestGeneration(() =>
      answerDigestSuggestions([
        {
          id: 1,
          title: "Many Sources",
          description: "Picks every domain.",
          domains: manyDomains,
        },
        { id: 0, title: "No Domains", description: "Omits domains." },
      ])
    );
    Assert.equal(capped.memory_id, second.id, "Saved for the second memory");
    Assert.deepEqual(
      capped.domains,
      manyDomains.slice(0, 5),
      "Keeps at most 5 domains, the first ones picked"
    );
    Assert.equal(missing.memory_id, first.id, "Saved for the first memory");
    Assert.deepEqual(missing.domains, [], "Missing domains save as empty");
  });
});

/**
 * Tests generateAndPersistDigestSuggestions saves nothing, without calling the model,
 * when its Remote Settings records are missing
 */
add_task(
  async function test_generate_and_persist_digest_suggestions_without_records() {
    await withDigestGeneration({ records: [] }, async () => {
      await addCandidateMemories([
        { memory_summary: "Following FC Porto matches" },
      ]);
      const engineBuilds = openAIEngine._createEngine.callCount;
      const addSpy = sinon.spy(DigestStore, "addDigest");
      const updateSpy = sinon.spy(DigestStore, "updateDigest");
      try {
        Assert.deepEqual(
          await DigestManager.generateAndPersistDigestSuggestions({
            retryDelayMs: 0,
          }),
          [],
          "Returns no suggestions instead of throwing"
        );
        Assert.equal(
          openAIEngine._createEngine.callCount,
          engineBuilds,
          "No model engine is built"
        );
        Assert.ok(addSpy.notCalled, "No digest is added");
        Assert.ok(updateSpy.notCalled, "No digest is updated");
        Assert.deepEqual(await DigestManager.getDigests(), [], "Saves nothing");
      } finally {
        addSpy.restore();
        updateSpy.restore();
      }
    });
  }
);

/**
 * Tests computeNextRunTime for each schedule type, in local time
 */
add_task(function test_compute_next_run_time() {
  // Monday, January 5 2026
  const mondayAt = (hour, minute) =>
    new Date(2026, 0, 5, hour, minute).getTime();
  const daily = { type: DIGEST_SCHEDULE_TYPE.DAILY, hour: 9, minute: 30 };
  const cases = [
    {
      schedule: daily,
      after: mondayAt(8, 0),
      expected: new Date(2026, 0, 5, 9, 30).getTime(),
      message: "Daily runs later the same day",
    },
    {
      schedule: daily,
      after: mondayAt(9, 30),
      expected: new Date(2026, 0, 6, 9, 30).getTime(),
      message: "Daily runs the next day once the time is reached",
    },
    {
      schedule: {
        type: DIGEST_SCHEDULE_TYPE.WEEKLY,
        weekday: 3,
        hour: 9,
        minute: 30,
      },
      after: mondayAt(8, 0),
      expected: new Date(2026, 0, 7, 9, 30).getTime(),
      message: "Weekly runs on the next matching weekday",
    },
    {
      schedule: {
        type: DIGEST_SCHEDULE_TYPE.WEEKLY,
        weekday: 1,
        hour: 9,
        minute: 30,
      },
      after: mondayAt(10, 0),
      expected: new Date(2026, 0, 12, 9, 30).getTime(),
      message: "Weekly runs next week once today's time has passed",
    },
    {
      schedule: { type: DIGEST_SCHEDULE_TYPE.ON_DEMAND },
      after: mondayAt(8, 0),
      expected: null,
      message: "On-demand has no next run",
    },
  ];
  for (const { schedule, after, expected, message } of cases) {
    Assert.strictEqual(
      DigestManager.computeNextRunTime(schedule, after),
      expected,
      message
    );
  }
  Assert.throws(
    () =>
      DigestManager.computeNextRunTime({
        type: DIGEST_SCHEDULE_TYPE.DAILY,
        hour: 25,
        minute: 0,
      }),
    /TypeError: Invalid digest schedule/,
    "Rejects an invalid schedule"
  );
});

/**
 * Tests enableDigest enables a digest and schedules it after now
 */
add_task(async function test_enable_digest() {
  const daily = await DigestStore.addDigest(
    makeDigestPartial({ last_run_time: 1000 })
  );
  const onDemand = await DigestManager.createDigest(
    makeDigestPartial({ schedule: { type: DIGEST_SCHEDULE_TYPE.ON_DEMAND } })
  );

  const before = Date.now();
  const enabled = await DigestManager.enableDigest(daily.id);
  const after = Date.now();
  Assert.equal(enabled.status, DIGEST_STATUS.ENABLED, "Digest is enabled");
  Assert.greater(
    enabled.next_run_time,
    before,
    "Next scheduled run is after now"
  );
  Assert.lessOrEqual(
    enabled.next_run_time,
    after + 24 * 60 * 60 * 1000,
    "Next run is within a day for a daily scheduled digest"
  );
  const nextRun = new Date(enabled.next_run_time);
  Assert.deepEqual(
    [nextRun.getHours(), nextRun.getMinutes()],
    [9, 30],
    "Next run is at the scheduled time"
  );
  Assert.deepEqual(
    await DigestManager.getDigestById(daily.id),
    enabled,
    "The enabled digest is stored"
  );

  const enabledOnDemand = await DigestManager.enableDigest(onDemand.id);
  Assert.equal(
    enabledOnDemand.status,
    DIGEST_STATUS.ENABLED,
    "On-demand status is enabled"
  );
  Assert.strictEqual(
    enabledOnDemand.next_run_time,
    null,
    "On-demand is not scheduled"
  );

  Assert.strictEqual(
    await DigestManager.enableDigest("unknown"),
    null,
    "Returns null for an unknown id"
  );

  await resetStore();
});

/**
 * Tests enableDigest takes a schedule for a digest without one, and rejects
 * enabling without any schedule
 */
add_task(async function test_enable_digest_with_schedule() {
  const unscheduled = makeDigestPartial();
  delete unscheduled.schedule;
  const suggestion = await DigestManager.createDigest(unscheduled);
  Assert.strictEqual(
    suggestion.schedule,
    null,
    "A suggestion needs no schedule"
  );

  await Assert.rejects(
    DigestManager.enableDigest(suggestion.id),
    /TypeError/,
    "Rejects enabling a digest without a schedule"
  );

  const invalid = { type: DIGEST_SCHEDULE_TYPE.DAILY, hour: 25, minute: 0 };
  await Assert.rejects(
    DigestManager.enableDigest(suggestion.id, invalid),
    /TypeError/,
    "Rejects an invalid schedule"
  );
  Assert.deepEqual(
    await DigestManager.getDigestById(suggestion.id),
    suggestion,
    "Rejected enables change nothing"
  );

  const weekly = {
    type: DIGEST_SCHEDULE_TYPE.WEEKLY,
    weekday: 2,
    hour: 7,
    minute: 45,
  };
  const enabled = await DigestManager.enableDigest(suggestion.id, weekly);
  Assert.equal(enabled.status, DIGEST_STATUS.ENABLED, "Digest is enabled");
  Assert.deepEqual(enabled.schedule, weekly, "The given schedule is saved");
  const nextRun = new Date(enabled.next_run_time);
  Assert.deepEqual(
    [nextRun.getDay(), nextRun.getHours(), nextRun.getMinutes()],
    [2, 7, 45],
    "Next run follows the given schedule"
  );

  const daily = await DigestStore.addDigest(makeDigestPartial());
  const replaced = await DigestManager.enableDigest(daily.id, weekly);
  Assert.deepEqual(
    replaced.schedule,
    weekly,
    "A given schedule replaces the digest's own"
  );

  await Assert.rejects(
    DigestManager.createDigest(unscheduled, { enableNow: true }),
    /TypeError/,
    "createDigest rejects enableNow without a schedule"
  );
  await Assert.rejects(
    DigestManager.editDigest(enabled.id, { schedule: null }),
    /TypeError/,
    "editDigest rejects removing an enabled digest's schedule"
  );
  Assert.deepEqual(
    await DigestManager.getDigests(),
    [enabled, replaced],
    "Rejected calls store nothing"
  );

  await resetStore();
});

/**
 * Tests disableDigest disables a digest and clears its next run
 */
add_task(async function test_disable_digest() {
  const created = await DigestStore.addDigest(
    makeDigestPartial({
      status: DIGEST_STATUS.ENABLED,
      unread: true,
      last_run_time: 1000,
      next_run_time: 2000,
    })
  );

  const disabled = await DigestManager.disableDigest(created.id);
  Assert.equal(disabled.status, DIGEST_STATUS.DISABLED, "Digest is disabled");
  Assert.strictEqual(disabled.next_run_time, null, "Next run is cleared");
  Assert.ok(disabled.unread, "unread is unchanged");
  Assert.deepEqual(
    await DigestManager.getDigestById(created.id),
    disabled,
    "The disabled digest is stored"
  );
  Assert.strictEqual(
    await DigestManager.disableDigest("unknown"),
    null,
    "Returns null for an unknown id"
  );
  Assert.deepEqual(
    created.schedule,
    disabled.schedule,
    "Disabling a digest doesn't clear its schedule"
  );

  const reenabled = await DigestManager.enableDigest(created.id);
  Assert.equal(
    reenabled.status,
    DIGEST_STATUS.ENABLED,
    "Re-enabling needs no new schedule"
  );
  Assert.deepEqual(
    reenabled.schedule,
    created.schedule,
    "Re-enabling keeps the schedule"
  );
  Assert.greater(
    reenabled.next_run_time,
    Date.now(),
    "Re-enabling schedules the next run from the kept schedule"
  );

  await resetStore();
});

/**
 * Tests markDigestRead clears unread and records when it was read
 */
add_task(async function test_mark_digest_read() {
  const created = await DigestStore.addDigest(
    makeDigestPartial({
      status: DIGEST_STATUS.ENABLED,
      unread: true,
      last_run_time: 1000,
    })
  );

  const before = Date.now();
  const read = await DigestManager.markDigestRead(created.id);
  const after = Date.now();
  Assert.ok(!read.unread, "unread is false");
  Assert.greaterOrEqual(
    read.last_read_time,
    before,
    "last_read_time is greater than or equal to the time before the digest was read"
  );
  Assert.lessOrEqual(
    read.last_read_time,
    after,
    "last_read_time is less than or equal to the time after the digest was read"
  );
  Assert.deepEqual(
    await DigestManager.getDigestById(created.id),
    read,
    "The read digest is stored"
  );
  Assert.equal(
    (await DigestManager.markDigestRead(created.id)).last_read_time,
    read.last_read_time,
    "Marking an already read digest keeps last_read_time"
  );
  Assert.strictEqual(
    await DigestManager.markDigestRead("unknown"),
    null,
    "Returns null for an unknown id"
  );

  await resetStore();
});
