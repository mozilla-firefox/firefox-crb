/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { DigestManager } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/digests/DigestManager.sys.mjs"
);
const { DigestStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/digests/DigestStore.sys.mjs"
);
const {
  DIGEST_EXCLUDED_DOMAINS,
  DIGEST_FIRST_RUN_LOOKBACK_MS,
  DIGEST_SCHEDULE_TYPE,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/digests/DigestConstants.sys.mjs"
);
const { MAX_SNIPPET_LENGTH } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/search/SearchWorkflow.sys.mjs"
);
const { MockSearchManager } = ChromeUtils.importESModule(
  "resource://testing-common/AIWindowTestUtils.sys.mjs"
);
const { SEARCH_QUERY_APIKEY_PREF, SEARCH_QUERY_ENDPOINT_PREF } =
  ChromeUtils.importESModule(
    "moz-src:///browser/components/aiwindow/models/Tools.sys.mjs"
  );

const SEARCH_SNIPPET = "A snippet long enough to write a digest report from.";

/**
 * Builds the fields required to create a digest, with optional overrides.
 *
 * @param {object} overrides - Optional digest attribute overrides
 * @returns {object}
 */
function makeDigestPartial(overrides = {}) {
  return {
    memory_id: "mem.0000abcd",
    title: "Tourist news in Lisbon",
    description: "Give me general tourism news from Lisbon.",
    schedule: { type: DIGEST_SCHEDULE_TYPE.DAILY, hour: 9, minute: 30 },
    ...overrides,
  };
}

/**
 * Deletes every stored digest.
 */
async function resetStore() {
  for (const { id } of await DigestStore.getDigests()) {
    await DigestStore.deleteDigest(id);
  }
}

add_setup(async function setup() {
  registerCleanupFunction(resetStore);
  await resetStore();
});

/**
 * Builds a result as the search endpoint returns it.
 *
 * @param {string} url
 * @param {string} [text] - Snippet text.
 * @returns {object}
 */
function makeExaResult(url, text = SEARCH_SNIPPET) {
  return { title: `Title for ${url}`, url, text };
}

/**
 * Builds a result as ExaSearchProvider normalizes it.
 *
 * @param {string} url
 * @returns {object}
 */
function makeSearchResult(url) {
  return { title: `Title for ${url}`, url, snippet: SEARCH_SNIPPET };
}

/**
 * Builds search results on numbered URLs of a host.
 *
 * @param {string} host
 * @param {number} count
 * @param {Function} make - makeExaResult or makeSearchResult.
 * @returns {object[]}
 */
function makeResults(host, count, make = makeSearchResult) {
  return Array.from({ length: count }, (_, index) =>
    make(`https://${host}/${index}`)
  );
}

/**
 * Runs a task with the search endpoint mocked, then resets the store.
 *
 * @param {Function} task - Called with the MockSearchManager.
 */
async function withDigestSearch(task) {
  await SpecialPowers.pushPrefEnv({
    set: [
      [SEARCH_QUERY_ENDPOINT_PREF, "https://search.example.test/v1/search"],
      [SEARCH_QUERY_APIKEY_PREF, "mock-search-api-key"],
    ],
  });
  const mockSearchManager = new MockSearchManager();
  try {
    await task(mockSearchManager);
    mockSearchManager.assertAllRequestsHandled();
  } finally {
    mockSearchManager.rejectAllRequests();
    mockSearchManager.cleanupMocks();
    await SpecialPowers.popPrefEnv();
    await resetStore();
  }
}

/**
 * Answers the next search requests, telling a digest's domain search from its
 * open web search by whether the body has includeDomains.
 *
 * @param {MockSearchManager} mockSearchManager
 * @param {object} responses
 * @param {object} [responses.domain] - respond() options for the domain search.
 * @param {object} [responses.open] - respond() options for the open web search.
 * @returns {Promise<{domain?: object, open?: object}>} The parsed request
 *   bodies.
 */
async function answerDigestSearches(mockSearchManager, responses) {
  const bodies = {};
  for (let i = 0; i < Object.keys(responses).length; i++) {
    const search = await mockSearchManager.captureRequest();
    const body = JSON.parse(search.request.options.body);
    const kind = body.includeDomains ? "domain" : "open";
    Assert.ok(!bodies[kind], `Only one ${kind} search is sent`);
    bodies[kind] = body;
    const { response, ...options } = responses[kind];
    search.respond(response, options);
  }
  return bodies;
}

/**
 * Tests that the search query includes the title, then the description
 */
add_task(function test_build_search_query() {
  const title = "Tourist news in Lisbon";
  const description = "Give me general tourism news from Lisbon.";
  const query = DigestManager._buildSearchQuery({ title, description });

  const titleIndex = query.indexOf(title);
  const descriptionIndex = query.indexOf(description);
  Assert.notEqual(titleIndex, -1, "The query includes the title");
  Assert.notEqual(descriptionIndex, -1, "The query includes the description");
  Assert.less(
    titleIndex,
    descriptionIndex,
    "The title comes before the description"
  );
});

/**
 * Tests the single search for a digest without domains, on a first run
 */
add_task(async function test_fetch_digest_content_without_domains() {
  await withDigestSearch(async mockSearchManager => {
    const digest = await DigestStore.addDigest(makeDigestPartial());

    const before = Date.now();
    const contentPromise = DigestManager._fetchDigestContent(digest);
    const { open: body } = await answerDigestSearches(mockSearchManager, {
      open: {
        response: {
          results: [
            makeExaResult("https://first.example.com/"),
            // eslint-disable-next-line no-script-url
            makeExaResult("javascript:alert(1)"),
            makeExaResult(
              "https://stub.example.com/",
              "x".repeat(25) // MIN_SNIPPET_LENGTH, so not longer than it
            ),
            makeExaResult("https://second.example.com/"),
            makeExaResult(
              "https://long.example.com/",
              `  ${"word\n\t ".repeat(600)}`
            ),
          ],
        },
      },
    });
    const content = await contentPromise;
    const after = Date.now();

    const { startPublishedDate, ...rest } = body;
    Assert.deepEqual(
      rest,
      {
        query: DigestManager._buildSearchQuery(digest),
        max_results: 10,
        excludeDomains: DIGEST_EXCLUDED_DOMAINS,
      },
      "One open web search, excluding DIGEST_EXCLUDED_DOMAINS"
    );
    const start = Date.parse(startPublishedDate);
    Assert.greaterOrEqual(
      start,
      before - DIGEST_FIRST_RUN_LOOKBACK_MS,
      "A first run searches back DIGEST_FIRST_RUN_LOOKBACK_MS"
    );
    Assert.lessOrEqual(
      start,
      after - DIGEST_FIRST_RUN_LOOKBACK_MS,
      "A first run searches back DIGEST_FIRST_RUN_LOOKBACK_MS"
    );
    Assert.deepEqual(
      content.slice(0, 2),
      [
        makeSearchResult("https://first.example.com/"),
        makeSearchResult("https://second.example.com/"),
      ],
      "Results without an http(s) URL or a long enough snippet are dropped"
    );
    Assert.equal(content.length, 3, "The long result is kept");
    Assert.equal(
      content[2].snippet,
      `${"word ".repeat(600).slice(0, MAX_SNIPPET_LENGTH)}\u2026`,
      "A long snippet has its whitespace collapsed and is cut to MAX_SNIPPET_LENGTH"
    );
  });
});

/**
 * Tests the domain and open web searches for a digest with domains
 */
add_task(async function test_fetch_digest_content_with_domains() {
  await withDigestSearch(async mockSearchManager => {
    const lastRunTime = Date.UTC(2026, 10, 1, 8);
    const domains = ["news.example.com", "blog.example.com"];
    const digest = await DigestStore.addDigest(
      makeDigestPartial({ domains, last_run_time: lastRunTime })
    );

    const contentPromise = DigestManager._fetchDigestContent(digest);
    const bodies = await answerDigestSearches(mockSearchManager, {
      domain: {
        response: {
          results: [
            ...makeResults("news.example.com", 5, makeExaResult),
            ...makeResults("blog.example.com", 5, makeExaResult),
          ],
        },
      },
      open: {
        response: {
          results: makeResults("open.example.com", 10, makeExaResult),
        },
      },
    });
    const query = DigestManager._buildSearchQuery(digest);
    const startPublishedDate = new Date(lastRunTime).toISOString();
    Assert.deepEqual(
      bodies.domain,
      { query, max_results: 10, includeDomains: domains, startPublishedDate },
      "The domain search is limited to the digest's domains, since its last run"
    );
    Assert.deepEqual(
      bodies.open,
      {
        query,
        max_results: 10,
        excludeDomains: [...domains, ...DIGEST_EXCLUDED_DOMAINS],
        startPublishedDate,
      },
      "The open web search excludes the digest's domains and DIGEST_EXCLUDED_DOMAINS"
    );
    Assert.deepEqual(
      await contentPromise,
      [
        ...makeResults("news.example.com", 3),
        ...makeResults("blog.example.com", 3),
        ...makeResults("open.example.com", 4),
      ],
      "A full domain search keeps 6 domain results, 3 per site, and adds 4 open web results"
    );
  });
});

/**
 * Tests that a failed search only rejects when no other search succeeds
 */
add_task(async function test_fetch_digest_content_error() {
  await withDigestSearch(async mockSearchManager => {
    const isHttpError = status => error =>
      error.searchErrorCategory === "http_error" && error.httpStatus === status;

    const withoutDomains = await DigestStore.addDigest(makeDigestPartial());
    const singlePromise = DigestManager._fetchDigestContent(withoutDomains);
    await answerDigestSearches(mockSearchManager, {
      open: { response: "Unavailable", status: 503 },
    });
    await Assert.rejects(
      singlePromise,
      isHttpError(503),
      "A failed single search rejects with its category and status"
    );

    const withDomains = await DigestStore.addDigest(
      makeDigestPartial({ domains: ["news.example.com"] })
    );
    const domainResults = makeResults("news.example.com", 2, makeExaResult);
    const openResults = makeResults("open.example.com", 5, makeExaResult);

    let contentPromise = DigestManager._fetchDigestContent(withDomains);
    await answerDigestSearches(mockSearchManager, {
      domain: { response: "Unavailable", status: 503 },
      open: { response: { results: openResults } },
    });
    Assert.deepEqual(
      await contentPromise,
      makeResults("open.example.com", 5),
      "A failed domain search is backfilled from the open web"
    );

    contentPromise = DigestManager._fetchDigestContent(withDomains);
    await answerDigestSearches(mockSearchManager, {
      domain: { response: { results: domainResults } },
      open: { response: "Unavailable", status: 503 },
    });
    Assert.deepEqual(
      await contentPromise,
      makeResults("news.example.com", 2),
      "A failed open web search keeps the domain results"
    );

    contentPromise = DigestManager._fetchDigestContent(withDomains);
    await answerDigestSearches(mockSearchManager, {
      domain: { response: "Unavailable", status: 503 },
      open: { response: "Server error", status: 500 },
    });
    await Assert.rejects(
      contentPromise,
      isHttpError(503),
      "Both searches failing rejects with the domain search's error"
    );
  });
});

/**
 * Tests how domain and open web results are merged
 */
add_task(function test_merge_digest_content() {
  const open = makeResults("open.example.com", 10);
  // Each domain result is on its own site, so the per-site limit doesn't apply
  const domain = Array.from({ length: 10 }, (_, index) =>
    makeSearchResult(`https://site${index}.example.com/`)
  );
  for (const [numDomain, numOpen, expectedDomain, expectedOpen] of [
    [0, 10, 0, 10], // No domain results, just open web
    [2, 10, 2, 8], // 2 domain results and 10 open; should take the 2 domain and backfill 8 open
    [6, 10, 6, 4], // 6 domain results and 10 open; should take the 6 domain and backfill 4 open
    [8, 10, 6, 4], // 8 domain results and 10 open; should sample 6 domain and add 4 open
    [10, 10, 6, 4], // 10 domain results and 10 open; should sample 6 domain and add 4 open
    [1, 2, 1, 2], // 1 domain and 2 open; should take all
  ]) {
    Assert.deepEqual(
      DigestManager._mergeDigestContent(
        domain.slice(0, numDomain),
        open.slice(0, numOpen)
      ),
      [...domain.slice(0, expectedDomain), ...open.slice(0, expectedOpen)],
      `${numDomain} domain and ${numOpen} open web results give ${expectedDomain} + ${expectedOpen}`
    );
  }

  // Domain returns 10; open returns 1
  // Expect 6 domain results, the open result, then 3 more domain results
  Assert.deepEqual(
    DigestManager._mergeDigestContent(domain, open.slice(0, 1)),
    [...domain.slice(0, 6), open[0], ...domain.slice(6, 9)],
    "Remaining domain results fill a gap the open web search leaves"
  );

  // Domain returns 5 from one site and 1 from another
  // Expect at most 3 from the first site before open web results
  const news = makeResults("news.example.com", 5);
  const blog = makeResults("blog.example.com", 1);
  Assert.deepEqual(
    DigestManager._mergeDigestContent([...news, ...blog], open),
    [...news.slice(0, 3), ...blog, ...open.slice(0, 6)],
    "Domain results over the per-site limit give way to open web results"
  );
  Assert.deepEqual(
    DigestManager._mergeDigestContent([...news, ...blog], open.slice(0, 1)),
    [...news.slice(0, 3), ...blog, open[0], ...news.slice(3)],
    "Domain results over the per-site limit fill a gap after open web results"
  );

  // Both domain and open return the same URL, so it should only be there once
  Assert.deepEqual(
    DigestManager._mergeDigestContent(domain.slice(0, 2), [
      domain[0],
      ...open.slice(0, 2),
    ]),
    [...domain.slice(0, 2), ...open.slice(0, 2)],
    "A URL in both searches is kept once"
  );

  Assert.deepEqual(
    DigestManager._mergeDigestContent([], []),
    [],
    "No results from either search give none"
  );
});
