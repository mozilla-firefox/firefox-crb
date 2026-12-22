/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Bug 1811793: A matches count request that a newer one has superseded must
// neither be reported over the newer one nor take its result.

const FRAME_URI = "data:text/html,<body><p>ba</p></body>";
const FRAMES_URI =
  "data:text/html,<body><p>ba top</p>" +
  `<iframe src='${FRAME_URI}'></iframe>` +
  `<iframe src='${FRAME_URI}'></iframe></body>`;

const SPARSE_MATCHES = 300;
// The filler makes the iterator take long enough to still be going through the
// page when a second request is made.
const SPARSE_URI =
  "data:text/html,<body>" +
  ("<p>ba</p>" + "<p>qqqqqqqqqqqqqqqqqqqqqqqqqqqq</p>".repeat(100)).repeat(
    SPARSE_MATCHES
  );

const count = total => ({ total, current: 1, limit: 1000 });

// A finder listener that passes the matches count results to `onCount`.
function countListener(onCount) {
  return {
    onMatchesCountResult: onCount,
    onHighlightFinished() {},
    onFindResult() {},
    onCurrentSelection() {},
    onModalHighlightChange() {},
  };
}

// Runs `task` on a page with several frames, where the replies of each frame to
// the matches count requests are controlled by the test.
//
// `task` gets `request(fn)`, which calls `fn` and returns the reply functions
// of the frame queries that it sent, `totals` with the totals that were
// reported, and `settle()` to let the pending replies get processed.
async function withControlledFrameReplies(task) {
  await BrowserTestUtils.withNewTab(FRAMES_URI, async browser => {
    let finder = browser.finder;
    let totals = [];
    finder.addResultListener(
      countListener(result => totals.push(result.total))
    );

    let queries = [];
    finder.sendQueryToContext = () =>
      new Promise(resolve => queries.at(-1).push(resolve));

    let request = fn => {
      queries.push([]);
      fn(finder);
      let replies = queries.at(-1);
      Assert.greater(replies.length, 1, "The page has several frames");
      return replies;
    };
    let settle = async () => {
      await TestUtils.waitForTick();
      await TestUtils.waitForTick();
    };

    await task({ request, totals, settle });
  });
}

add_task(async function test_superseded_partial_counts_ignored() {
  await withControlledFrameReplies(async ({ request, totals, settle }) => {
    let first = request(finder => finder.requestMatchesCount("ba", {}));
    let second = request(finder => finder.requestMatchesCount("ba", {}));

    for (let reply of second) {
      reply(count(1));
    }
    // The top frame answered the first request
    // before the second one reached the other frames,
    // which then returned null for it.
    first[0](count(1));
    for (let reply of first.slice(1)) {
      reply(null);
    }
    await settle();

    Assert.deepEqual(
      totals,
      [second.length],
      "Only the count of the latest request was reported"
    );
  });
});

// The frames' replies to a request of one kind can be partial because a newer
// request of another kind superseded it.
add_task(async function test_superseded_request_of_other_kind_ignored() {
  await withControlledFrameReplies(async ({ request, totals, settle }) => {
    let find = request(finder =>
      finder.updateHighlightAndMatchCount({
        list: finder.gatherBrowsingContexts(finder.browsingContext),
        message: "Finder:UpdateHighlightAndMatchCount",
        args: {
          searchString: "ba",
          result: Ci.nsITypeAheadFind.FIND_FOUND,
          useSubFrames: false,
        },
        foundBrowsingContextId: -1,
        doHighlight: true,
        doMatchCount: true,
      })
    );
    let recount = request(finder => finder.requestMatchesCount("ba", {}));

    for (let reply of recount) {
      reply(count(1));
    }
    find[0](count(1));
    for (let reply of find.slice(1)) {
      reply(null);
    }
    await settle();

    Assert.deepEqual(
      totals,
      [recount.length],
      "Only the count of the latest request was reported"
    );
  });
});

// A count with snippets is requested right after a find, which then requests
// its own count. The frames answer the first one with null, as the second one
// supersedes it, but the second one still reports the snippets.
add_task(async function test_snippets_requested_right_after_find() {
  // The second request must reach the frames before the iterator has started.
  await SpecialPowers.pushPrefEnv({ set: [["findbar.iteratorTimeout", 500]] });
  await BrowserTestUtils.withNewTab(FRAMES_URI, async browser => {
    let finder = browser.finder;
    let results = [];
    finder.addResultListener(countListener(result => results.push(result)));

    finder.fastFind("ba", false, false);
    finder.requestMatchesCount("ba", { linksOnly: false, contextRange: 30 });
    await TestUtils.waitForCondition(
      () => results.some(result => result.total),
      "Waiting for the matches count"
    );

    Assert.deepEqual(
      results.map(result => result.total),
      [3],
      "Only the full count was reported"
    );
    Assert.equal(results[0].snippets.length, 3, "The snippets were reported");
  });
});

add_task(async function test_newest_request_keeps_its_count() {
  await BrowserTestUtils.withNewTab(SPARSE_URI, async browser => {
    let total = await SpecialPowers.spawn(
      browser,
      [SPARSE_MATCHES],
      async matches => {
        let { finder } = content.windowGlobalChild.getActor("Finder");
        finder.fastFind("ba", false, false);

        let first = finder.requestMatchesCount("ba", {});
        await ContentTaskUtils.waitForCondition(
          () =>
            finder.iterator.running &&
            finder.iterator.ranges.length &&
            finder.iterator.ranges.length < matches,
          "Waiting for the iterator to be partway through the page",
          // Poll often, so that the iterator can't get through the page
          // between two checks.
          1,
          5000
        );
        let second = finder.requestMatchesCount("ba", {});
        await first;
        return (await second)?.total;
      }
    );
    Assert.equal(
      total,
      SPARSE_MATCHES,
      "The newest request reported the full count"
    );
  });
});
