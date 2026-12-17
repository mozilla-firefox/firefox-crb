/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { runHeuristicGate } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesSessionGate.sys.mjs"
);
const { GATE_KEEP, GATE_SKIP } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesConstants.sys.mjs"
);

/**
 * @param {...object} sources The Action sources.
 * @returns {object} An Action for the gate under test.
 */
function makeSession(...sources) {
  return { started_at: 0, ended_at: 0, time_spent: 0, sources };
}

/**
 * @param {string} domain The visited host.
 * @param {string} text The rendered title.
 * @returns {object} A page visit source.
 */
function page(domain, text) {
  return { source_type: "places_visit", text, is_search: false, domain };
}

/**
 * @param {string} domain The search host.
 * @param {string} text The query.
 * @returns {object} A search source.
 */
function search(domain, text) {
  return { source_type: "places_visit", text, is_search: true, domain };
}

/**
 * @param {string} text The message text.
 * @returns {object} A chat message source.
 */
function chat(text) {
  return { source_type: "chat_message", text, is_search: false, domain: null };
}

add_task(async function test_empty_session_skipped() {
  const result = runHeuristicGate(makeSession());
  Assert.equal(result.decision, GATE_SKIP);
  Assert.equal(result.reason, "empty session");
});

add_task(async function test_serp_bounce_no_queries_skipped() {
  const result = runHeuristicGate(
    makeSession(search("www.google.com", ""), search("www.google.com", ""))
  );
  Assert.equal(result.decision, GATE_SKIP);
  Assert.equal(result.reason, "search-engine pages with no queries");
});

add_task(
  async function test_search_engine_with_queries_kept_when_high_intent() {
    // The user's "active research" pattern: 11 searches on google.com.
    const result = runHeuristicGate(
      makeSession(
        ...[
          "vegan recipes",
          "tofu marinades",
          "high-protein vegan",
          "vegan meal prep",
        ].map(query => search("www.google.com", query))
      )
    );
    Assert.equal(result.decision, GATE_KEEP);
  }
);

add_task(async function test_nav_only_domains_skipped() {
  const result = runHeuristicGate(
    makeSession(
      page("accounts.google.com", "Sign in"),
      page("auth0.com", "Log in"),
      page("auth0.com", "Continue")
    )
  );
  Assert.equal(result.decision, GATE_SKIP);
  Assert.equal(result.reason, "only navigation/auth domains");
});

add_task(async function test_high_intent_passes_without_dwell() {
  const result = runHeuristicGate(
    makeSession(
      ...["a", "b", "c", "d", "e"].map(query => search("www.bing.com", query))
    )
  );
  Assert.equal(result.decision, GATE_KEEP);
});

add_task(async function test_single_query_no_visit_handed_to_llm() {
  // Single-query "ephemeral" lookups (weather, conversions, fact checks)
  // are no longer rejected by structure. Content-quality judgment is the
  // downstream LLM step's responsibility.
  const result = runHeuristicGate(
    makeSession(search("duckduckgo.com", "weather"))
  );
  Assert.equal(result.decision, GATE_KEEP);
});

add_task(async function test_low_view_time_with_meaningful_title_kept() {
  // A real article title is enough to send the session to the LLM; the
  // heuristic does not judge dwell time on its own.
  const result = runHeuristicGate(
    makeSession(page("example.com", "This Is A Real Article Title"))
  );
  Assert.equal(result.decision, GATE_KEEP);
});

add_task(async function test_no_meaningful_titles_skipped() {
  const result = runHeuristicGate(
    makeSession(
      ...["Sign in", "Loading...", "Untitled"].map(title =>
        page("example.com", title)
      )
    )
  );
  Assert.equal(result.decision, GATE_SKIP);
  Assert.equal(result.reason, "no meaningful titles or queries");
});

add_task(async function test_single_page_with_meaningful_title_kept() {
  // One page with a meaningful title is enough to send the session to
  // the LLM; dwell time alone does not gate.
  const result = runHeuristicGate(
    makeSession(page("example.com", "A Meaningful Article About Things"))
  );
  Assert.equal(result.decision, GATE_KEEP);
});

add_task(async function test_substantive_browse_kept() {
  const result = runHeuristicGate(
    makeSession(
      page("example.com", "A Meaningful Article About Things"),
      page("blog.example.com", "Another Substantive Read")
    )
  );
  Assert.equal(result.decision, GATE_KEEP);
});

add_task(async function test_chat_only_trivial_skipped() {
  const result = runHeuristicGate(
    makeSession(chat("hi"), chat("thanks"), chat("ok"))
  );
  Assert.equal(result.decision, GATE_SKIP);
  Assert.equal(result.reason, "trivial messages only");
});

add_task(async function test_chat_only_substantive_kept() {
  const result = runHeuristicGate(
    makeSession(chat("What's a good vegan meal prep strategy for the week?"))
  );
  Assert.equal(result.decision, GATE_KEEP);
});

add_task(async function test_mixed_both_trivial_skipped() {
  const result = runHeuristicGate(
    makeSession(page("example.com", "Sign in"), chat("hi"))
  );
  Assert.equal(result.decision, GATE_SKIP);
  Assert.ok(result.reason.includes("browse:"));
  Assert.ok(result.reason.includes("chat:"));
});

add_task(async function test_mixed_substantive_browse_carries_trivial_chat() {
  const result = runHeuristicGate(
    makeSession(
      page("example.com", "A Meaningful Article About Things"),
      chat("ok")
    )
  );
  Assert.equal(result.decision, GATE_KEEP);
});

add_task(async function test_mixed_substantive_chat_carries_trivial_browse() {
  const result = runHeuristicGate(
    makeSession(
      page("example.com", "Sign in"),
      chat("What's a good vegan meal prep strategy for the week?")
    )
  );
  Assert.equal(result.decision, GATE_KEEP);
});

add_task(async function test_nav_title_pattern_filtered() {
  // Auth-flow titles get filtered when checking for meaningful content.
  const result = runHeuristicGate(
    makeSession(
      ...["Two-factor authentication", "Device Activation", "Authorize"].map(
        title => page("github.com", title)
      )
    )
  );
  Assert.equal(result.decision, GATE_SKIP);
  Assert.equal(result.reason, "no meaningful titles or queries");
});
