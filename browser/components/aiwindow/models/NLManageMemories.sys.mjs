/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

/**
 * @import { ChatConversation } from "moz-src:///browser/components/aiwindow/ui/modules/ChatConversation.sys.mjs"
 */
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const MEMORIES_CONSTANTS_URI =
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesConstants.sys.mjs";
const MEMORY_STORE_URI =
  "moz-src:///browser/components/aiwindow/models/memories/MemoryStore.sys.mjs";
export const MEMORY_CARD_TYPE = "ai-memory-card";

const lazy = XPCOMUtils.declareLazy({
  MESSAGE_ROLE:
    "moz-src:///browser/components/aiwindow/models/Conversation.sys.mjs",
  CONVERSATION_USER_REQUEST: MEMORIES_CONSTANTS_URI,
  MAX_MEMORY_SUMMARY_LENGTH: MEMORIES_CONSTANTS_URI,
  MemoryStore: MEMORY_STORE_URI,
  makeMemoryId: MEMORY_STORE_URI,
  MemoriesManager:
    "moz-src:///browser/components/aiwindow/models/memories/MemoriesManager.sys.mjs",
  SensitiveInfoDetector:
    "moz-src:///browser/components/aiwindow/models/memories/SensitiveInfoDetector.sys.mjs",
  sensitiveInfoDetector: () => new lazy.SensitiveInfoDetector(),
  console: () =>
    console.createInstance({
      logModule: "Conversation",
      maxLogLevelPref: "browser.smartwindow.conversation.logLevel",
    }),
});

/**
 * @typedef {object} AddMemoryResult
 * @property {string|object} toolResult - Returned to the model.
 * @property {object|null} uiData - Card payload for a saved memory or confirmation.
 * @property {null} retrievedMemories - Add never retrieves memories for evaluation.
 */

/**
 * Saves a memory the user explicitly asked to be remembered.
 *
 * @param {object} params - Parameters supplied by the memory tool.
 * @param {string} params.memorySummary - Proposed summary.
 * @param {boolean} params.containsPersonallyIdentifiableInfo - Model-inferred PII flag.
 * @param {ChatConversation} conversation
 * @returns {Promise<AddMemoryResult>}
 */
export async function addMemory(
  { memorySummary, containsPersonallyIdentifiableInfo },
  conversation
) {
  const { id: conversationId, messages } = conversation;
  const userMessage = messages.findLast(
    entry => entry.role === lazy.MESSAGE_ROLE.USER
  );
  const { summary, reason } = containsPersonallyIdentifiableInfo
    ? { reason: "sensitive" }
    : checkSummary(memorySummary, userMessage?.content?.body ?? "");
  if (reason) {
    const message =
      reason === "empty"
        ? "Memory summary is empty."
        : "Memory contains personally identifiable information.";
    return failedSave(`Error: Failed to save memory: ${message}`);
  }

  if (conversation.securityProperties.untrustedInput) {
    return {
      toolResult: {
        description:
          "Saving this memory requires user confirmation because the conversation contains untrusted content.",
        pending: true,
      },
      uiData: {
        uiType: MEMORY_CARD_TYPE,
        properties: { summary, state: "pending" },
      },
      retrievedMemories: null,
    };
  }

  return saveMemory(summary, conversationId);
}

/**
 * Persists a validated summary after the tool's policy check or user approval.
 *
 * @param {string} summary - Validated memory summary from the parent.
 * @param {string} conversationId - Source conversation.
 * @returns {Promise<AddMemoryResult>}
 */
export async function saveMemory(summary, conversationId) {
  const id = lazy.makeMemoryId({ memory_summary: summary });
  const memory = await lazy.MemoryStore.addMemory(
    {
      id,
      memory_summary: summary,
      reasoning: "User requested.",
      source_ids: {
        history_source_ids: [],
        conversation_source_ids: conversationId ? [conversationId] : [],
      },
      sources: [lazy.CONVERSATION_USER_REQUEST],
    },
    { createOnly: true }
  );
  if (!memory) {
    return failedSave(
      "Error: Failed to save memory: Memory ID already exists."
    );
  }

  enrichMemory(id, memory.memory_summary);

  lazy.console.log("[Tool] addMemory", memory);
  // Echoes the summary the user just provided, not stored content retrieved
  // from the store, so this stays non-private.
  return {
    toolResult: `Memory saved: "${memory.memory_summary}"`,
    uiData: {
      uiType: MEMORY_CARD_TYPE,
      properties: {
        memoryId: id,
        summary: memory.memory_summary,
        state: "saved",
      },
    },
    retrievedMemories: null,
  };
}

/**
 * @param {string} toolResult - Error to return to the model.
 * @returns {AddMemoryResult}
 */
function failedSave(toolResult) {
  return {
    toolResult,
    uiData: null,
    retrievedMemories: null,
  };
}

/**
 * @param {*} memorySummary - Proposed summary.
 * @param {string} [message] - User message that requested the save.
 * @returns {{summary: string} | {reason: "empty" | "sensitive"}}
 */
function checkSummary(memorySummary, message = "") {
  if (typeof memorySummary !== "string" || !memorySummary.trim()) {
    return { reason: "empty" };
  }

  // Bound stored summaries independently of the tool schema.
  const summary = memorySummary.trim().slice(0, lazy.MAX_MEMORY_SUMMARY_LENGTH);
  const detector = lazy.sensitiveInfoDetector;
  if (
    detector.containsSensitiveInfo(summary) ||
    detector.containsSensitiveInfo(message)
  ) {
    return { reason: "sensitive" };
  }
  return { summary };
}

/**
 * @param {string} id - ID of the saved record.
 * @param {string} summary - Summary to classify.
 */
function enrichMemory(id, summary) {
  lazy.MemoriesManager.enrichExistingMemory(
    id,
    summary,
    memory => !memory.is_deleted && memory.memory_summary === summary
  ).catch(e => lazy.console.error("[Tool] addMemory classify failed", e));
}

/**
 * @param {string} id - ID of the saved record.
 * @param {*} memorySummary - Proposed summary from the card.
 * @returns {Promise<{summary: string} | {reason: string}>}
 */
export async function editMemory(id, memorySummary) {
  const checked = checkSummary(memorySummary);
  if (checked.reason) {
    return checked;
  }

  const memory = await lazy.MemoryStore.updateMemory(
    id,
    { memory_summary: checked.summary },
    record => !record.is_deleted
  );
  if (!memory) {
    return { reason: "Memory unavailable" };
  }
  enrichMemory(id, checked.summary);
  return { summary: memory.memory_summary };
}

/**
 * @param {string} id - ID of the saved record.
 * @returns {Promise<boolean>} Whether the active record was soft-deleted.
 */
export async function undoSavedMemory(id) {
  const removed = await lazy.MemoryStore.softDeleteMemory(
    id,
    record => !record.is_deleted
  );
  return !!removed;
}
