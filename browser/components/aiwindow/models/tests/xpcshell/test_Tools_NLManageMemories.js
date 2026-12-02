/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

do_get_profile();

const { TOOLS, toolsConfig, ADD_MEMORY, DELETE_MEMORY, UPDATE_MEMORY } =
  ChromeUtils.importESModule(
    "moz-src:///browser/components/aiwindow/models/Tools.sys.mjs"
  );

const {
  addMemoryAction,
  deleteMemoryAction,
  updateMemoryAction,
  AddMemoryAction,
  DeleteMemoryAction,
  UpdateMemoryAction,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/NLManageMemories.sys.mjs"
);

const { MemoriesManager } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesManager.sys.mjs"
);

const { MemoryStore, makeMemoryId } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/services/MemoryStore.sys.mjs"
);

const { MESSAGE_ROLE } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Conversation.sys.mjs"
);

const {
  CONVERSATION_USER_REQUEST: SOURCE_USER_REQUEST,
  MAX_MEMORY_SUMMARY_LENGTH,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesConstants.sys.mjs"
);

const { sinon } = ChromeUtils.importESModule(
  "resource://testing-common/Sinon.sys.mjs"
);

/**
 * Hard-removes every memory (including soft-deleted ones) so each test starts
 * from an empty, real MemoryStore. Mirrors deleteAllMemories in
 * test_MemoriesManager.js.
 */
async function clearMemories() {
  const memories = await MemoryStore.getMemories({ includeSoftDeleted: true });
  for (const memory of memories) {
    await MemoryStore.hardDeleteMemory(memory.id);
  }
}

/**
 * Seeds the real MemoryStore with the given memories and returns the stored
 * records (with all fields defaulted by MemoryStore.addMemory).
 *
 * @param {Array<object>} memories
 * @returns {Promise<Array<object>>}
 */
async function seedMemories(memories) {
  const stored = [];
  for (const memory of memories) {
    stored.push(await MemoryStore.addMemory(memory));
  }
  return stored;
}

/**
 * Global invariant check, called after every action invocation below:
 * whenever a toolResult contains a summary that already existed in the
 * memory store (as opposed to text the user/model just supplied this turn),
 * the privateData security flag must be set.
 *
 * @param {{ toolResult: string|object }} result
 * @param {{ securityProperties: object }} conversation
 * @param {Array<string>} storedSummaries - memory_summary values that
 *        existed in the store before this action ran.
 */
function assertPrivateDataInvariant(result, conversation, storedSummaries) {
  const text =
    typeof result.toolResult === "string"
      ? result.toolResult
      : JSON.stringify(result.toolResult);
  const leaked = storedSummaries.some(
    summary => summary && text.includes(summary)
  );
  if (leaked) {
    // setPrivateData() only stages the flag; commit() promotes it to the
    // getter below. A real caller commits once a batch of tool calls
    // finishes, which for a single action under test is immediately after.
    conversation.securityProperties.commit();
    Assert.ok(
      conversation.securityProperties.privateData,
      "toolResult surfaces a stored memory summary, so privateData must be set"
    );
  }
}

add_task(function test_memory_tools_registered_in_TOOLS_array() {
  for (const name of [ADD_MEMORY, DELETE_MEMORY, UPDATE_MEMORY]) {
    Assert.ok(TOOLS.includes(name), `${name} is in the TOOLS array`);
  }
});

add_task(function test_memory_tools_have_toolsConfig_entries() {
  const expectedRequiredParams = {
    [ADD_MEMORY]: ["memorySummary", "containsPersonallyIdentifiableInfo"],
    [DELETE_MEMORY]: ["memoryQuery"],
    [UPDATE_MEMORY]: ["memoryQuery", "newMemorySummary"],
  };
  for (const [name, required] of Object.entries(expectedRequiredParams)) {
    const config = toolsConfig.find(t => t.function?.name === name);
    Assert.ok(config, `${name} tool config exists`);
    Assert.deepEqual(
      config.function.parameters.required,
      required,
      `${name} has the expected required parameters`
    );
  }
});

add_task(async function test_addMemoryAction_happy_path_full_outcome_shape() {
  const sandbox = sinon.createSandbox();
  const enrichStub = sandbox
    .stub(MemoriesManager, "enrichExistingMemory")
    .resolves();
  const conversation = makeConversation();
  conversation.id = "conv_1";
  await clearMemories();
  try {
    Assert.deepEqual(
      await MemoriesManager.getAllMemories(),
      [],
      "the store starts empty"
    );

    const { toolResult, retrievedMemories } = await addMemoryAction(
      {
        memorySummary: "Prefers Walmart for shopping",
        containsPersonallyIdentifiableInfo: false,
      },
      conversation
    );

    const stored = await MemoriesManager.getAllMemories();
    Assert.equal(stored.length, 1, "one memory is now in the store");
    Assert.equal(
      stored[0].memory_summary,
      "Prefers Walmart for shopping",
      "the stored memory has the requested summary"
    );
    Assert.deepEqual(
      stored[0].sources,
      [SOURCE_USER_REQUEST],
      "the stored memory is tagged as a user request"
    );
    Assert.deepEqual(
      stored[0].source_ids,
      { history_source_ids: [], conversation_source_ids: ["conv_1"] },
      "the stored memory records the conversation it was saved from"
    );
    Assert.ok(
      enrichStub.calledOnceWith(stored[0].id, "Prefers Walmart for shopping"),
      "enrichExistingMemory called with the stored memory id and summary"
    );
    Assert.ok(
      toolResult.startsWith("Memory saved"),
      "toolResult is success message"
    );
    Assert.equal(
      retrievedMemories,
      null,
      "retrievedMemories is null: add doesn't retrieve existing memories"
    );
    conversation.securityProperties.commit();
    Assert.ok(
      !conversation.securityProperties.privateData,
      "privateData should not be set: only the user-supplied summary is echoed, which is not considered private."
    );
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(async function test_addMemoryAction_blocks_pii() {
  // Case one: model flags PII
  try {
    const { toolResult } = await addMemoryAction(
      {
        memorySummary: "My social security number is 12345",
        containsPersonallyIdentifiableInfo: true,
      },
      makeConversation()
    );
    Assert.ok(
      toolResult.includes("Failed to save memory"),
      "Should return failure when model flags PII"
    );
    Assert.deepEqual(
      await MemoriesManager.getAllMemories({ includeSoftDeleted: true }),
      [],
      "nothing was written to the store"
    );
  } finally {
    await clearMemories();
  }

  // Case two: memory summary look like PII but model didn't flag it
  try {
    const { toolResult } = await addMemoryAction(
      {
        memorySummary: "My social security number is 123-45-6789",
        containsPersonallyIdentifiableInfo: false,
      },
      makeConversation()
    );
    Assert.ok(
      toolResult.includes("Failed to save memory"),
      "Should return failure when summary looks like PII"
    );
    Assert.deepEqual(
      await MemoriesManager.getAllMemories({ includeSoftDeleted: true }),
      [],
      "nothing should be written to the store"
    );
  } finally {
    await clearMemories();
  }

  // Case three: summary is clean but the triggering user message has PII
  const conversation = makeConversation();
  conversation.messages.push({
    role: MESSAGE_ROLE.USER,
    content: { body: "remember my card 4111 1111 1111 1111" },
  });
  try {
    const { toolResult } = await addMemoryAction(
      {
        memorySummary: "Has a credit card",
        containsPersonallyIdentifiableInfo: false,
      },
      conversation
    );
    Assert.ok(
      toolResult.includes("Failed to save memory"),
      "Should return failure when the user message looks like PII"
    );
    Assert.deepEqual(
      await MemoriesManager.getAllMemories({ includeSoftDeleted: true }),
      [],
      "nothing should be written to the store"
    );
  } finally {
    await clearMemories();
  }
});

add_task(async function test_addMemoryAction_blocks_untrusted_input() {
  try {
    const { toolResult } = await addMemoryAction(
      {
        memorySummary: "Prepares meals for the week each weekend",
        containsPersonallyIdentifiableInfo: false,
      },
      makeConversation({ untrustedInput: true })
    );
    Assert.ok(
      toolResult.includes("untrusted content") &&
        toolResult.includes("confirmation"),
      "Should return the untrusted-input confirmation-style message"
    );
    Assert.deepEqual(
      await MemoriesManager.getAllMemories({ includeSoftDeleted: true }),
      [],
      "nothing should be written to the store when untrustedInput is set"
    );
  } finally {
    await clearMemories();
  }
});

add_task(async function test_addMemoryAction_blocks_empty_summary() {
  for (const memorySummary of ["", "   "]) {
    try {
      const { toolResult } = await addMemoryAction(
        { memorySummary, containsPersonallyIdentifiableInfo: false },
        makeConversation()
      );
      Assert.equal(
        toolResult,
        "Error: Failed to save memory: Memory summary is empty.",
        `Should block the summary ${JSON.stringify(memorySummary)} before writing to the store`
      );
      Assert.deepEqual(
        await MemoriesManager.getAllMemories({ includeSoftDeleted: true }),
        [],
        "nothing should be written to the store"
      );
    } finally {
      await clearMemories();
    }
  }
});

add_task(async function test_addMemoryAction_truncates_long_summary() {
  const sandbox = sinon.createSandbox();
  sandbox.stub(MemoriesManager, "enrichExistingMemory").resolves();
  try {
    await addMemoryAction(
      {
        memorySummary: "a".repeat(MAX_MEMORY_SUMMARY_LENGTH + 50),
        containsPersonallyIdentifiableInfo: false,
      },
      makeConversation()
    );
    const [stored] = await MemoriesManager.getAllMemories();
    Assert.equal(
      stored.memory_summary.length,
      MAX_MEMORY_SUMMARY_LENGTH,
      `the stored summary is truncated to ${MAX_MEMORY_SUMMARY_LENGTH} characters`
    );
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(async function test_addMemoryAction_edit_then_undo() {
  const sandbox = sinon.createSandbox();
  sandbox.stub(MemoriesManager, "enrichExistingMemory").resolves();
  try {
    const action = new AddMemoryAction(
      { memorySummary: "Likes tea", containsPersonallyIdentifiableInfo: false },
      makeConversation()
    );
    await action.run();

    for (const memorySummary of ["   ", "SSN is 123-45-6789"]) {
      const { ok } = await action.edit(memorySummary);
      Assert.ok(!ok, `edit blocks ${JSON.stringify(memorySummary)}`);
    }
    const { ok, memory } = await action.edit("  Likes green tea ");
    Assert.ok(ok, "edit succeeds");
    Assert.deepEqual(
      (await MemoriesManager.getAllMemories()).map(m => m.memory_summary),
      ["Likes green tea"],
      "only the edited memory is visible"
    );

    Assert.deepEqual(await action.undo(), { ok: true, affectedCount: 1 });
    Assert.ok(
      (await MemoriesManager.getAllMemories({ includeSoftDeleted: true })).find(
        m => m.id === memory.id
      ).is_deleted,
      "undo soft-deletes the edited memory"
    );
    Assert.deepEqual(await MemoriesManager.getAllMemories(), []);
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(async function test_addMemoryAction_delete_leaves_nothing_to_undo() {
  const sandbox = sinon.createSandbox();
  sandbox.stub(MemoriesManager, "enrichExistingMemory").resolves();
  try {
    const action = new AddMemoryAction(
      { memorySummary: "Likes tea", containsPersonallyIdentifiableInfo: false },
      makeConversation()
    );
    await action.run();
    Assert.deepEqual(await action.delete(), { ok: true, affectedCount: 1 });
    Assert.deepEqual(await MemoriesManager.getAllMemories(), []);
    Assert.deepEqual(
      await action.undo(),
      { ok: false, affectedCount: 0 },
      "undo has nothing to remove after delete"
    );
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(async function test_addMemoryAction_undo_soft_deletes() {
  const sandbox = sinon.createSandbox();
  sandbox.stub(MemoriesManager, "enrichExistingMemory").resolves();
  try {
    const action = new AddMemoryAction(
      {
        memorySummary: "Prefers Walmart for shopping",
        containsPersonallyIdentifiableInfo: false,
      },
      makeConversation()
    );
    await action.run();

    const stored = await MemoriesManager.getAllMemories();
    Assert.equal(stored.length, 1, "memory exists after add");
    const memoryId = stored[0].id;

    const undoResult = await action.undo();
    Assert.deepEqual(
      undoResult,
      { ok: true, affectedCount: 1 },
      "undo should report one memory affected"
    );
    Assert.deepEqual(
      await MemoriesManager.getAllMemories(),
      [],
      "the memory should no longer be visible after undo"
    );
    const withDeleted = await MemoriesManager.getAllMemories({
      includeSoftDeleted: true,
    });
    Assert.ok(
      withDeleted.some(m => m.id === memoryId && m.is_deleted),
      "the memory should still exist but be marked soft-deleted"
    );
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(
  async function test_deleteMemoryAction_happy_path_full_outcome_shape() {
    const sandbox = sinon.createSandbox();
    const seeded = await seedMemories([
      { id: "mem_1", memory_summary: "Plans a trip to Iceland" },
      { id: "mem_2", memory_summary: "Plans a trip to Norway" },
    ]);
    sandbox.stub(MemoriesManager, "getRelevantMemories").resolves(seeded);
    const conversation = makeConversation();
    try {
      const { toolResult, uiData, retrievedMemories } =
        await deleteMemoryAction({ memoryQuery: "Plans a trip" }, conversation);
      Assert.ok(
        toolResult.includes("Deleted the following memories"),
        "toolResult should indicate successful deletion of memories"
      );
      Assert.equal(
        uiData,
        null,
        "uiData should be null (no confirmation UI yet)"
      );
      Assert.deepEqual(
        retrievedMemories,
        ["mem_1", "mem_2"],
        "retrievedMemories should list the deleted ids"
      );
      Assert.deepEqual(
        await MemoriesManager.getAllMemories(),
        [],
        "Both memories should be soft-deleted, so none remain visible"
      );
      const withDeleted = await MemoriesManager.getAllMemories({
        includeSoftDeleted: true,
      });
      Assert.equal(
        withDeleted.length,
        2,
        "Both memories should still exist in store"
      );
      Assert.ok(
        withDeleted.every(m => m.is_deleted),
        "Both memories should be marked soft-deleted"
      );
      assertPrivateDataInvariant(
        { toolResult },
        conversation,
        seeded.map(m => m.memory_summary)
      );
    } finally {
      await clearMemories();
      sandbox.restore();
    }
  }
);

add_task(async function test_deleteMemoryAction_no_matches() {
  const sandbox = sinon.createSandbox();
  const seeded = await seedMemories([
    { id: "mem_1", memory_summary: "Plans a trip to Iceland" },
  ]);
  sandbox.stub(MemoriesManager, "getRelevantMemories").resolves([]);
  try {
    const { toolResult } = await deleteMemoryAction(
      { memoryQuery: "nothing matches this" },
      makeConversation()
    );
    Assert.ok(
      toolResult.includes("No relevant memories found"),
      "Should return the no-match message"
    );
    Assert.deepEqual(
      await MemoriesManager.getAllMemories(),
      seeded,
      "No memory should be deleted"
    );
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(async function test_deleteMemoryAction_reports_partial_failure() {
  const sandbox = sinon.createSandbox();
  try {
    const [present] = await seedMemories([{ memory_summary: "Likes tea" }]);
    sandbox
      .stub(MemoriesManager, "getRelevantMemories")
      .resolves([present, { id: "missing", memory_summary: "Likes coffee" }]);
    const action = new DeleteMemoryAction(
      { memoryQuery: "Likes hot drinks" },
      makeConversation()
    );
    const { toolResult, retrievedMemories } = await action.run();
    Assert.ok(
      toolResult.includes("1 failed"),
      "The result reports partial failure"
    );
    Assert.deepEqual(retrievedMemories, [present.id]);
    Assert.deepEqual(await action.undo(), { ok: true, affectedCount: 1 });
  } finally {
    sandbox.restore();
    await clearMemories();
  }
});

add_task(async function test_deleteMemoryAction_blocks_untrusted_input() {
  const sandbox = sinon.createSandbox();
  const seeded = await seedMemories([
    { id: "mem_1", memory_summary: "Plans a trip to Iceland" },
  ]);
  sandbox.stub(MemoriesManager, "getRelevantMemories");
  try {
    const { toolResult } = await deleteMemoryAction(
      { memoryQuery: "Plans a trip" },
      makeConversation({ untrustedInput: true })
    );
    Assert.ok(
      toolResult.includes("untrusted content") &&
        toolResult.includes("confirmation"),
      "Should return the untrusted-input confirmation-style message"
    );
    Assert.deepEqual(
      await MemoriesManager.getAllMemories(),
      seeded,
      "The contents of the store should be unchanged when untrustedInput is set."
    );
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(async function test_deleteMemoryAction_undo_restores() {
  const sandbox = sinon.createSandbox();
  const seeded = await seedMemories([
    { id: "mem_1", memory_summary: "Plans a trip to Iceland" },
    { id: "mem_2", memory_summary: "Plans a trip to Norway" },
  ]);
  sandbox.stub(MemoriesManager, "getRelevantMemories").resolves(seeded);
  const conversation = makeConversation();
  try {
    const action = new DeleteMemoryAction(
      { memoryQuery: "Plans a trip" },
      conversation
    );
    await action.run();
    Assert.deepEqual(
      await MemoriesManager.getAllMemories(),
      [],
      "Both memories should be soft-deleted after run"
    );

    const undoResult = await action.undo();
    Assert.deepEqual(
      undoResult,
      { ok: true, affectedCount: 2 },
      "Undo should report both memories restored"
    );
    Assert.deepEqual(
      await MemoriesManager.getAllMemories(),
      seeded,
      "Both memories should be returned to original state after undo"
    );
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(
  async function test_updateMemoryAction_happy_path_full_outcome_shape() {
    const sandbox = sinon.createSandbox();
    const [seeded] = await seedMemories([
      { id: "mem_1", memory_summary: "Is vegan" },
    ]);
    sandbox
      .stub(MemoriesManager, "getRelevantMemories")
      .resolves([{ ...seeded, similarity: 0.92 }]);
    sandbox.stub(MemoriesManager, "enrichExistingMemory").resolves();
    const conversation = makeConversation();
    try {
      const { toolResult, uiData, retrievedMemories } =
        await updateMemoryAction(
          { memoryQuery: "Is vegan", newMemorySummary: "Is vegetarian" },
          conversation
        );
      const stored = await MemoriesManager.getAllMemories();
      Assert.equal(stored.length, 1, "Should still be one memory in the store");
      Assert.equal(
        stored[0].id,
        makeMemoryId({ memory_summary: "Is vegetarian" }),
        "Memory ID should be derived from the new summary"
      );
      Assert.equal(
        stored[0].memory_summary,
        "Is vegetarian",
        "The stored memory should have the updated summary"
      );
      Assert.deepEqual(
        toolResult,
        {
          oldMemorySummary: "Is vegan",
          newMemorySummary: "Is vegetarian",
          candidates: ["Is vegan"],
        },
        "toolResult reports the old and new summaries and the candidates"
      );
      Assert.equal(uiData, null, "uiData is null (no confirmation UI yet)");
      Assert.deepEqual(
        retrievedMemories,
        ["mem_1"],
        "Retrieved memories should include the candidates."
      );
      assertPrivateDataInvariant({ toolResult }, conversation, ["Is vegan"]);
    } finally {
      await clearMemories();
      sandbox.restore();
    }
  }
);

add_task(async function test_updateMemoryAction_no_match() {
  const sandbox = sinon.createSandbox();
  await clearMemories();
  sandbox.stub(MemoriesManager, "getRelevantMemories").resolves([]);
  const conversation = makeConversation();
  try {
    const { toolResult } = await updateMemoryAction(
      {
        memoryQuery: "nothing matches",
        newMemorySummary: "Is a robotics engineer",
      },
      conversation
    );
    Assert.ok(
      toolResult.includes("No existing memory matched") &&
        toolResult.includes("Would you like me to save it as a new memory"),
      "Should ask whether to save the new summary as a memory"
    );
    conversation.securityProperties.commit();
    Assert.deepEqual(
      await MemoriesManager.getAllMemories({ includeSoftDeleted: true }),
      [],
      "No memory should be written when nothing matches"
    );
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(async function test_updateMemoryAction_blocks_untrusted_input() {
  const sandbox = sinon.createSandbox();
  await seedMemories([{ id: "mem_1", memory_summary: "Is vegan" }]);
  sandbox.stub(MemoriesManager, "getRelevantMemories");
  try {
    const { toolResult } = await updateMemoryAction(
      { memoryQuery: "Is vegan", newMemorySummary: "Is vegetarian" },
      makeConversation({ untrustedInput: true })
    );
    Assert.ok(
      toolResult.includes("untrusted content") &&
        toolResult.includes("confirmation"),
      "returns the untrusted-input confirmation-style message"
    );
    Assert.equal(
      (await MemoriesManager.getAllMemories())[0].memory_summary,
      "Is vegan",
      "the memory is unchanged"
    );
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(async function test_updateMemoryAction_blocks_empty_new_summary() {
  const sandbox = sinon.createSandbox();
  const [seeded] = await seedMemories([
    { id: "mem_1", memory_summary: "Is vegan" },
  ]);
  sandbox
    .stub(MemoriesManager, "getRelevantMemories")
    .resolves([{ ...seeded, similarity: 0.92 }]);
  const conversation = makeConversation();
  try {
    const { toolResult } = await updateMemoryAction(
      { memoryQuery: "Is vegan", newMemorySummary: "" },
      conversation
    );
    Assert.ok(
      toolResult.startsWith(
        "Error: Failed to update memory: Memory summary is empty."
      ),
      "Should block an empty new summary before ever writing to the store"
    );
    Assert.deepEqual(
      (await MemoriesManager.getAllMemories())[0],
      seeded,
      "The memory should be unchanged"
    );
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(async function test_updateMemoryAction_blocks_pii() {
  const sandbox = sinon.createSandbox();
  const [seeded] = await seedMemories([
    { id: "mem_1", memory_summary: "Is vegan" },
  ]);
  const original = structuredClone(seeded);
  sandbox
    .stub(MemoriesManager, "getRelevantMemories")
    .resolves([{ ...seeded, similarity: 0.92 }]);
  const conversation = makeConversation();
  try {
    // Case one: new summary looks like PII
    let { toolResult } = await updateMemoryAction(
      {
        memoryQuery: "Is vegan",
        newMemorySummary: "SSN is 123-45-6789",
      },
      conversation
    );
    Assert.ok(
      toolResult.includes(
        "Memory contains personally identifiable information"
      ),
      "Should block a new summary that looks like PII"
    );

    // Case two: summary is clean but the triggering user message has PII
    conversation.messages.push({
      role: MESSAGE_ROLE.USER,
      content: { body: "my card is 4111 1111 1111 1111" },
    });
    ({ toolResult } = await updateMemoryAction(
      { memoryQuery: "Is vegan", newMemorySummary: "Has a credit card" },
      conversation
    ));
    Assert.ok(
      toolResult.includes(
        "Memory contains personally identifiable information"
      ),
      "Should block when the user message looks like PII"
    );

    Assert.deepEqual(
      (await MemoriesManager.getAllMemories())[0],
      original,
      "The memory should be unchanged"
    );
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(async function test_updateMemoryAction_undo_restores_original() {
  const sandbox = sinon.createSandbox();
  await clearMemories();
  const [seeded] = await seedMemories([
    { id: "mem_1", memory_summary: "Is vegan" },
  ]);
  const original = structuredClone(seeded);
  sandbox
    .stub(MemoriesManager, "getRelevantMemories")
    .resolves([{ ...seeded, similarity: 0.92 }]);
  const enrichStub = sandbox
    .stub(MemoriesManager, "enrichExistingMemory")
    .resolves();
  const conversation = makeConversation();
  try {
    const action = new UpdateMemoryAction(
      { memoryQuery: "Is vegan", newMemorySummary: "Is vegetarian" },
      conversation
    );
    const result = await action.run();
    assertPrivateDataInvariant(result, conversation, ["Is vegan"]);
    const [updated] = await MemoriesManager.getAllMemories();
    Assert.equal(
      updated.memory_summary,
      "Is vegetarian",
      "the store reflects the updated summary after run"
    );

    const undoResult = await action.undo();
    Assert.deepEqual(
      undoResult,
      { ok: true, affectedCount: 1 },
      "undo reports one memory affected"
    );
    Assert.deepEqual(
      (await MemoriesManager.getAllMemories())[0],
      original,
      "undo restores every field of the original memory in the store"
    );
    Assert.ok(
      (await MemoriesManager.getAllMemories({ includeSoftDeleted: true })).find(
        m => m.id === updated.id
      ).is_deleted,
      "undo soft-deletes the edited copy"
    );
    Assert.ok(
      enrichStub.calledOnce,
      "only the update re-classifies; undo restores the original tags"
    );
    Assert.equal(enrichStub.firstCall.args[0], makeMemoryId(updated));
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(async function test_updateMemoryAction_blocks_existing_summary() {
  const sandbox = sinon.createSandbox();
  const seeded = await seedMemories([
    { id: "mem_1", memory_summary: "Is vegan" },
    { memory_summary: "Is vegetarian" },
  ]);
  const before = structuredClone(seeded);
  sandbox
    .stub(MemoriesManager, "getRelevantMemories")
    .resolves([{ ...seeded[0], similarity: 0.92 }]);
  try {
    const { toolResult } = await updateMemoryAction(
      { memoryQuery: "Is vegan", newMemorySummary: "Is vegetarian" },
      makeConversation()
    );
    Assert.equal(
      toolResult,
      "Error: Failed to update memory: A memory with that summary already exists."
    );
    const byId = (a, b) => a.id.localeCompare(b.id);
    Assert.deepEqual(
      (await MemoriesManager.getAllMemories({ includeSoftDeleted: true })).sort(
        byId
      ),
      before.sort(byId),
      "the store is unchanged"
    );
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(
  async function test_memory_lifecycle_add_update_delete_via_real_store() {
    const sandbox = sinon.createSandbox();
    sandbox.stub(MemoriesManager, "enrichExistingMemory").resolves();
    const searchStub = sandbox.stub(MemoriesManager, "getRelevantMemories");
    await clearMemories();
    let memoryId;
    try {
      const { toolResult: addResult } = await addMemoryAction(
        {
          memorySummary: "Enjoys hiking on weekends (lifecycle test)",
          containsPersonallyIdentifiableInfo: false,
        },
        makeConversation()
      );
      Assert.ok(
        addResult.includes("Enjoys hiking on weekends (lifecycle test)"),
        "add reports the saved summary"
      );
      let stored = await MemoriesManager.getAllMemories();
      const created = stored.find(
        m => m.memory_summary === "Enjoys hiking on weekends (lifecycle test)"
      );
      Assert.ok(created, "the memory now exists in the real store");
      memoryId = created.id;

      searchStub.resolves([created]);
      const { toolResult: updateResult } = await updateMemoryAction(
        {
          memoryQuery: "hiking on weekends",
          newMemorySummary: "Enjoys trail running on weekends (lifecycle test)",
        },
        makeConversation()
      );
      Assert.equal(
        updateResult.newMemorySummary,
        "Enjoys trail running on weekends (lifecycle test)",
        "update reports the new summary"
      );
      const updatedId = makeMemoryId({
        memory_summary: "Enjoys trail running on weekends (lifecycle test)",
      });
      stored = await MemoriesManager.getAllMemories();
      Assert.ok(
        stored.some(
          m =>
            m.id === updatedId &&
            m.memory_summary ===
              "Enjoys trail running on weekends (lifecycle test)"
        ),
        "the store reflects the updated summary"
      );
      Assert.ok(
        stored.every(m => m.id !== memoryId),
        "The original is soft-deleted"
      );
      memoryId = updatedId;

      searchStub.resolves([
        {
          id: memoryId,
          memory_summary: "Enjoys trail running on weekends (lifecycle test)",
        },
      ]);
      await deleteMemoryAction(
        { memoryQuery: "trail running" },
        makeConversation()
      );
      stored = await MemoriesManager.getAllMemories();
      Assert.ok(
        !stored.some(m => m.id === memoryId),
        "the memory no longer appears in the default (non-deleted) store view"
      );
      const withDeleted = await MemoriesManager.getAllMemories({
        includeSoftDeleted: true,
      });
      Assert.ok(
        withDeleted.some(m => m.id === memoryId && m.is_deleted),
        "the memory still exists but is marked deleted (soft delete, not purged)"
      );
    } finally {
      await clearMemories();
      sandbox.restore();
    }
  }
);
