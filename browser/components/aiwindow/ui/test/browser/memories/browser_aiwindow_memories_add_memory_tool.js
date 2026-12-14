/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { MockMemoriesRetrieval } = ChromeUtils.importESModule(
  "resource://testing-common/AIWindowTestUtils.sys.mjs"
);
const { ADD_MEMORY } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Tools.sys.mjs"
);
const { addMemory, editMemory, undoSavedMemory, MEMORY_CARD_TYPE } =
  ChromeUtils.importESModule(
    "moz-src:///browser/components/aiwindow/models/ManageMemoriesTools.sys.mjs"
  );
const { CONVERSATION_USER_REQUEST, MAX_MEMORY_SUMMARY_LENGTH } =
  ChromeUtils.importESModule(
    "moz-src:///browser/components/aiwindow/models/memories/MemoriesConstants.sys.mjs"
  );

let gMemoriesRetrieval;

add_setup(async function install_mock_memories_retrieval() {
  gMemoriesRetrieval = new MockMemoriesRetrieval();
  registerCleanupFunction(() => gMemoriesRetrieval.cleanupMocks());
});

describe("add_memory from a full-page chat", () => {
  const page = useSharedAIWindow({ engine: true });
  const classify = useMemoryClassification();

  it("saves the requested memory and returns a saved result", async () => {
    const { conversation, request, toolResult } = await requestAddMemory(
      page,
      "Remember that I shop at Walmart",
      "Shops at Walmart"
    );

    Assert.deepEqual(
      request.tools.find(tool => tool.function.name === ADD_MEMORY)?.function
        .parameters.required,
      ["memorySummary", "containsPersonallyIdentifiableInfo"],
      "Chat request lists add_memory with its required parameters"
    );
    Assert.equal(
      toolResult,
      'Memory saved: "Shops at Walmart"',
      "Tool returned a saved result"
    );
    const memories = await MemoryStore.getMemories();
    Assert.equal(memories.length, 1, "One memory is stored");
    Assert.equal(
      memories[0].memory_summary,
      "Shops at Walmart",
      "The stored memory has the requested summary"
    );
    Assert.deepEqual(
      memories[0].sources,
      [CONVERSATION_USER_REQUEST],
      "The stored memory is marked as a user request"
    );
    Assert.deepEqual(
      memories[0].source_ids,
      { history_source_ids: [], conversation_source_ids: [conversation.id] },
      "The stored memory records the conversation it was saved from"
    );
    Assert.ok(
      classify.stub.calledOnceWith("Shops at Walmart"),
      "The saved summary is classified"
    );
    Assert.ok(
      !conversation.securityProperties.privateData,
      "Echoing the user's own summary does not mark the conversation private"
    );
  });

  it("refuses to save when the user's message looks like personal information", async () => {
    const { toolResult } = await requestAddMemory(
      page,
      "Remember my card 4111 1111 1111 1111",
      "Has a credit card"
    );

    Assert.equal(
      toolResult,
      "Error: Failed to save memory: Memory contains personally identifiable information.",
      "Tool returned a personal information error"
    );
    Assert.deepEqual(
      await MemoryStore.getMemories({ includeSoftDeleted: true }),
      [],
      "Nothing is stored"
    );
  });
});

describe("the add_memory tool", () => {
  const classify = useMemoryClassification();

  it("refuses a summary the model flags as personal information", async () => {
    const { toolResult, uiData } = await addMemory(
      {
        memorySummary: "My social security number is 12345",
        containsPersonallyIdentifiableInfo: true,
      },
      conversationAsking("Remember my social security number")
    );

    Assert.equal(
      toolResult,
      "Error: Failed to save memory: Memory contains personally identifiable information.",
      "The tool reports that the summary has personal information"
    );
    Assert.equal(uiData, null, "No card is shown");
    Assert.deepEqual(
      await MemoryStore.getMemories({ includeSoftDeleted: true }),
      [],
      "Nothing is stored"
    );
  });

  it("refuses a summary that looks like personal information", async () => {
    const { toolResult } = await addMemory(
      {
        memorySummary: "My social security number is 123-45-6789",
        containsPersonallyIdentifiableInfo: false,
      },
      conversationAsking("Remember my social security number")
    );

    Assert.equal(
      toolResult,
      "Error: Failed to save memory: Memory contains personally identifiable information.",
      "The tool reports that the summary has personal information"
    );
    Assert.deepEqual(
      await MemoryStore.getMemories({ includeSoftDeleted: true }),
      [],
      "Nothing is stored"
    );
  });

  it("refuses an empty summary", async () => {
    const { toolResult } = await addMemory(
      { memorySummary: "", containsPersonallyIdentifiableInfo: false },
      conversationAsking("Remember this")
    );

    Assert.equal(
      toolResult,
      "Error: Failed to save memory: Memory summary is empty.",
      "The tool reports that the summary is empty"
    );
    Assert.deepEqual(
      await MemoryStore.getMemories({ includeSoftDeleted: true }),
      [],
      "Nothing is stored"
    );
  });

  it("refuses a summary of only whitespace", async () => {
    const { toolResult } = await addMemory(
      { memorySummary: "   ", containsPersonallyIdentifiableInfo: false },
      conversationAsking("Remember this")
    );

    Assert.equal(
      toolResult,
      "Error: Failed to save memory: Memory summary is empty.",
      "The tool reports that the summary is empty"
    );
    Assert.deepEqual(
      await MemoryStore.getMemories({ includeSoftDeleted: true }),
      [],
      "Nothing is stored"
    );
  });

  it("truncates a long summary", async () => {
    await addMemory(
      {
        memorySummary: "a".repeat(MAX_MEMORY_SUMMARY_LENGTH + 50),
        containsPersonallyIdentifiableInfo: false,
      },
      conversationAsking("Remember this")
    );

    const [memory] = await MemoryStore.getMemories();
    Assert.equal(
      memory?.memory_summary.length,
      MAX_MEMORY_SUMMARY_LENGTH,
      `The stored summary is truncated to ${MAX_MEMORY_SUMMARY_LENGTH} characters`
    );
  });

  it("asks for confirmation instead of saving when the conversation has untrusted input", async () => {
    const conversation = conversationAsking("Remember my weekend plans");
    conversation.securityProperties.setUntrustedInput();
    conversation.securityProperties.commit();

    const { toolResult, uiData } = await addMemory(
      {
        memorySummary: "Prepares meals for the week each weekend",
        containsPersonallyIdentifiableInfo: false,
      },
      conversation
    );

    Assert.ok(toolResult.pending, "The save waits for the user to confirm");
    Assert.deepEqual(
      uiData,
      {
        uiType: MEMORY_CARD_TYPE,
        properties: {
          summary: "Prepares meals for the week each weekend",
          state: "pending",
        },
      },
      "A pending card shows the summary to confirm"
    );
    Assert.deepEqual(
      await MemoryStore.getMemories({ includeSoftDeleted: true }),
      [],
      "Nothing is stored before the user confirms"
    );
  });

  it("shows a saved card for the stored memory", async () => {
    const { uiData } = await saveTea();

    const [memory] = await MemoryStore.getMemories();
    Assert.deepEqual(
      uiData,
      {
        uiType: MEMORY_CARD_TYPE,
        properties: {
          memoryId: memory?.id,
          summary: "Likes tea",
          state: "saved",
        },
      },
      "The card shows the stored memory"
    );
  });

  it("keeps one record when the same summary is saved again", async () => {
    const memoryId = await saveTea().then(r => r.uiData.properties.memoryId);

    const repeated = await saveTea();

    Assert.equal(
      repeated.uiData?.properties.memoryId,
      memoryId,
      "The repeated save shows the existing memory"
    );
    Assert.equal(
      (await MemoryStore.getMemories()).length,
      1,
      "Only one memory is stored"
    );
  });

  it("does not revive a deleted memory with the same summary", async () => {
    const memoryId = await saveTea().then(r => r.uiData.properties.memoryId);
    Assert.ok(
      await MemoryStore.softDeleteMemory(memoryId),
      "The memory is deleted"
    );
    await MemoryStore.addMemory({
      memory_summary: "Likes tea",
      is_deleted: false,
    });
    Assert.deepEqual(
      await MemoryStore.getMemories(),
      [],
      "The store does not revive the deleted memory"
    );

    const savedAgain = await saveTea();

    Assert.equal(savedAgain.uiData, null, "No card is shown");
    Assert.equal(
      savedAgain.toolResult,
      "Error: Failed to save memory: Memory unavailable.",
      "The tool reports that the memory is unavailable"
    );
    const memories = await MemoryStore.getMemories({
      includeSoftDeleted: true,
    });
    Assert.deepEqual(
      memories.map(({ id, is_deleted }) => ({ id, is_deleted })),
      [{ id: memoryId, is_deleted: true }],
      "Only the deleted memory is stored"
    );
  });

  it("saves the same summary again after undo", async () => {
    const memoryId = await saveTea().then(r => r.uiData.properties.memoryId);
    Assert.ok(await undoSavedMemory(memoryId), "Undo removes the memory");
    Assert.deepEqual(
      await MemoryStore.getMemories({ includeSoftDeleted: true }),
      [],
      "Undo leaves no record behind"
    );

    const savedAgain = await saveTea();

    Assert.equal(
      savedAgain.uiData?.properties.memoryId,
      memoryId,
      "The same summary is saved again"
    );
    Assert.equal(
      (await MemoryStore.getMemories()).length,
      1,
      "The saved memory is active"
    );
  });

  it("does not recreate an undone memory when classification finishes late", async () => {
    const classification = Promise.withResolvers();
    classify.stub.returns(classification.promise);
    const enrich = classify.sandbox.spy(
      MemoriesManager,
      "enrichExistingMemory"
    );
    const memoryId = await saveTea().then(r => r.uiData.properties.memoryId);
    Assert.ok(await undoSavedMemory(memoryId), "Undo removes the memory");

    classification.resolve({ categories: ["beverages"], intents: [] });
    await enrich.firstCall.returnValue;

    Assert.deepEqual(
      await MemoryStore.getMemories({ includeSoftDeleted: true }),
      [],
      "Classification does not recreate the undone memory"
    );
  });
});

describe("editing a saved memory", () => {
  const classify = useMemoryClassification();
  let memoryId;

  beforeEach(async () => {
    memoryId = await saveTea().then(r => r.uiData.properties.memoryId);
  });

  it("refuses an empty summary", async () => {
    const result = await editMemory(memoryId, "   ");

    Assert.deepEqual(result, { reason: "empty" }, "The edit is refused");
    Assert.equal(
      (await MemoryStore.getMemories())[0]?.memory_summary,
      "Likes tea",
      "The stored summary is unchanged"
    );
  });

  it("refuses a summary that looks like personal information", async () => {
    const result = await editMemory(memoryId, "SSN is 123-45-6789");

    Assert.deepEqual(result, { reason: "sensitive" }, "The edit is refused");
    Assert.equal(
      (await MemoryStore.getMemories())[0]?.memory_summary,
      "Likes tea",
      "The stored summary is unchanged"
    );
  });

  it("replaces the summary of the same memory", async () => {
    const [original] = await MemoryStore.getMemories();

    const result = await editMemory(memoryId, "  Likes green tea ");

    Assert.deepEqual(
      result,
      { summary: "Likes green tea" },
      "The edit returns the trimmed summary"
    );
    const [edited] = await MemoryStore.getMemories();
    Assert.equal(edited?.id, memoryId, "The memory keeps its ID");
    Assert.equal(
      edited?.memory_summary,
      "Likes green tea",
      "The stored summary is replaced"
    );
    Assert.equal(
      edited?.updated_at,
      original.updated_at,
      "The edit does not reset the maintenance clock"
    );
    Assert.ok(
      classify.stub.calledWith("Likes green tea"),
      "The edited summary is classified"
    );
  });

  it("removes an edited memory on undo", async () => {
    await editMemory(memoryId, "Likes green tea");

    const removed = await undoSavedMemory(memoryId);

    Assert.ok(removed, "Undo reports that the memory was removed");
    Assert.deepEqual(
      await MemoryStore.getMemories({ includeSoftDeleted: true }),
      [],
      "Undo leaves no record behind"
    );
  });

  it("refuses to edit or undo a memory that no longer exists", async () => {
    await MemoryStore.hardDeleteMemory(memoryId);

    const edited = await editMemory(memoryId, "Likes coffee");
    const undone = await undoSavedMemory(memoryId);

    Assert.deepEqual(
      edited,
      { reason: "Memory unavailable" },
      "The edit reports that the memory is unavailable"
    );
    Assert.ok(!undone, "Undo reports that nothing was removed");
    Assert.deepEqual(
      await MemoryStore.getMemories({ includeSoftDeleted: true }),
      [],
      "The edit does not recreate the memory"
    );
  });
});

/**
 * Stubs the memory classification model call for each test of the enclosing
 * `describe`, and empties the memory store after each test.
 *
 * @returns {{stub: ?sinon.SinonStub, sandbox: sinon.SinonSandbox}} The running
 *   test's `memoryClassifyMessage` stub, which resolves with no categories or
 *   intents, and the sandbox that restores it.
 */
function useMemoryClassification() {
  const sandbox = useSandbox();
  const classify = { stub: null, sandbox };
  beforeEach(() => {
    classify.stub = sandbox
      .stub(MemoriesManager, "memoryClassifyMessage")
      .resolves({ categories: [], intents: [] });
  });
  afterEach(() => gMemoriesRetrieval.clearMemories());
  return classify;
}

/**
 * @param {string} prompt - The user message that asks to save a memory.
 * @returns {ChatConversation}
 */
function conversationAsking(prompt) {
  const conversation = new ChatConversation({});
  conversation.addUserMessage(prompt);
  return conversation;
}

/**
 * Saves "Likes tea" through the add_memory tool.
 *
 * @returns {Promise<object>} The tool's result.
 */
function saveTea() {
  return addMemory(
    { memorySummary: "Likes tea", containsPersonallyIdentifiableInfo: false },
    conversationAsking("Remember that I like tea")
  );
}

/**
 * Sends `prompt` from the chat, answers it with an add_memory call for
 * `memorySummary`, and ends the turn once the tool result is sent back.
 *
 * @param {AIWindowTestPage} page
 * @param {string} prompt
 * @param {string} memorySummary
 * @returns {Promise<{conversation: ChatConversation, request: object, toolResult: string}>}
 *   The chat's conversation, the request that offered add_memory, and the
 *   result sent back to the model
 */
async function requestAddMemory(page, prompt, memorySummary) {
  await typeInSmartbar(page.browser, prompt);
  await submitSmartbar(page.browser);
  const conversation = getChatConversation(page.browser);
  const { request, respond } = await page.engine.captureRequest({
    purpose: "chat",
  });

  respond({
    text: "",
    tokens: null,
    isPrompt: false,
    toolCalls: [
      {
        id: "call_add_memory",
        function: {
          name: ADD_MEMORY,
          arguments: JSON.stringify({
            memorySummary,
            containsPersonallyIdentifiableInfo: false,
          }),
        },
      },
    ],
  });
  const followUp = await page.engine.captureRequest({ purpose: "chat" });
  followUp.respond("Done.");
  await waitForAssistantReply(page.browser);

  const toolMessage = conversation.messages.find(
    m => m.role === MESSAGE_ROLE.TOOL && m.content.name === ADD_MEMORY
  );
  return { conversation, request, toolResult: toolMessage?.content.body };
}
