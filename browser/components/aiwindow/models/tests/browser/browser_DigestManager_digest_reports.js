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
  DIGEST_STATUS,
  DIGEST_SCHEDULE_TYPE,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/memories/digests/DigestConstants.sys.mjs"
);
const { MAX_SNIPPET_LENGTH } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/search/SearchWorkflow.sys.mjs"
);
const { MODEL_FEATURES } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs"
);
const { MockEngineManager, MockSearchManager } = ChromeUtils.importESModule(
  "resource://testing-common/AIWindowTestUtils.sys.mjs"
);
const { SEARCH_QUERY_APIKEY_PREF, SEARCH_QUERY_ENDPOINT_PREF } =
  ChromeUtils.importESModule(
    "moz-src:///browser/components/aiwindow/models/Tools.sys.mjs"
  );
const { AITab } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/aitab/AITab.sys.mjs"
);
const { AITabStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/AITabStore.sys.mjs"
);
const { AITAB_PAGE_TYPES } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/AITabPageTypes.sys.mjs"
);
const { ConversationStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/ConversationStore.sys.mjs"
);
const { UrlTokenizer } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/UrlTokenizer.sys.mjs"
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
        max_results: 5,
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
          results: makeResults("news.example.com", 5, makeExaResult),
        },
      },
      open: {
        response: {
          results: makeResults("open.example.com", 5, makeExaResult),
        },
      },
    });
    const query = DigestManager._buildSearchQuery(digest);
    const startPublishedDate = new Date(lastRunTime).toISOString();
    Assert.deepEqual(
      bodies.domain,
      { query, max_results: 5, includeDomains: domains, startPublishedDate },
      "The domain search is limited to the digest's domains, since its last run"
    );
    Assert.deepEqual(
      bodies.open,
      {
        query,
        max_results: 5,
        excludeDomains: [...domains, ...DIGEST_EXCLUDED_DOMAINS],
        startPublishedDate,
      },
      "The open web search excludes the digest's domains and DIGEST_EXCLUDED_DOMAINS"
    );
    Assert.deepEqual(
      await contentPromise,
      [
        ...makeResults("news.example.com", 3),
        ...makeResults("open.example.com", 2),
      ],
      "A full domain search keeps 3 domain results and adds 2 open web results"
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
  const open = makeResults("open.example.com", 5);
  for (const [numDomain, numOpen, expectedDomain, expectedOpen] of [
    [0, 5, 0, 5], // No domain results, just open web
    [2, 5, 2, 3], // 2 domain results and 5 open; should take the 2 domain and backfill 3 open
    [3, 5, 3, 2], // 3 domain results and 5 open; should take the 3 domain and backfill 2 open
    [4, 5, 3, 2], // 4 domain results and 5 open; should sample 3 domain and add 2 open
    [5, 5, 3, 2], // 5 domain results and 5 open; should sample 3 domain and add 2 open
    [1, 2, 1, 2], // 1 domain and 2 open; should take all
  ]) {
    Assert.deepEqual(
      DigestManager._mergeDigestContent(
        makeResults("news.example.com", numDomain),
        open.slice(0, numOpen)
      ),
      [
        ...makeResults("news.example.com", expectedDomain),
        ...open.slice(0, expectedOpen),
      ],
      `${numDomain} domain and ${numOpen} open web results give ${expectedDomain} + ${expectedOpen}`
    );
  }

  // Domain returns 5; open returns 1
  // Expect 3 domain results, the open result, then a 4th domain result
  const domain = makeResults("news.example.com", 5);
  Assert.deepEqual(
    DigestManager._mergeDigestContent(domain, open.slice(0, 1)),
    [...domain.slice(0, 3), open[0], domain[3]],
    "Remaining domain results fill a gap the open web search leaves"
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

const REPORT_RESULTS = Object.freeze([
  {
    title: "Lisbon trams return to the Alfama",
    url: "https://news.example.com/trams",
    snippet: "Tram 28 runs through the Alfama again after a year of repairs.",
  },
  {
    title: "A new ferry to Cacilhas",
    url: "https://boats.example.com/ferry",
    snippet: "A faster ferry now crosses the Tagus to Cacilhas every hour.",
  },
]);

/**
 * Builds a surface the AI tab catalog accepts: a RankedTable with a row per
 * href, as the digest report prompt asks for.
 *
 * @param {string[]} hrefs - Row links, as the model writes them.
 * @returns {object}
 */
function makeReportSurface(hrefs) {
  return {
    components: [
      { id: "root", component: "Page", header: "hdr", children: ["digest"] },
      { id: "hdr", component: "Header", title: "Lisbon Tourism Digest" },
      {
        id: "digest",
        component: "RankedTable",
        columns: [
          { key: "headline", type: "text", role: "title" },
          { key: "summary", type: "text", role: "subtitle" },
        ],
        rows: { path: "/digest" },
      },
    ],
    dataModel: {
      digest: hrefs.map((href, index) => ({
        headline: `Headline ${index}`,
        summary: `Summary ${index}.`,
        href,
      })),
    },
  };
}

/**
 * The token the AI tab prompt gives `url`.
 *
 * @param {string} url
 * @returns {string}
 */
function urlToken(url) {
  return new UrlTokenizer().formatToken(url);
}

/**
 * Runs a task with the AI tab model mocked, then clears stored pages and
 * digests.
 *
 * @param {Function} task - Called with the MockEngineManager.
 */
async function withDigestReportModel(task) {
  const mockEngineManager = new MockEngineManager();
  try {
    await task(mockEngineManager);
    mockEngineManager.assertAllRequestsHandled();
  } finally {
    await mockEngineManager.cleanupMocks();
    await AITabStore.destroyDatabase();
    Services.prefs.clearUserPref(
      "browser.smartwindow.aiTabHistory.removeDatabaseOnStartup"
    );
    await resetStore();
  }
}

/**
 * Tests that a report is generated from the results and stored with its
 * citations
 */
add_task(async function test_create_digest_report_aitab() {
  await withDigestReportModel(async mockEngineManager => {
    const digest = await DigestStore.addDigest(makeDigestPartial());
    const urls = REPORT_RESULTS.map(({ url }) => url);

    const pagePromise = DigestManager._createDigestReportAITab(
      digest,
      REPORT_RESULTS
    );
    const { request, respond } = await mockEngineManager.captureRequest({
      purpose: MODEL_FEATURES.AITAB,
    });
    const prompt = JSON.stringify(request.args);
    for (const { title, snippet } of REPORT_RESULTS) {
      Assert.ok(prompt.includes(title), `The prompt includes "${title}"`);
      Assert.ok(prompt.includes(snippet), `The prompt includes "${snippet}"`);
    }
    Assert.ok(
      prompt.includes(digest.description),
      "The prompt includes the digest description"
    );
    respond(JSON.stringify(makeReportSurface(urls.map(urlToken))));

    const page = await pagePromise;
    const stored = await AITabStore.getBySlug(page.slug);
    Assert.equal(stored.uuid, page.uuid, "The returned page is stored");
    Assert.equal(
      stored.pageType,
      AITAB_PAGE_TYPES.DIGEST,
      "The page is a digest page"
    );
    Assert.deepEqual(
      stored.components.surface.dataModel.digest.map(({ href }) => href),
      urls,
      "Every row keeps the URL of the source it cites"
    );

    let conversation;
    await TestUtils.waitForCondition(async () => {
      conversation = await ConversationStore.findConversationById(
        page.toolConvId
      );
      return conversation;
    }, "The generation conversation is stored");
    Assert.deepEqual(
      [...conversation.seenUrls],
      urls,
      "The result URLs are seen URLs"
    );
    Assert.deepEqual(
      [...conversation.serpUrlsForAnonymousFetch],
      urls,
      "The result URLs are search results, so they can be fetched anonymously"
    );
    Assert.ok(
      conversation.securityProperties.untrustedInput,
      "The generation conversation is flagged as holding untrusted input"
    );
  });
});

/**
 * Tests that a row linking anything other than a result is dropped
 */
add_task(async function test_create_digest_report_aitab_drops_unknown_links() {
  await withDigestReportModel(async mockEngineManager => {
    const digest = await DigestStore.addDigest(makeDigestPartial());
    const [cited] = REPORT_RESULTS;

    const pagePromise = DigestManager._createDigestReportAITab(
      digest,
      REPORT_RESULTS
    );
    await mockEngineManager.respondTo({
      purpose: MODEL_FEATURES.AITAB,
      response: JSON.stringify(
        makeReportSurface([
          urlToken(cited.url),
          urlToken("https://unknown.example.com/story"),
          "https://unknown.example.com/raw",
        ])
      ),
    });

    const page = await pagePromise;
    Assert.deepEqual(
      page.components.surface.dataModel.digest.map(({ href }) => href),
      [cited.url],
      "Only the row citing a result is kept"
    );
  });
});

/**
 * Tests that a failed generation stores no page
 */
add_task(async function test_create_digest_report_aitab_error() {
  await withDigestReportModel(async mockEngineManager => {
    const digest = await DigestStore.addDigest(makeDigestPartial());
    const createSpy = sinon.spy(AITabStore, "create");
    try {
      for (const [response, description] of [
        [{ error: "the sources have nothing to report" }, "A model error"],
        [
          {
            components: [
              { id: "root", component: "Page", header: "hdr", children: [] },
              { id: "hdr", component: "Banner" },
            ],
          },
          "A surface that fails validation",
        ],
      ]) {
        const pagePromise = DigestManager._createDigestReportAITab(
          digest,
          REPORT_RESULTS
        );
        await mockEngineManager.respondTo({
          purpose: MODEL_FEATURES.AITAB,
          response: JSON.stringify(response),
        });
        Assert.strictEqual(
          await pagePromise,
          null,
          `${description} returns null`
        );
      }
      Assert.ok(createSpy.notCalled, "No page is stored");
    } finally {
      createSpy.restore();
    }
  });
});

/**
 * Runs a task with search mocked, and DigestManager._createDigestReportAITab
 * and AITab.deletePage stubbed.
 *
 * @param {Function} task - Called with the MockSearchManager and the
 *   _createDigestReportAITab and deletePage stubs.
 */
async function withDigestReportStub(task) {
  await withDigestSearch(async mockSearchManager => {
    const createReportAITab = sinon.stub(
      DigestManager,
      "_createDigestReportAITab"
    );
    const deletePage = sinon.stub(AITab, "deletePage").resolves(true);
    try {
      await task(mockSearchManager, createReportAITab, deletePage);
    } finally {
      createReportAITab.restore();
      deletePage.restore();
    }
  });
}

/**
 * Tests that an unknown digest is not searched or generated
 */
add_task(async function test_generate_digest_report_unknown_id() {
  await withDigestReportStub(async (mockSearchManager, createReportAITab) => {
    Assert.strictEqual(
      await DigestManager.generateDigestReport("unknown"),
      null,
      "Returns null for an unknown id"
    );
    Assert.equal(mockSearchManager.requests.length, 0, "No search is sent");
    Assert.ok(createReportAITab.notCalled, "No report is generated");
  });
});

/**
 * Tests that a generated report is saved on the digest, with its run times
 */
add_task(async function test_generate_digest_report() {
  await withDigestReportStub(async (mockSearchManager, createReportAITab) => {
    for (const [overrides, scheduled] of [
      [{ status: DIGEST_STATUS.ENABLED }, true],
      [
        {
          status: DIGEST_STATUS.ENABLED,
          schedule: { type: DIGEST_SCHEDULE_TYPE.ON_DEMAND },
        },
        false,
      ],
      [{}, false],
    ]) {
      const digest = await DigestStore.addDigest(makeDigestPartial(overrides));
      const page = { slug: `report-${digest.id}` };
      createReportAITab.resetHistory();
      createReportAITab.resolves(page);

      const before = Date.now();
      const reportPromise = DigestManager.generateDigestReport(digest.id);
      const search = await mockSearchManager.captureRequest();
      const searchTime = Date.now();
      search.respond({
        results: makeResults("news.example.com", 2, makeExaResult),
      });
      Assert.strictEqual(await reportPromise, page, "Returns the stored page");

      Assert.ok(createReportAITab.calledOnce, "One report is generated");
      Assert.deepEqual(
        createReportAITab.firstCall.args,
        [digest, makeResults("news.example.com", 2)],
        "The report is generated for the digest from its search results"
      );

      const updated = await DigestManager.getDigestById(digest.id);
      Assert.equal(updated.ai_tab_slug, page.slug, "The digest links the page");
      Assert.ok(updated.unread, "The digest is unread");
      Assert.greaterOrEqual(
        updated.last_run_time,
        before,
        "last_run_time is from this run"
      );
      Assert.lessOrEqual(
        updated.last_run_time,
        searchTime,
        "last_run_time is taken before the search"
      );
      Assert.equal(
        updated.next_run_time,
        scheduled
          ? DigestManager.computeNextRunTime(
              digest.schedule,
              updated.last_run_time
            )
          : null,
        scheduled
          ? "An enabled digest with a schedule is scheduled again"
          : `${digest.status} digest with a ${digest.schedule.type} schedule is not scheduled`
      );
    }
  });
});

/**
 * Tests that a pull without content counts as a run without a report
 */
add_task(async function test_generate_digest_report_empty_pull() {
  await withDigestReportStub(async (mockSearchManager, createReportAITab) => {
    const digest = await DigestStore.addDigest(
      makeDigestPartial({ status: DIGEST_STATUS.ENABLED })
    );

    const before = Date.now();
    const reportPromise = DigestManager.generateDigestReport(digest.id);
    await answerDigestSearches(mockSearchManager, {
      open: {
        response: {
          results: [
            // eslint-disable-next-line no-script-url
            makeExaResult("javascript:alert(1)"),
            makeExaResult("https://stub.example.com/", "Too short"),
          ],
        },
      },
    });
    Assert.strictEqual(await reportPromise, null, "Returns null");
    Assert.ok(createReportAITab.notCalled, "No report is generated");

    const updated = await DigestManager.getDigestById(digest.id);
    Assert.greaterOrEqual(
      updated.last_run_time,
      before,
      "The empty pull counts as a run"
    );
    Assert.equal(
      updated.next_run_time,
      DigestManager.computeNextRunTime(digest.schedule, updated.last_run_time),
      "The digest is scheduled for its next run"
    );
    Assert.ok(!updated.unread, "The digest is still read");
    Assert.strictEqual(updated.ai_tab_slug, null, "No page is linked");
  });
});

/**
 * Tests that a failed generation leaves the digest unchanged
 */
add_task(async function test_generate_digest_report_generation_failure() {
  await withDigestReportStub(async (mockSearchManager, createReportAITab) => {
    const digest = await DigestStore.addDigest(
      makeDigestPartial({ status: DIGEST_STATUS.ENABLED })
    );
    createReportAITab.resolves(null);

    const reportPromise = DigestManager.generateDigestReport(digest.id);
    await answerDigestSearches(mockSearchManager, {
      open: {
        response: {
          results: makeResults("news.example.com", 2, makeExaResult),
        },
      },
    });
    Assert.strictEqual(await reportPromise, null, "Returns null");
    Assert.ok(createReportAITab.calledOnce, "A report was attempted");
    Assert.deepEqual(
      await DigestManager.getDigestById(digest.id),
      digest,
      "The digest is unchanged"
    );
  });
});

/**
 * Tests that a failed search rejects and leaves the digest unchanged
 */
add_task(async function test_generate_digest_report_search_error() {
  await withDigestReportStub(async (mockSearchManager, createReportAITab) => {
    const isHttpError = error =>
      error.searchErrorCategory === "http_error" && error.httpStatus === 503;

    for (const [overrides, responses] of [
      [{}, { open: { response: "Unavailable", status: 503 } }],
      [
        { domains: ["news.example.com"] },
        {
          domain: { response: "Unavailable", status: 503 },
          open: { response: "Server error", status: 500 },
        },
      ],
    ]) {
      const digest = await DigestStore.addDigest(makeDigestPartial(overrides));
      const reportPromise = DigestManager.generateDigestReport(digest.id);
      await answerDigestSearches(mockSearchManager, responses);
      await Assert.rejects(
        reportPromise,
        isHttpError,
        "Rejects with the search error"
      );
      Assert.deepEqual(
        await DigestManager.getDigestById(digest.id),
        digest,
        "The digest is unchanged"
      );
    }
    Assert.ok(createReportAITab.notCalled, "No report is generated");
  });
});

/**
 * Tests that a second run searches from the first, links its own page and
 * deletes the first run's page
 */
add_task(async function test_generate_digest_report_second_run() {
  await withDigestReportStub(
    async (mockSearchManager, createReportAITab, deletePage) => {
      const digest = await DigestStore.addDigest(
        makeDigestPartial({ status: DIGEST_STATUS.ENABLED })
      );
      const results = makeResults("news.example.com", 2, makeExaResult);
      const run = async slug => {
        createReportAITab.resolves({ slug });
        const reportPromise = DigestManager.generateDigestReport(digest.id);
        const { open: body } = await answerDigestSearches(mockSearchManager, {
          open: { response: { results } },
        });
        await reportPromise;
        return body;
      };

      await run("first-report");
      Assert.ok(deletePage.notCalled, "A first run has no page to delete");
      const { last_run_time: firstRunTime } = await DigestManager.getDigestById(
        digest.id
      );

      const body = await run("second-report");
      Assert.equal(
        body.startPublishedDate,
        new Date(firstRunTime).toISOString(),
        "The second run searches from the first run"
      );
      Assert.equal(
        (await DigestManager.getDigestById(digest.id)).ai_tab_slug,
        "second-report",
        "The digest links the second run's page"
      );
      Assert.deepEqual(
        deletePage.args,
        [["first-report"]],
        "The first run's page is deleted"
      );

      deletePage.rejects(new Error("Could not delete"));
      await run("third-report");
      Assert.equal(
        (await DigestManager.getDigestById(digest.id)).ai_tab_slug,
        "third-report",
        "A failed deletion still links the new page"
      );
    }
  );
});
