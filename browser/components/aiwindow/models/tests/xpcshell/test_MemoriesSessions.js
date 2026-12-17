/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { buildActions, buildEdges, buildSessions } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesSessions.sys.mjs"
);
const { runHeuristicGate } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesSessionGate.sys.mjs"
);

const MS = 1_000;
const MICROS_PER_MS = 1_000;

function visit(timestampMs, extra = {}) {
  return {
    source: "history",
    visitDateMicros: timestampMs * MICROS_PER_MS,
    url: "https://example.com/",
    domain: "example.com",
    title: "Example",
    urlHash: 1,
    totalViewTimeMs: 0,
    ...extra,
  };
}

function search(timestampMs, extra = {}) {
  return visit(timestampMs, { source: "search", title: "query", ...extra });
}

function chat(timestampMs, extra = {}) {
  return {
    role: "user",
    content: "hello",
    convId: extra.convId ?? "c1",
    createdDate: timestampMs,
    ...extra,
  };
}

add_task(function test_empty_inputs_return_empty_array() {
  Assert.deepEqual(buildSessions(), [], "no args → []");
  Assert.deepEqual(buildSessions([], []), [], "empty arrays → []");
});

add_task(function test_single_visit_makes_one_session() {
  const t = 1_700_000_000_000;
  const sessions = buildSessions(
    [visit(t, { urlHash: 42, domain: "a.com", title: "A" })],
    []
  );
  Assert.equal(sessions.length, 1, "one session produced");
  const s = sessions[0];
  Assert.equal(s.visit_count, 1);
  Assert.equal(s.search_count, 0);
  Assert.equal(s.chat_count, 0);
  Assert.equal(s.session_start_ms, t);
  Assert.equal(s.session_end_ms, t);
  Assert.deepEqual(s.history_source_ids, [42]);
  Assert.deepEqual(s.conversation_source_ids, []);
  Assert.deepEqual(s.domains, ["a.com"]);
  Assert.deepEqual(s.titles, ["A"]);
});

add_task(function test_visits_within_gap_merge_into_one_session() {
  const t = 1_700_000_000_000;
  const sessions = buildSessions(
    [
      visit(t, { urlHash: 1, domain: "a.com", title: "A" }),
      visit(t + 60 * MS, { urlHash: 2, domain: "b.com", title: "B" }),
      visit(t + 120 * MS, { urlHash: 1, domain: "a.com", title: "A" }),
    ],
    [],
    { gapSec: 900 }
  );
  Assert.equal(sessions.length, 1, "all within gap → 1 session");
  const s = sessions[0];
  Assert.equal(s.visit_count, 3, "raw event count, not dedup");
  Assert.deepEqual(
    s.history_rows.map(row => row.title),
    ["A", "B", "A"],
    "history_rows keeps every row in time order, not dedup"
  );
  Assert.deepEqual(s.history_source_ids.sort(), [1, 2], "urlHashes deduped");
  Assert.deepEqual(s.domains.sort(), ["a.com", "b.com"]);
});

add_task(function test_gap_exceeded_splits_into_two_sessions() {
  const t = 1_700_000_000_000;
  const sessions = buildSessions([visit(t), visit(t + 1000 * MS)], [], {
    gapSec: 900,
  });
  Assert.equal(sessions.length, 2, "gap > 900s → 2 sessions");
  Assert.equal(sessions[0].session_start_ms, t);
  Assert.equal(sessions[1].session_start_ms, t + 1000 * MS);
});

add_task(function test_max_session_length_forces_split() {
  const t = 1_700_000_000_000;
  // Events 1s apart, but max session length = 5s → must split after 5s.
  const history = [];
  for (let i = 0; i < 10; i++) {
    history.push(visit(t + i * MS));
  }
  const sessions = buildSessions(history, [], {
    gapSec: 900,
    maxSessionSec: 5,
  });
  Assert.equal(
    sessions.length,
    2,
    "maxSessionSec forces a split even without a gap"
  );
});

add_task(function test_history_and_chat_merge_in_time_order() {
  const t = 1_700_000_000_000;
  const sessions = buildSessions(
    [visit(t), visit(t + 60 * MS)],
    [chat(t + 30 * MS, { convId: "c-alpha" })],
    { gapSec: 900 }
  );
  Assert.equal(sessions.length, 1, "interleaved events → single session");
  const s = sessions[0];
  Assert.equal(s.visit_count, 2);
  Assert.equal(s.chat_count, 1);
  Assert.equal(s.history_rows.length, 2, "history_rows holds no chat");
  Assert.deepEqual(s.conversation_source_ids, ["c-alpha"]);
});

add_task(function test_source_ids_are_separated_and_deduped() {
  const t = 1_700_000_000_000;
  const sessions = buildSessions(
    [visit(t, { urlHash: 7 }), visit(t + 10 * MS, { urlHash: 7 })],
    [
      chat(t + 5 * MS, { convId: "c1" }),
      chat(t + 15 * MS, { convId: "c1" }),
      chat(t + 20 * MS, { convId: "c2" }),
    ]
  );
  Assert.equal(sessions.length, 1);
  const s = sessions[0];
  Assert.deepEqual(s.history_source_ids, [7], "duplicate urlHash deduped");
  Assert.deepEqual(
    s.conversation_source_ids.sort(),
    ["c1", "c2"],
    "duplicate convId deduped, both kept"
  );
});

add_task(function test_search_rows_populate_search_queries() {
  const t = 1_700_000_000_000;
  const sessions = buildSessions(
    [search(t, { title: "firefox release notes" }), visit(t + 5 * MS)],
    []
  );
  Assert.equal(sessions.length, 1);
  const s = sessions[0];
  Assert.equal(s.search_count, 1);
  Assert.equal(s.visit_count, 1);
  Assert.deepEqual(s.search_queries, ["firefox release notes"]);
});

add_task(function test_skips_rows_with_invalid_timestamps() {
  const t = 1_700_000_000_000;
  const sessions = buildSessions(
    [
      visit(t),
      { source: "history", visitDateMicros: NaN, urlHash: 99 },
      { source: "history", urlHash: 100 }, // missing visitDateMicros
    ],
    [
      chat(t + 5 * MS, { convId: "c1" }),
      chat(NaN, { convId: "c2" }),
      { role: "user", content: "x", convId: null, createdDate: t + 6 * MS },
    ]
  );
  Assert.equal(sessions.length, 1);
  const s = sessions[0];
  Assert.equal(s.visit_count, 1, "rows with bad timestamps dropped");
  Assert.equal(s.chat_count, 1, "chats missing convId or timestamp dropped");
});

/**
 * @param {string} id Typed record identifier.
 * @param {number} anchorMs Fixture anchor.
 * @param {object} fields Optional prepared evidence.
 * @returns {object} Prepared visit.
 */
function edgeVisit(id, anchorMs, fields = {}) {
  return {
    id,
    anchorMs,
    source_type: "places_visit",
    placeId: id,
    pageURL: id,
    ...fields,
  };
}

/**
 * @param {string} id Typed record identifier.
 * @param {number} anchorMs Fixture anchor.
 * @param {object} fields Optional prepared evidence.
 * @returns {object} Prepared interaction.
 */
function edgeInteraction(id, anchorMs, fields = {}) {
  return { id, anchorMs, source_type: "places_interaction", ...fields };
}

/**
 * @param {object[]} edges Edges from buildEdges.
 * @param {string[]} reasons Prefixes of the edge reasons to keep.
 * @returns {string[][]} Endpoint IDs and reason for each edge.
 */
function edgeTuples(edges, reasons) {
  return edges
    .filter(({ reason }) => reasons.some(prefix => reason.startsWith(prefix)))
    .map(({ from, to, reason }) => [from.id, to.id, reason]);
}

add_task(function test_v2_navigation_edges() {
  const uses = [
    edgeVisit("v-context-parent", -900_000, { contextOnly: true }),
    edgeVisit("v-child-at-gap", 0, { parentVisitId: "v-context-parent" }),
    edgeVisit("v-child-past-gap", 1, { parentVisitId: "v-context-parent" }),
    edgeVisit("v-unknown-parent", 10, { parentVisitId: "v-missing" }),
    edgeVisit("v-child-before-parent", 12, {
      parentVisitId: "v-later-parent",
    }),
    edgeVisit("v-later-parent", 100),
  ];
  const edges = buildEdges(uses, []);
  Assert.deepEqual(edgeTuples(edges, ["navigation"]), [
    ["v-context-parent", "v-child-at-gap", "navigation"],
  ]);
});

add_task(function test_v2_referrer_edges() {
  const uses = [
    edgeVisit("v-referrer", 0, { placeId: "p-referrer" }),
    edgeVisit("v-unique", 900_000),
    edgeInteraction("i-later-referrer", 900_001, { placeId: "p-referrer" }),
    edgeVisit("v-shared-a", 1_000_000, { placeId: "p-shared" }),
    edgeInteraction("i-shared-b", 1_000_001, { placeId: "p-shared" }),
    edgeVisit("v-ambiguous", 1_000_002),
    edgeVisit("v-stale-referrer", 2_000_000, { placeId: "p-stale" }),
    edgeVisit("v-past-gap", 2_900_001),
    edgeVisit("v-near-referrer", 2_999_999, { placeId: "p-near" }),
    edgeVisit("v-has-parent", 3_000_000, { parentVisitId: "v-missing" }),
    edgeInteraction("i-unique", 900_000, {
      attachedVisitId: "v-unique",
      referrerPlaceId: "p-referrer",
    }),
    edgeInteraction("i-ambiguous", 1_000_002, {
      attachedVisitId: "v-ambiguous",
      referrerPlaceId: "p-shared",
    }),
    edgeInteraction("i-past-gap", 2_900_001, {
      attachedVisitId: "v-past-gap",
      referrerPlaceId: "p-stale",
    }),
    edgeInteraction("i-has-parent", 3_000_000, {
      attachedVisitId: "v-has-parent",
      referrerPlaceId: "p-near",
    }),
  ];
  const edges = buildEdges(uses, []);
  Assert.deepEqual(edgeTuples(edges, ["interaction-"]), [
    ["v-unique", "i-unique", "interaction-attachment"],
    ["v-referrer", "v-unique", "interaction-referrer"],
    ["v-ambiguous", "i-ambiguous", "interaction-attachment"],
    ["v-past-gap", "i-past-gap", "interaction-attachment"],
    ["v-has-parent", "i-has-parent", "interaction-attachment"],
  ]);
});

add_task(function test_v2_same_resource_edges() {
  const page = "https://example.com/page";
  const uses = [
    edgeVisit("v-first", 100, { pageURL: page, url: page + "#one" }),
    edgeVisit("v-at-gap", 900_100, { pageURL: page, url: page + "#two" }),
    edgeInteraction("i-at-gap", 1_800_100, {
      placeId: "p-other",
      pageURL: page,
    }),
    edgeVisit("v-past-gap", 2_700_101, { pageURL: page }),
  ];
  const edges = buildEdges(uses, []);
  Assert.deepEqual(edgeTuples(edges, ["same-resource"]), [
    ["v-first", "v-at-gap", "same-resource"],
    ["v-at-gap", "i-at-gap", "same-resource"],
  ]);
});

add_task(function test_v2_chat_edge_rules() {
  const uses = [
    ...[
      ["v-page-earlier", 0, "page"],
      ["v-page-latest", 5, "page"],
      ["v-page-same-time", 1_000_000, "page"],
      ["v-tie", 10, "tie"],
      ["v-two-convs", 11, "two-convs"],
      ["v-excluded", 12, "excluded"],
      ["v-at-gap", 900_012, "boundary"],
      ["v-past-gap", 900_013, "boundary"],
      ["v-forward", 14, "forward"],
    ].map(([id, time, pageURL]) => edgeVisit(id, time, { pageURL })),
    ...[
      ["m-from-page", 1_000_000, "chat", "page"],
      ["m-first", 100_000, "chat"],
      ["m-past-gap", 1_900_001, "chat"],
      ["m-other-conv", 0, "other"],
    ].map(([id, anchorMs, convId, pageURL]) => ({
      id,
      anchorMs,
      convId,
      pageURL,
      source_type: "chat_message",
    })),
  ];
  const evidence = [
    ["tie", 11, "m-from-page"],
    ["tie", 9, "m-first", { source: "user-link" }],
    ["tie", 25, "m-from-page"],
    ["two-convs", 10, "m-from-page"],
    ["two-convs", 11, "m-other-conv", { convId: "other" }],
    [
      "excluded",
      13,
      "m-from-page",
      { source: "citation", direction: "forward" },
    ],
    [
      "boundary",
      12,
      "m-from-page",
      { source: "response-link", direction: "forward" },
    ],
    [
      "forward",
      14,
      "m-from-page",
      { source: "citation", direction: "forward" },
    ],
  ].map(([url, timestampMs, ownerMessageId, overrides]) => ({
    url,
    timestampMs,
    ownerMessageId,
    sourceMessageId: `source-${ownerMessageId}`,
    convId: "chat",
    source: "context-mention",
    direction: "either",
    ...overrides,
  }));
  const edges = buildEdges(uses, evidence);
  Assert.deepEqual(edgeTuples(edges, ["conversation", "chat-"]), [
    ["m-first", "m-from-page", "conversation"],
    ["v-page-latest", "m-from-page", "chat-page"],
    ["v-tie", "m-first", "chat-user-link"],
    ["v-forward", "m-from-page", "chat-citation"],
    ["v-at-gap", "m-from-page", "chat-response-link"],
  ]);
});

add_task(function test_action_gate_decisions() {
  const domain = "www.google.com";
  const url = `https://${domain}/search`;
  const interaction = {
    id: "1",
    anchorMs: 1_000,
    pageURL: url,
    url,
    title: "Search page",
    activeMs: 6_000,
    urlHash: 123,
  };
  for (const text of ["", "Plan a train journey to Lisbon"]) {
    const userMessages = text
      ? [{ id: "m", anchorMs: 2_000, convId: "c", pageURL: url, text }]
      : [];
    const [action] = buildActions({
      visits: [],
      interactions: [interaction],
      userMessages,
      chatEvidence: [],
    });
    Assert.equal(runHeuristicGate(action).decision, text ? "KEEP" : "SKIP");
  }
});
