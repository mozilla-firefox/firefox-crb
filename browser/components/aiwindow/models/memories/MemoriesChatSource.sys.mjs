/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * This module handles the user message extraction from chat store
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";
import {
  ChatStore,
  MESSAGE_ROLE,
} from "moz-src:///browser/components/aiwindow/ui/modules/ChatStore.sys.mjs";
import { BlockListManager } from "chrome://global/content/ml/Utils.sys.mjs";
import { SensitiveInfoDetector } from "moz-src:///browser/components/aiwindow/models/memories/SensitiveInfoDetector.sys.mjs";
import { TOOL_RESULTS_SUBQUERY } from "moz-src:///browser/components/aiwindow/ui/modules/ChatSql.sys.mjs";
import { parseJSONOrNull } from "moz-src:///browser/components/aiwindow/ui/modules/ChatUtils.sys.mjs";
import {
  CONVERSATION_STATUS,
  TOOL_RESULT_TYPE,
} from "moz-src:///browser/components/aiwindow/ui/modules/AIWindowConstants.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  isAllowedURLProtocol:
    "moz-src:///browser/components/aiwindow/models/SecurityProperties.sys.mjs",
  getMarkdownLinks:
    "moz-src:///browser/components/aiwindow/models/ChatUtils.sys.mjs",
});

/** @typedef {import("./MemoriesConstants.sys.mjs").MemoriesGenerationRunStats} MemoriesGenerationRunStats */
/** @typedef {import("moz-src:///browser/components/aiwindow/ui/modules/ChatMessage.sys.mjs").ChatMessage} ChatMessage */
/** @typedef {import("./MemoriesSessions.sys.mjs").ActivityRecord} ActivityRecord */

// Chat fetch defaults
const DEFAULT_MAX_RESULTS = 50;
const DEFAULT_HALF_LIFE_DAYS = 7;
export const MESSAGE_LENGTH_THRESHOLD = 1000;
const MS_PER_SEC = 1_000;
const SEC_PER_MIN = 60;
const MINS_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

let _mgr = BlockListManager.initializeFromDefault({ language: "en" });
let _sensitiveInfoDetector = new SensitiveInfoDetector();

/**
 * Fetch recent user chat messages from the ChatStore and compute a freshness
 * score for each one.
 *
 * Messages are fetched between `startTime` and "now" (Date.now()) and limited
 * to the most recent `maxResults` entries. A per-message `freshness_score`
 * in [0, 1] is computed using an exponential half-life decay over age in days.
 *
 * @param {number} [startTime=0]
 *        Inclusive start time in milliseconds since Unix epoch.
 * @param {number} [maxResults=DEFAULT_MAX_RESULTS]
 *        Maximum number of most recent messages to return.
 * @param {number} [halfLifeDays=DEFAULT_HALF_LIFE_DAYS]
 *        Half-life in days for the freshness decay function.
 * @param {MemoriesGenerationRunStats} [stats]
 *        Stats object to record telemetry information
 * @returns {Promise<Array<{
 *   createdDate: number,
 *   role: string,
 *   content: any,
 *   pageUrl: string | null,
 *   convId: string | null,
 *   freshness_score: number
 * }>>}
 *        Promise resolving to an array of mapped chat message objects.
 */
export async function getRecentChats(
  startTime = 0,
  maxResults = DEFAULT_MAX_RESULTS,
  halfLifeDays = DEFAULT_HALF_LIFE_DAYS,
  stats
) {
  // Underlying Chatstore uses Date type but MemoriesStore maintains in TS
  const startDate = new Date(startTime);
  const endDate = new Date();
  const messages = await ChatStore.findMessagesByDate(
    startDate,
    endDate,
    MESSAGE_ROLE.USER,
    maxResults
  );

  const filtered = messages.filter(
    msg => !getChatPrivacyExclusion(msg.content?.body)
  );

  if (stats) {
    stats.chat_messages_pulled = messages.length;
    stats.chat_messages_kept = filtered.length;
  }

  const chatMessages = filtered.map(msg => {
    const createdDate = msg.createdDate;
    const freshness_score = computeFreshnessScore(createdDate, halfLifeDays);
    let content = msg.content?.body ?? null;
    if (content && content.length > MESSAGE_LENGTH_THRESHOLD) {
      content = content.substring(0, MESSAGE_LENGTH_THRESHOLD);
    }
    return {
      createdDate,
      role: msg.role,
      content,
      pageUrl: msg.pageUrl,
      convId: msg.convId ?? null,
      freshness_score,
    };
  });

  return chatMessages;
}

/**
 * @param {string} body The complete message before prompt truncation.
 * @returns {?string} The privacy exclusion reason, if any.
 */
export function getChatPrivacyExclusion(body) {
  if (!body || typeof body !== "string") {
    return null;
  }
  if (_mgr.matchAtWordBoundary({ text: body.toLowerCase() })) {
    return "blocklist";
  }
  if (
    _sensitiveInfoDetector.containsSensitiveInfo(body) ||
    _sensitiveInfoDetector.containsSensitiveKeywords(body)
  ) {
    return "sensitive";
  }
  return null;
}

/**
 * Compute a freshness score for a message based on its age, using an
 * exponential decay with a configurable half-life.
 *
 * The score is:
 *   -> 1.0 for messages with ageDays <= 0 (now or in the future)
 *   -> exp(-ln(2) * (ageDays / halfLifeDays)) for older messages,
 *   clamped into the [0, 1] range.
 *
 * @param {number|Date} createdDate
 *        Message creation time, either as a millisecond timestamp or a Date.
 * @param {number} [halfLifeDays=DEFAULT_HALF_LIFE_DAYS]
 *        Half-life in days; larger values decay more slowly.
 * @returns {number}
 *          Freshness score in the range [0, 1].
 */
export function computeFreshnessScore(
  createdDate,
  halfLifeDays = DEFAULT_HALF_LIFE_DAYS
) {
  const now = Date.now();
  const createdMs =
    typeof createdDate === "number" ? createdDate : createdDate.getTime();
  const ageMs = now - createdMs;
  const ageDays =
    ageMs / (MS_PER_SEC * SEC_PER_MIN * MINS_PER_HOUR * HOURS_PER_DAY);
  if (ageDays <= 0) {
    return 1;
  }
  const raw = Math.exp(-Math.LN2 * (ageDays / halfLifeDays));
  return Math.max(0, Math.min(1, raw));
}

export function _setBlockListManagerForTesting(mgr) {
  _mgr = mgr;
}

/**
 * Return historical chats by id
 *
 * @param {Array<string>} conversationIds - Array of conversation IDs to fetch.
 * @returns {Promise<Array<ChatConversation>>} Array of ChatConversation objects
 */
export async function getConversationsById(conversationIds) {
  const conversations = await Promise.all(
    conversationIds.map(id => ChatStore.findConversationById(id))
  );
  return conversations.filter(Boolean);
}

/**
 * Convenience function to extract conversation source IDs from a memory object.
 *
 * @param {object} memory
 * @returns {Array<string>} Array of conversation source IDs, or empty array if not present.
 */
export function getConversationSourceIdsFromMemory(memory) {
  return memory.source_ids?.conversation_source_ids ?? [];
}

/**
 * A ChatMessage projection. anchorMs is the creation time in epoch
 * milliseconds and pageURL is the stored page URL string.
 *
 * @typedef {Pick<ChatMessage, "id" | "convId" | "role" | "ordinal" | "parentMessageId" | "turnIndex" | "content" | "citations"> & {anchorMs: number, pageURL: ?string}} Message
 */

/**
 * A user message in the window. pageURL is the normalized HTTP(S) URL and
 * text is the full message text.
 *
 * @typedef {ActivityRecord & {convId: string, pageURL: ?string, text: string}} ChatActivityUserMessage
 */

/**
 * @typedef {object} ChatEvidence
 * @property {string} url The normalized HTTP(S) URL.
 * @property {string} source Where the URL came from: "context-mention",
 *   "user-link", "response-link" or "citation".
 * @property {number} timestampMs The creation time of the source message.
 * @property {string} convId The ID of the conversation that has the source
 *   message.
 * @property {string} sourceMessageId The ID of the message that has the URL.
 * @property {string} ownerMessageId The ID of the user message in the window
 *   that owns the URL.
 * @property {string} direction The direction in time in which the URL can
 *   link to a page visit: "forward" or "either".
 */

/**
 * Selects the conversations that have an active user message in the window,
 * then gets the active user and assistant messages of these conversations.
 *
 * A conversation is eligible when it is not deleted and has at least one
 * active-branch user message with cutoffMs <= created_date < endMs. For each
 * eligible conversation, the result includes all active-branch user and
 * assistant messages created before endMs, also messages before cutoffMs.
 * Callers use these earlier messages to find the user message that owns an
 * assistant message.
 *
 * @param {number} cutoffMs Inclusive window start in epoch milliseconds.
 * @param {number} endMs Exclusive window end in epoch milliseconds.
 * @returns {Promise<Message[]>} The messages, sorted by creation time
 *   and then by message ID.
 */
export async function getMessagesFromEligibleConversations(cutoffMs, endMs) {
  await ChatStore.ensureDatabase();
  const rows = await ChatStore.connection.executeCached(
    `WITH eligible AS (
       SELECT DISTINCT m.conv_id
       FROM message m JOIN conversation c ON c.conv_id = m.conv_id
       WHERE m.role = :user AND m.is_active_branch = 1 AND c.status != :deleted
         AND m.created_date >= :cutoffMs AND m.created_date < :endMs
     )
     SELECT message_id, message.conv_id, message.created_date, role, ordinal,
            parent_message_id, turn_index, message.page_url,
            json(content_jsonb) AS content, ${TOOL_RESULTS_SUBQUERY}
     FROM message JOIN eligible USING (conv_id)
     WHERE is_active_branch = 1 AND role IN (:user, :assistant)
       AND message.created_date < :endMs
     ORDER BY message.created_date, message.message_id`,
    {
      cutoffMs,
      endMs,
      user: MESSAGE_ROLE.USER,
      assistant: MESSAGE_ROLE.ASSISTANT,
      deleted: CONVERSATION_STATUS.DELETED,
    }
  );
  return rows.map(row => {
    const results = parseJSONOrNull(row.getResultByName("tool_results")) ?? {};
    return {
      id: row.getResultByName("message_id"),
      convId: row.getResultByName("conv_id"),
      anchorMs: Number(row.getResultByName("created_date")),
      role: row.getResultByName("role"),
      ordinal: row.getResultByName("ordinal"),
      parentMessageId: row.getResultByName("parent_message_id"),
      turnIndex: row.getResultByName("turn_index"),
      pageURL: row.getResultByName("page_url") || null,
      content: parseJSONOrNull(row.getResultByName("content")),
      citations: results[TOOL_RESULT_TYPE.CITATIONS] ?? [],
    };
  });
}

/**
 * @param {?string} url A stored URL or a link from message text.
 * @returns {?string} The HTTP(S) URL without its fragment.
 */
function normalizeURL(url) {
  if (!url || !lazy.isAllowedURLProtocol(url)) {
    return null;
  }
  const page = new URL(url);
  page.hash = "";
  return page.href;
}

/**
 * Finds the user message that caused an assistant message.
 *
 * First, follows parentMessageId links back from the assistant message until
 * it finds a user message. It stops if a parent is not earlier in the
 * conversation or is in a different turn. If this does not find a user
 * message, it uses the only earlier user message in the same turn. If the
 * turn has zero or more than one earlier user message, there is no owner.
 *
 * @param {Message} message The assistant message.
 * @param {Map<string, Message>} byId The messages of the conversation,
 *   by message ID.
 * @param {Map<?number, Message[]>} usersByTurn The user messages of
 *   the conversation, by turnIndex.
 * @returns {?Message} The user message that owns `message`, or null.
 */
function findAssistantOwner(message, byId, usersByTurn) {
  let child = message;
  let parent = byId.get(child.parentMessageId);
  while (parent && parent.ordinal < child.ordinal) {
    if (message.turnIndex != null && parent.turnIndex !== message.turnIndex) {
      return null;
    }
    if (parent.role === MESSAGE_ROLE.USER) {
      return parent;
    }
    child = parent;
    parent = byId.get(child.parentMessageId);
  }
  const candidates =
    message.turnIndex == null
      ? []
      : (usersByTurn
          .get(message.turnIndex)
          ?.filter(user => user.ordinal < message.ordinal) ?? []);
  return candidates.length === 1 ? candidates[0] : null;
}

/**
 * Reads the chat activity in a window for memory generation.
 *
 * Gets the messages from getMessagesFromEligibleConversations, then:
 * - Keeps each user message in the window as a ChatActivityUserMessage.
 * - Collects the URLs of each message in the window that has an owner (see
 *   findAssistantOwner) as ChatEvidence: context mentions and markdown links
 *   of user messages, markdown links of assistant messages, and the
 *   citations of both.
 *
 * @param {number} cutoffMs Inclusive window start in epoch milliseconds.
 * @param {number} endMs Exclusive window end in epoch milliseconds.
 * @returns {Promise<{
 *   userMessages: ChatActivityUserMessage[],
 *   chatEvidence: ChatEvidence[],
 * }>} userMessages is sorted by anchorMs and then by id.
 */
export async function readChatActivity(cutoffMs, endMs) {
  const messages = await getMessagesFromEligibleConversations(cutoffMs, endMs);
  const userMessages = [];
  const chatEvidence = [];
  const messagesByConversation = Map.groupBy(
    messages,
    message => message.convId
  );
  for (const [convId, conversation] of messagesByConversation) {
    const byId = new Map(conversation.map(message => [message.id, message]));
    const usersByTurn = Map.groupBy(
      conversation.filter(message => message.role === MESSAGE_ROLE.USER),
      message => message.turnIndex
    );
    for (const message of conversation) {
      const { id, anchorMs, role, content, citations } = message;
      const isUser = role === MESSAGE_ROLE.USER;
      const owner = isUser
        ? message
        : findAssistantOwner(message, byId, usersByTurn);
      if (anchorMs < cutoffMs || !(owner?.anchorMs >= cutoffMs)) {
        continue;
      }
      const body = typeof content?.body === "string" ? content.body : "";
      const links = [...lazy.getMarkdownLinks(body)];

      if (isUser) {
        userMessages.push({
          id,
          convId,
          anchorMs,
          pageURL: normalizeURL(message.pageURL),
          text: body,
        });
      }

      const mentions =
        isUser && Array.isArray(content?.contextMentions)
          ? content.contextMentions
              .filter(mention => !mention.historyDeleted)
              .map(mention => mention.url)
          : [];
      const sources = isUser
        ? [
            { source: "context-mention", urls: mentions, direction: "either" },
            { source: "user-link", urls: links, direction: "either" },
          ]
        : [{ source: "response-link", urls: links, direction: "forward" }];
      sources.push({
        source: "citation",
        urls: citations.map(record => record.url),
        direction: "forward",
      });
      for (const { source, urls, direction } of sources) {
        for (const url of new Set(urls.map(normalizeURL).filter(Boolean))) {
          chatEvidence.push({
            url,
            source,
            timestampMs: anchorMs,
            convId,
            sourceMessageId: id,
            ownerMessageId: owner.id,
            direction,
          });
        }
      }
    }
  }
  userMessages.sort(
    (a, b) => a.anchorMs - b.anchorMs || (a.id < b.id ? -1 : 1)
  );
  return { userMessages, chatEvidence };
}
