/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { sanitizeUntrustedContent } from "../ChatUtils.sys.mjs";
import {
  getChatPrivacyExclusion,
  MESSAGE_LENGTH_THRESHOLD,
} from "./MemoriesChatSource.sys.mjs";
import {
  DEFAULT_PAGE_VIEWTIME,
  formatHistoryTitle,
  getHistoryPrivacyExclusion,
  historyTitle,
} from "./MemoriesHistorySource.sys.mjs";

/**
 * Cross-source sessionization for memory generation.
 *
 * `buildSessions` merges history visits, searches, and chat messages into a
 * single timestamped event stream and groups them into sessions by gap and
 * maximum session length. A downstream LLM step processes one session at a
 * time, so the model sees browsing context and chat context that occurred
 * together in time as one bundle.
 *
 * Browsing sources carry `url_hash` and chat sources carry `conv_id`, so a
 * memory can record `history_source_ids` and `conversation_source_ids`
 * separately and a revocation hook can match the right kind of ID when the
 * user deletes history or a conversation.
 *
 * This function is pure: it does not read prefs. Callers gate via
 * `MemoriesManager.shouldEnableMemoriesFromSchedulers` and pass `[]` for
 * any disabled source:
 *   - both enabled  → cross-source sessions
 *   - history only  → history-only sessions
 *   - chat only     → chat-only sessions, time-bucketed by message timestamp
 *   - neither       → caller short-circuits before calling
 *
 */

const MS_PER_SEC = 1_000;
const MICROS_PER_MS = 1_000;

const DEFAULT_GAP_SEC = 900;
const DEFAULT_MAX_SESSION_SEC = 7_200;

const KIND_VISIT = "visit";
const KIND_SEARCH = "search";
const KIND_CHAT = "chat";

const EDGE_MAX_GAP_MS = 900_000;

/**
 * Build per-session bundles from history rows and chat messages.
 *
 * A new session begins when either (a) the gap to the previous event
 * exceeds `gapSec`, or (b) the running session length exceeds
 * `maxSessionSec`. Visits, searches, and chat messages share the same
 * sessionization stream.
 *
 * @param {Array<object>} [history]
 *   Output of `getRecentHistory()`. Each row must carry `visitDateMicros`;
 *   may carry `urlHash`, `source` ("history"|"search"), `url`, `domain`,
 *   `title`, `frequencyPct`, `domainFrequencyPct`. Rows without a finite
 *   `visitDateMicros` are skipped.
 *
 * @param {Array<object>} [chats]
 *   Output of `getRecentChats()`. Each message must carry a finite
 *   `createdDate` (epoch ms number or Date) and a non-null `convId`;
 *   messages missing either are skipped. May carry `role`, `content`,
 *   `pageUrl`, `freshness_score`.
 *
 * @param {object} [opts]
 * @param {number} [opts.gapSec=900]
 *   Max allowed gap between consecutive events within one session, seconds.
 * @param {number} [opts.maxSessionSec=7200]
 *   Max total session length, seconds.
 *
 * @returns {Array<{
 *   session_id: number,
 *   session_start_ms: number,
 *   session_end_ms: number,
 *   visit_count: number,
 *   search_count: number,
 *   chat_count: number,
 *   total_view_time_ms: number,
 *   events: Array<{kind: string, timestampMs: number, row: object}>,
 *   chats: Array<object>,
 *   history_rows: Array<object>,
 *   history_source_ids: Array<string|number>,
 *   conversation_source_ids: Array<string>,
 *   domains: Array<string>,
 *   titles: Array<string>,
 *   search_queries: Array<string>,
 * }>}
 *   Sessions in ascending start-time order. `history_source_ids`,
 *   `conversation_source_ids`, `domains`, `titles`, and `search_queries`
 *   are deduped. `visit_count` / `search_count` / `chat_count` are raw
 *   event tallies. `chats` keeps the raw user messages and `history_rows`
 *   the raw visit and search rows, each in ascending time order.
 */
export function buildSessions(history = [], chats = [], opts = {}) {
  const gapMs = (opts.gapSec ?? DEFAULT_GAP_SEC) * MS_PER_SEC;
  const maxSessionMs =
    (opts.maxSessionSec ?? DEFAULT_MAX_SESSION_SEC) * MS_PER_SEC;

  const events = [];

  for (const row of history) {
    if (!Number.isFinite(row.visitDateMicros)) {
      continue;
    }
    events.push({
      kind: row.source === "search" ? KIND_SEARCH : KIND_VISIT,
      timestampMs: Math.floor(row.visitDateMicros / MICROS_PER_MS),
      row,
    });
  }

  for (const msg of chats) {
    if (msg.convId == null) {
      continue;
    }
    const t = getMessageTimestampMs(msg);
    if (!Number.isFinite(t)) {
      continue;
    }
    events.push({ kind: KIND_CHAT, timestampMs: t, row: msg });
  }

  events.sort((a, b) => a.timestampMs - b.timestampMs);

  const sessions = [];
  let cur = null;

  for (const ev of events) {
    const t = ev.timestampMs;
    const needNew =
      cur === null ||
      t - cur._lastMs > gapMs ||
      t - cur.session_start_ms > maxSessionMs;

    if (needNew) {
      cur = {
        session_id: t,
        session_start_ms: t,
        session_end_ms: t,
        _lastMs: t,
        _urlHashes: new Set(),
        _convIds: new Set(),
        _domains: new Set(),
        _titles: new Set(),
        _queries: new Set(),
        _visitCount: 0,
        _searchCount: 0,
        _totalViewTimeMs: 0,
        events: [],
        chats: [],
        history_rows: [],
      };
      sessions.push(cur);
    }

    cur.events.push(ev);
    const row = ev.row;
    if (ev.kind !== KIND_CHAT) {
      cur.history_rows.push(row);
    }
    if (ev.kind === KIND_VISIT) {
      cur._visitCount++;
      cur._totalViewTimeMs += row.totalViewTimeMs || 0;
      if (row.title) {
        cur._titles.add(row.title);
      }
      if (row.urlHash != null) {
        cur._urlHashes.add(row.urlHash);
      }
      if (row.domain) {
        cur._domains.add(row.domain);
      }
    } else if (ev.kind === KIND_SEARCH) {
      cur._searchCount++;
      const queryText = row.searchQuery || row.title;
      if (queryText) {
        cur._queries.add(queryText);
      }
      if (row.urlHash != null) {
        cur._urlHashes.add(row.urlHash);
      }
      if (row.domain) {
        cur._domains.add(row.domain);
      }
    } else {
      cur.chats.push(row);
      cur._convIds.add(row.convId);
    }

    cur.session_end_ms = t;
    cur._lastMs = t;
  }

  return sessions.map(s => ({
    session_id: s.session_id,
    session_start_ms: s.session_start_ms,
    session_end_ms: s.session_end_ms,
    visit_count: s._visitCount,
    search_count: s._searchCount,
    chat_count: s.chats.length,
    total_view_time_ms: s._totalViewTimeMs,
    events: s.events,
    chats: s.chats,
    history_rows: s.history_rows,
    history_source_ids: [...s._urlHashes],
    conversation_source_ids: [...s._convIds],
    domains: [...s._domains],
    titles: [...s._titles],
    search_queries: [...s._queries],
  }));
}

/**
 * @param {object} msg  Chat message with `createdDate` (epoch ms number or Date)
 * @returns {number}    Epoch ms, or NaN when `createdDate` is missing or invalid
 */
function getMessageTimestampMs(msg) {
  return typeof msg.createdDate === "number"
    ? msg.createdDate
    : (msg.createdDate?.getTime?.() ?? NaN);
}

/**
 * @typedef {object} ActivityRecord
 * @property {string} id Exact primary key from the owning store.
 * @property {number} anchorMs Caller-selected anchor in epoch milliseconds.
 */

/**
 * @typedef {object} ActivityRecords
 * @property {ActivityRecord[]} visits Selected Places visit records.
 * @property {ActivityRecord[]} interactions Selected Places interaction records.
 * @property {ActivityRecord[]} userMessages Selected ChatStore user messages.
 * @property {object[]} chatEvidence Chat evidence for the H3 rule.
 */

/**
 * @typedef {object} UseRef
 * @property {"places_visit" | "places_interaction" | "chat_message"} source_type
 *   Owning record type.
 * @property {string} id Exact primary key from that store.
 */

/** @typedef {ActivityRecord & UseRef} Use */

/**
 * @typedef {object} Source
 * @property {"places_visit" | "places_interaction" | "chat_message"} source_type
 *   Kind of record referenced.
 * @property {string} source_id
 *   Exact store primary key. Places keys are canonical decimal strings.
 * @property {number} anchor_ms The record anchor in epoch milliseconds.
 * @property {string} text The text to render for generation.
 * @property {boolean} is_search Whether the source represents a search query.
 * @property {?string} domain The browsing host, or null for chat.
 * @property {number} [url_hash] The Places URL hash for a browsing record.
 * @property {string} [conv_id] The conversation ID for a chat message.
 */

/**
 * @typedef {object} Action
 * @property {number} started_at
 *   Earliest member anchor in epoch milliseconds.
 * @property {number} ended_at
 *   Latest member anchor in epoch milliseconds.
 * @property {number} time_spent
 *   Sum of attributed active time in milliseconds. Places interactions record
 *   view time. Visit and chat message records have no duration of their own.
 * @property {Source[]} sources
 *   Distinct source references in first-occurrence order.
 */

/**
 * Create one use per record, retaining any extra evidence supplied by the caller.
 *
 * @param {ActivityRecords} records The source records and linking context.
 * @returns {Use[]} Uses in visit, interaction, and message order.
 */
export function prepareUses({ visits, interactions, userMessages }) {
  const uses = [];
  for (const [source_type, records] of [
    ["places_visit", visits],
    ["places_interaction", interactions],
    ["chat_message", userMessages],
  ]) {
    for (const record of records) {
      uses.push({ ...record, source_type });
    }
  }
  return uses;
}

/**
 * @typedef {object} ActivityEdge
 * @property {Use} from First endpoint of the edge.
 * @property {Use} to Second endpoint of the edge.
 * @property {string} reason Rule that produced the edge.
 */

/**
 * @param {string} a First string.
 * @param {string} b Second string.
 * @returns {number} Locale-independent UTF-16 code unit order.
 */
function compareCodeUnits(a, b) {
  return (a > b) - (a < b);
}

/**
 * @param {object} a Prepared use.
 * @param {object} b Prepared use.
 * @returns {number} Chronological order with a stable typed-key tie break.
 */
function compareUses(a, b) {
  return (
    a.anchorMs - b.anchorMs ||
    compareCodeUnits(a.source_type, b.source_type) ||
    compareCodeUnits(a.id, b.id)
  );
}

/**
 * @param {object} use Prepared browsing use.
 * @param {object[]} pageEvidence Eligible evidence for the use's page.
 * @param {number} gapMs Maximum distance between the use and the evidence.
 * @returns {object[]} Evidence within the gap whose direction allows the offset.
 */
function qualifyingEvidence(use, pageEvidence, gapMs) {
  return pageEvidence.filter(evidence => {
    const offset = use.anchorMs - evidence.timestampMs;
    return (
      Math.abs(offset) <= gapMs &&
      (evidence.direction === "either" ||
        (evidence.direction === "forward" && offset >= 0))
    );
  });
}

/**
 * Pick the chat message evidence that links a browsing use to a conversation.
 * A link is made only when all qualifying evidence comes from one
 * conversation; then the nearest evidence wins, with ties broken by earlier
 * timestamp, source, source message, and owner message.
 *
 * @param {object} use Prepared browsing use.
 * @param {object[]} pageEvidence Eligible evidence for the use's page.
 * @param {number} gapMs Maximum distance between the use and the evidence.
 * @returns {?object} The chosen evidence, or null if there is no unique link.
 */
function nearestEvidence(use, pageEvidence, gapMs) {
  const candidates = qualifyingEvidence(use, pageEvidence, gapMs);
  if (new Set(candidates.map(evidence => evidence.convId)).size !== 1) {
    return null;
  }
  const distance = evidence => Math.abs(use.anchorMs - evidence.timestampMs);
  return candidates.reduce((best, evidence) =>
    (distance(evidence) - distance(best) ||
      evidence.timestampMs - best.timestampMs ||
      compareCodeUnits(evidence.source, best.source) ||
      compareCodeUnits(evidence.sourceMessageId, best.sourceMessageId) ||
      compareCodeUnits(evidence.ownerMessageId, best.ownerMessageId)) < 0
      ? evidence
      : best
  );
}

/**
 * Build the V2 edges: N1–N3 between browsing uses and H1–H3 with chat.
 *
 * @param {Use[]} uses Prepared activity.
 * @param {object[]} chatEvidence Prepared message evidence.
 * @returns {ActivityEdge[]} Undirected edges between uses.
 */
export function buildEdges(uses, chatEvidence) {
  const edges = [];
  const addEdge = (from, to, reason) => edges.push({ from, to, reason });

  const inWindow = uses.filter(use => !use.contextOnly);
  const visits = uses.filter(use => use.source_type === "places_visit");
  const visitsById = new Map(visits.map(visit => [visit.id, visit]));
  const browse = inWindow
    .filter(use => use.source_type !== "chat_message" && !use.attachedVisitId)
    .sort(compareUses);
  const byPlace = Map.groupBy(browse, use => use.placeId);
  const byPage = Map.groupBy(browse, use => use.pageURL);

  for (const visit of visits) {
    const parent = visitsById.get(visit.parentVisitId);
    if (
      parent &&
      parent.anchorMs <= visit.anchorMs &&
      visit.anchorMs - parent.anchorMs <= EDGE_MAX_GAP_MS
    ) {
      addEdge(parent, visit, "navigation");
    }
  }

  for (const interaction of inWindow) {
    if (!interaction.attachedVisitId) {
      continue;
    }
    const visit = visitsById.get(interaction.attachedVisitId);
    addEdge(visit, interaction, "interaction-attachment");
    if (!visit.parentVisitId && interaction.referrerPlaceId) {
      const candidates = (
        byPlace.get(interaction.referrerPlaceId) ?? []
      ).filter(
        use =>
          use.anchorMs < visit.anchorMs &&
          visit.anchorMs - use.anchorMs <= EDGE_MAX_GAP_MS
      );
      if (candidates.length === 1) {
        addEdge(candidates[0], visit, "interaction-referrer");
      }
    }
  }

  // Link each use to the most recent use of the page with a strictly earlier
  // anchor. Uses that share an anchor link to the same earlier use, not to
  // each other.
  for (const pageUses of byPage.values()) {
    let mostRecentUse;
    let previousUse;
    for (const currentUse of pageUses) {
      if (previousUse && previousUse.anchorMs < currentUse.anchorMs) {
        mostRecentUse = previousUse;
      }
      if (
        mostRecentUse &&
        currentUse.anchorMs - mostRecentUse.anchorMs <= EDGE_MAX_GAP_MS
      ) {
        addEdge(mostRecentUse, currentUse, "same-resource");
      }
      previousUse = currentUse;
    }
  }

  const chats = inWindow
    .filter(use => use.source_type === "chat_message")
    .sort(compareUses);
  for (const messages of Map.groupBy(chats, use => use.convId).values()) {
    for (let i = 1; i < messages.length; i++) {
      if (messages[i].anchorMs - messages[i - 1].anchorMs <= EDGE_MAX_GAP_MS) {
        addEdge(messages[i - 1], messages[i], "conversation");
      }
    }
  }
  for (const chat of chats) {
    const previous = byPage
      .get(chat.pageURL)
      ?.findLast(use => use.anchorMs < chat.anchorMs);
    if (previous) {
      addEdge(previous, chat, "chat-page");
    }
  }
  const chatById = new Map(chats.map(chat => [chat.id, chat]));
  const evidenceByPage = Map.groupBy(chatEvidence, evidence => evidence.url);
  for (const use of browse) {
    const evidence = nearestEvidence(
      use,
      evidenceByPage.get(use.pageURL) ?? [],
      EDGE_MAX_GAP_MS
    );
    if (evidence) {
      addEdge(
        use,
        chatById.get(evidence.ownerMessageId),
        `chat-${evidence.source}`
      );
    }
  }
  return edges;
}

/**
 * Find connected components of the supplied undirected edges.
 *
 * @param {Use[]} uses Prepared activity, including linking context.
 * @param {ActivityEdge[]} edges Links between uses.
 * @returns {Use[][]} Groups in first occurrence order.
 */
export function groupUses(uses, edges) {
  const parents = new Map(uses.map(use => [use, use]));

  function findRoot(use) {
    while (parents.get(use) !== use) {
      const grandparent = parents.get(parents.get(use));
      parents.set(use, grandparent);
      use = grandparent;
    }
    return use;
  }

  for (const { from, to } of edges) {
    parents.set(findRoot(from), findRoot(to));
  }
  return [...Map.groupBy(uses, findRoot).values()];
}

/**
 * @param {Use} use A grouped use.
 * @param {Set<string>} redirectSourceIds The IDs of redirect source visits.
 * @returns {?string} The reason to drop the use from its Action, if any.
 */
export function getExclusion(use, redirectSourceIds) {
  if (use.contextOnly) {
    return "context";
  }
  if (use.redirectSource) {
    return "redirect-source";
  }
  if (redirectSourceIds.has(use.attachedVisitId)) {
    return "redirect-interaction";
  }
  if (use.source_type === "chat_message") {
    return getChatPrivacyExclusion(use.text);
  }

  const title = historyTitle(use.title, new URL(use.url).host);
  const privacyExclusion = getHistoryPrivacyExclusion(title, use.url);
  if (privacyExclusion) {
    return privacyExclusion;
  }
  if (use.title == null) {
    return "no-title";
  }
  if (use.source_type === "places_interaction") {
    return use.activeMs <= DEFAULT_PAGE_VIEWTIME ? "short-view" : null;
  }
  if (use.searchQuery == null) {
    return "no-view-time";
  }
  return use.searchQuery.length <= 2 ? "short-query" : null;
}

/**
 * Project a finalized group of activity into an Action.
 *
 * @param {Use[]} members A nonempty finalized group.
 * @returns {Action} The projected group.
 */
export function toAction(members) {
  let start = Infinity;
  let end = -Infinity;
  let timeSpent = 0;
  const sources = [];
  for (const use of members) {
    start = Math.min(start, use.anchorMs);
    end = Math.max(end, use.anchorMs);
    timeSpent += use.activeMs ?? 0;
    const identity = {
      source_type: use.source_type,
      source_id: use.id,
      anchor_ms: use.anchorMs,
    };
    if (use.source_type === "chat_message") {
      sources.push({
        ...identity,
        text: use.text?.slice(0, MESSAGE_LENGTH_THRESHOLD) ?? "",
        is_search: false,
        domain: null,
        conv_id: use.convId,
      });
    } else {
      const domain = new URL(use.url).host;
      const isSearch =
        use.source_type === "places_visit" && use.searchQuery != null;
      sources.push({
        ...identity,
        text: isSearch
          ? sanitizeUntrustedContent(use.searchQuery, true)
          : formatHistoryTitle(use.title, domain),
        is_search: isSearch,
        domain,
        url_hash: use.urlHash,
      });
    }
  }
  return { started_at: start, ended_at: end, time_spent: timeSpent, sources };
}

/**
 * Build Actions from recorded activity with the V2 edge rules.
 *
 * @param {ActivityRecords} records The selected records and linking context.
 * @returns {Action[]} One Action per group with a retained member.
 */
export function buildActions(records) {
  const uses = prepareUses(records);
  const redirectSourceIds = new Set(
    uses.filter(use => use.redirectSource).map(use => use.id)
  );
  return groupUses(uses, buildEdges(uses, records.chatEvidence))
    .map(members =>
      members.filter(use => !getExclusion(use, redirectSourceIds))
    )
    .filter(members => members.length)
    .map(toAction);
}
