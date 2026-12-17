/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { buildSessions, getExclusion, groupUses, prepareUses } =
  ChromeUtils.importESModule(
    "moz-src:///browser/components/aiwindow/models/memories/MemoriesSessions.sys.mjs"
  );
const { _setBlockListManagerForTesting } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesHistorySource.sys.mjs"
);

add_task(function test_prepare_uses_preserves_record_keys_and_evidence() {
  const visit = {
    id: "9007199254740993",
    anchorMs: 1_000,
    url: "https://example.com",
    isRedirect: true,
  };
  const repeatedVisit = { ...visit, id: "9007199254740994", anchorMs: 2_000 };
  const interaction = { id: visit.id, anchorMs: 1_000, totalViewTimeMs: 500 };
  const message = { id: "message-id", anchorMs: 3_000 };

  Assert.deepEqual(
    prepareUses({
      visits: [visit, repeatedVisit],
      interactions: [interaction],
      userMessages: [message],
    }),
    [
      { ...visit, source_type: "places_visit" },
      { ...repeatedVisit, source_type: "places_visit" },
      { ...interaction, source_type: "places_interaction" },
      { ...message, source_type: "chat_message" },
    ]
  );
  Assert.ok(!Object.hasOwn(visit, "source_type"), "Input record is preserved");
});

const VISIT = { source_type: "places_visit", id: "42", anchorMs: 1_000 };
const REDIRECT = {
  source_type: "places_visit",
  id: "43",
  anchorMs: 2_000,
  isRedirect: true,
};
const INTERACTION = {
  source_type: "places_interaction",
  id: "42",
  anchorMs: 3_000,
  totalViewTimeMs: 700,
};
const CHAT = { source_type: "chat_message", id: "message-id", anchorMs: 4_000 };

const graph = {
  uses: [VISIT, REDIRECT, INTERACTION, CHAT],
  edges: [
    { from: VISIT, to: REDIRECT },
    { from: REDIRECT, to: INTERACTION },
  ],
};

add_task(function test_group_uses_forms_connected_components() {
  const expected = [[VISIT, REDIRECT, INTERACTION], [CHAT]];
  Assert.deepEqual(groupUses(graph.uses, graph.edges), expected);
  const reversedEdges = graph.edges
    .toReversed()
    .map(({ from, to }) => ({ from: to, to: from }));
  Assert.deepEqual(
    groupUses(graph.uses, [...reversedEdges, ...graph.edges]),
    expected
  );
  Assert.deepEqual(groupUses(graph.uses, []), [
    [VISIT],
    [REDIRECT],
    [INTERACTION],
    [CHAT],
  ]);
});

add_task(function test_structural_exclusions() {
  const redirectSourceIds = new Set(["2"]);
  for (const [use, reason] of [
    [{ source_type: "places_visit", id: "1", contextOnly: true }, "context"],
    [
      { source_type: "places_visit", id: "2", redirectSource: true },
      "redirect-source",
    ],
    [
      { source_type: "places_interaction", id: "3", attachedVisitId: "2" },
      "redirect-interaction",
    ],
  ]) {
    Assert.equal(getExclusion(use, redirectSourceIds), reason);
  }
});

add_task(function test_build_actions_applies_v2_rules_and_exclusions() {
  const searchURL = "https://www.google.com/search?q=train+times";
  const records = {
    visits: [
      {
        id: "1",
        anchorMs: 1_000,
        placeId: "p1",
        pageURL: searchURL,
        url: searchURL,
        urlHash: 111,
        title: "Train times",
        searchQuery: "train times",
      },
      {
        id: "2",
        anchorMs: 2_000,
        placeId: "p2",
        pageURL: "https://b.test/",
        url: "https://b.test/",
        parentVisitId: "1",
        redirectSource: true,
      },
      {
        id: "3",
        anchorMs: 3_000,
        placeId: "p3",
        pageURL: "https://www.bing.com/search?q=train+arrivals",
        url: "https://www.bing.com/search?q=train+arrivals",
        urlHash: 333,
        title: "Train arrivals",
        searchQuery: "train arrivals",
        parentVisitId: "2",
      },
    ],
    interactions: [
      {
        id: "1",
        anchorMs: 1_000,
        activeMs: 7_000,
        attachedVisitId: "1",
        url: searchURL,
        urlHash: 111,
        title: "Train times",
        searchQuery: "train times",
      },
    ],
    userMessages: [
      {
        id: "message-id",
        anchorMs: 4_000,
        convId: "c",
        text: "a".repeat(1_001),
      },
    ],
    chatEvidence: [],
  };
  const chatAction = {
    started_at: 4_000,
    ended_at: 4_000,
    time_spent: 0,
    sources: [
      {
        source_type: "chat_message",
        source_id: "message-id",
        anchor_ms: 4_000,
        text: "a".repeat(1_000),
        is_search: false,
        domain: null,
        conv_id: "c",
      },
    ],
  };

  const { actions } = buildSessions(records);
  Assert.deepEqual(
    actions.map(({ started_at, ended_at, time_spent, sources }) => ({
      started_at,
      ended_at,
      time_spent,
      sources,
    })),
    [
      {
        started_at: 1_000,
        ended_at: 3_000,
        time_spent: 7_000,
        sources: [
          {
            source_type: "places_visit",
            source_id: "1",
            anchor_ms: 1_000,
            text: "train times",
            is_search: true,
            domain: "www.google.com",
            url_hash: 111,
          },
          {
            source_type: "places_visit",
            source_id: "3",
            anchor_ms: 3_000,
            text: "train arrivals",
            is_search: true,
            domain: "www.bing.com",
            url_hash: 333,
          },
          {
            source_type: "places_interaction",
            source_id: "1",
            anchor_ms: 1_000,
            text: "Train times | www.google.com",
            is_search: false,
            domain: "www.google.com",
            url_hash: 111,
          },
        ],
      },
      chatAction,
    ]
  );
});

add_task(function test_production_exclusions() {
  _setBlockListManagerForTesting({
    matchAtWordBoundary: ({ text }) => /\bblockme\b/.test(text),
  });

  const visit = {
    source_type: "places_visit",
    id: "1",
    url: "https://www.google.com/search?q=train",
    title: "Train arrivals",
    searchQuery: "train",
    anchorMs: 1_000,
  };
  const interaction = { ...visit, source_type: "places_interaction" };
  const cases = [
    [{ ...visit, title: "blockme" }, "blocklist"],
    [{ ...visit, title: "Card 4111 1111 1111 1111" }, "sensitive"],
    [{ ...visit, title: null }, "no-title"],
    [{ ...interaction, activeMs: 5_000 }, "short-view"],
    [{ ...interaction, activeMs: 0 }, "short-view"],
    [{ ...visit, searchQuery: "ab" }, "short-query"],
    [{ ...visit, searchQuery: null }, "no-view-time"],
    [
      {
        source_type: "chat_message",
        id: "chat",
        text: "a".repeat(1_001) + " Card 4111 1111 1111 1111",
      },
      "sensitive",
    ],
  ];
  for (const [use, reason] of cases) {
    Assert.equal(getExclusion(use, new Set()), reason);
  }
  const chat = { source_type: "chat_message", id: "safe", text: "Train times" };
  Assert.equal(getExclusion(visit, new Set()), null);
  Assert.equal(getExclusion(chat, new Set()), null);
});

add_task(function test_short_view_bridge_keeps_group_connected() {
  const url = "https://trains.example/arrivals";
  const records = {
    visits: [],
    interactions: [20_000, 3_000, 20_000].map((activeMs, index) => ({
      id: String(index),
      anchorMs: index * 600_000,
      activeMs,
      pageURL: url,
      url,
      title: "Train arrivals",
      urlHash: 123,
    })),
    userMessages: [],
    chatEvidence: [],
  };
  const { actions } = buildSessions(records);
  Assert.equal(actions.length, 1);
  Assert.equal(actions[0].time_spent, 40_000);
  Assert.deepEqual(
    actions[0].sources.map(source => source.source_id),
    ["0", "2"]
  );
});
