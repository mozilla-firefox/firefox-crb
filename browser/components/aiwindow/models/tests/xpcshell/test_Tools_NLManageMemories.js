/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

do_get_profile();

const { TOOLS, toolsConfig, ADD_MEMORY } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Tools.sys.mjs"
);

const { addMemory, editMemory, undoSavedMemory, MEMORY_CARD_TYPE } =
  ChromeUtils.importESModule(
    "moz-src:///browser/components/aiwindow/models/NLManageMemories.sys.mjs"
  );

const { MemoriesManager } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesManager.sys.mjs"
);

const { MemoryStore, makeMemoryId } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoryStore.sys.mjs"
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

add_task(async function test_addMemory_happy_path_full_outcome_shape() {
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

    const { toolResult, uiData, retrievedMemories } = await addMemory(
      {
        memorySummary: "Prefers Walmart for shopping",
        containsPersonallyIdentifiableInfo: false,
      },
      conversation
    );

    const stored = await MemoriesManager.getAllMemories();
    Assert.equal(stored.length, 1, "one memory is now in the store");
    Assert.deepEqual(uiData, {
      uiType: MEMORY_CARD_TYPE,
      properties: {
        memoryId: stored[0].id,
        summary: stored[0].memory_summary,
        state: "saved",
      },
    });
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

add_task(async function test_addMemory_blocks_occupied_id() {
  const sandbox = sinon.createSandbox();
  const enrich = sandbox
    .stub(MemoriesManager, "enrichExistingMemory")
    .resolves();
  const memorySummary = "Likes tea";
  const id = makeMemoryId({ memory_summary: memorySummary });
  try {
    const existing = await MemoryStore.addMemory({
      id,
      memory_summary: "Likes coffee",
    });
    const params = { memorySummary, containsPersonallyIdentifiableInfo: false };
    for (const deleted of [false, true]) {
      if (deleted) {
        await MemoryStore.softDeleteMemory(id);
      }
      const before = structuredClone(existing);
      const { toolResult, uiData } = await addMemory(
        params,
        makeConversation()
      );
      Assert.ok(toolResult.includes("Memory ID already exists"), toolResult);
      Assert.equal(uiData, null, "the conflict has no card");
      Assert.deepEqual(
        existing,
        before,
        "the conflict leaves the record intact"
      );
    }
    Assert.ok(enrich.notCalled, "the existing memory is not enriched");
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(async function test_addMemory_concurrent_saves() {
  const sandbox = sinon.createSandbox();
  const enrich = sandbox
    .stub(MemoriesManager, "enrichExistingMemory")
    .resolves();
  const memorySummary = "Likes tea";
  try {
    await MemoryStore.addMemory({
      id: "other-id",
      memory_summary: memorySummary,
    });
    const params = { memorySummary, containsPersonallyIdentifiableInfo: false };
    const results = await Promise.all([
      addMemory(params, makeConversation()),
      addMemory(params, makeConversation()),
    ]);
    Assert.equal(results.filter(result => result.uiData).length, 1);
    const conflict = results.find(result => !result.uiData);
    Assert.ok(conflict.toolResult.includes("Memory ID already exists"));
    const memories = await MemoryStore.getMemories();
    Assert.deepEqual(
      memories.map(memory => memory.id).sort(),
      [makeMemoryId({ memory_summary: memorySummary }), "other-id"].sort(),
      "the summary under a different ID did not block the first save"
    );
    Assert.ok(enrich.calledOnce, "only the successful save enriches a memory");
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(async function test_addMemory_blocks_pii() {
  // Case one: model flags PII
  try {
    const { toolResult } = await addMemory(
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
    const { toolResult } = await addMemory(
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
    const { toolResult } = await addMemory(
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

add_task(
  async function test_addMemory_requests_confirmation_for_untrusted_input() {
    try {
      const { toolResult, uiData } = await addMemory(
        {
          memorySummary: "Prepares meals for the week each weekend",
          containsPersonallyIdentifiableInfo: false,
        },
        makeConversation({ untrustedInput: true })
      );
      Assert.ok(
        toolResult.pending,
        "The tool call is pending user confirmation"
      );
      Assert.deepEqual(uiData, {
        uiType: MEMORY_CARD_TYPE,
        properties: {
          summary: "Prepares meals for the week each weekend",
          state: "pending",
        },
      });
      Assert.deepEqual(
        await MemoriesManager.getAllMemories({ includeSoftDeleted: true }),
        [],
        "nothing should be written to the store when untrustedInput is set"
      );
    } finally {
      await clearMemories();
    }
  }
);

add_task(async function test_addMemory_blocks_empty_summary() {
  for (const memorySummary of ["", "   "]) {
    try {
      const { toolResult } = await addMemory(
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

add_task(async function test_addMemory_truncates_long_summary() {
  const sandbox = sinon.createSandbox();
  sandbox.stub(MemoriesManager, "enrichExistingMemory").resolves();
  try {
    await addMemory(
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

add_task(async function test_addMemory_edit_then_undo() {
  const sandbox = sinon.createSandbox();
  const enrich = sandbox
    .stub(MemoriesManager, "enrichExistingMemory")
    .resolves();
  try {
    const { uiData } = await addMemory(
      { memorySummary: "Likes tea", containsPersonallyIdentifiableInfo: false },
      makeConversation()
    );
    const { memoryId } = uiData.properties;
    const [original] = await MemoryStore.getMemories();
    const { updated_at } = original;

    Assert.deepEqual(await editMemory(memoryId, "   "), {
      reason: "empty",
    });
    Assert.deepEqual(await editMemory(memoryId, "SSN is 123-45-6789"), {
      reason: "sensitive",
    });
    Assert.equal(original.memory_summary, "Likes tea");

    Assert.deepEqual(await editMemory(memoryId, "  Likes green tea "), {
      summary: "Likes green tea",
    });
    const [edited] = await MemoryStore.getMemories();
    Assert.equal(edited.id, memoryId, "the ID is preserved");
    Assert.equal(
      edited.updated_at,
      updated_at,
      "the maintenance clock is preserved"
    );
    Assert.equal(edited.memory_summary, "Likes green tea");
    Assert.ok(enrich.secondCall.calledWith(memoryId, "Likes green tea"));
    Assert.ok(
      !enrich.firstCall.args[2](edited),
      "outdated classification is ignored"
    );

    Assert.ok(await undoSavedMemory(memoryId));
    Assert.deepEqual(await MemoryStore.getMemories(), []);
    const [deleted] = await MemoryStore.getMemories({
      includeSoftDeleted: true,
    });
    Assert.equal(deleted.id, memoryId);
    Assert.ok(deleted.is_deleted, "undo soft-deletes the edited record");
    Assert.ok(!(await undoSavedMemory(memoryId)));
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});

add_task(async function test_addMemory_rejects_missing_records() {
  const sandbox = sinon.createSandbox();
  sandbox.stub(MemoriesManager, "enrichExistingMemory").resolves();
  try {
    const { uiData } = await addMemory(
      {
        memorySummary: "Likes tea",
        containsPersonallyIdentifiableInfo: false,
      },
      makeConversation()
    );
    const { memoryId } = uiData.properties;
    await MemoryStore.hardDeleteMemory(memoryId);

    Assert.deepEqual(await editMemory(memoryId, "Likes coffee"), {
      reason: "Memory unavailable",
    });
    Assert.ok(!(await undoSavedMemory(memoryId)));
  } finally {
    await clearMemories();
    sandbox.restore();
  }
});
