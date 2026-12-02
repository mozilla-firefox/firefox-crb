/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

do_get_profile();

const { TOOLS, toolsConfig, ADD_MEMORY } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Tools.sys.mjs"
);

const { addMemoryAction, AddMemoryAction } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/NLManageMemories.sys.mjs"
);

const { MemoriesManager } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesManager.sys.mjs"
);

const { MemoryStore } = ChromeUtils.importESModule(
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

add_task(function test_memory_tools_registered_in_TOOLS_array() {
  for (const name of [ADD_MEMORY]) {
    Assert.ok(TOOLS.includes(name), `${name} is in the TOOLS array`);
  }
});

add_task(function test_memory_tools_have_toolsConfig_entries() {
  const expectedRequiredParams = {
    [ADD_MEMORY]: ["memorySummary", "containsPersonallyIdentifiableInfo"],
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
