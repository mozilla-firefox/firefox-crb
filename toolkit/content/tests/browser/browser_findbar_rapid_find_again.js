/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Bug 1811793: Repeating "find again" faster than the matches count can be
// computed must not leave the findbar status empty.

const FRAME_URI =
  "data:text/html,<body>" + "<p>foo bar baz</p>".repeat(3) + "</body>";
const TEST_URI =
  "data:text/html,<body><p>ba top</p>" +
  `<iframe src='${FRAME_URI}'></iframe>` +
  `<iframe src='${FRAME_URI}'></iframe></body>`;
const EXPECTED_TOTAL = 13;

async function runRapidFindAgain(findbar, presses) {
  let results = [];
  let original = findbar.onMatchesCountResult;
  findbar.onMatchesCountResult = function (result) {
    results.push(result.total);
    return original.call(this, result);
  };

  for (let i = 0; i < presses; i++) {
    findbar.onFindAgainCommand(false);
    // The presses must overlap the previous request's matches count, so they
    // can't wait for its reply.
    // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
    await new Promise(resolve => setTimeout(resolve, 5));
  }

  // Replies to superseded requests can arrive after the final one, so do one
  // more round trip before inspecting what was reported.
  let before = results.length;
  findbar.onFindAgainCommand(false);
  await TestUtils.waitForCondition(
    () => results.length > before && results.at(-1) == EXPECTED_TOTAL,
    "Waiting for the final matches count"
  );

  findbar.onMatchesCountResult = original;
  Assert.deepEqual(
    results.filter(total => total != EXPECTED_TOTAL),
    [],
    "No partial or empty matches count was reported"
  );
  Assert.ok(!findbar._foundMatches.hidden, "The matches count is shown");
}

add_task(async function test_rapid_find_again() {
  for (let modalHighlight of [false, true]) {
    await SpecialPowers.pushPrefEnv({
      set: [["findbar.modalHighlight", modalHighlight]],
    });
    await BrowserTestUtils.withNewTab(TEST_URI, async () => {
      let findbar = await gBrowser.getFindBar();
      findbar.open();
      findbar.toggleHighlight(true);
      findbar._findField.value = "ba";
      findbar._find();
      await TestUtils.waitForCondition(
        () => !findbar._foundMatches.hidden,
        "Waiting for the initial matches count"
      );

      await runRapidFindAgain(findbar, 6);
      findbar.close();
    });
    await SpecialPowers.popPrefEnv();
  }
});

// Frames answer a matches count request independently, so the replies to a
// superseded request can be partial and can arrive after those of its successor.
add_task(async function test_superseded_partial_counts_ignored() {
  await SpecialPowers.pushPrefEnv({
    set: [["findbar.modalHighlight", false]],
  });
  await BrowserTestUtils.withNewTab(TEST_URI, async browser => {
    let finder = browser.finder;
    let totals = [];
    let listener = {
      onMatchesCountResult(result) {
        totals.push(result.total);
      },
    };
    finder.addResultListener(listener);

    let requests = [];
    let originalSend = finder.sendQueryToContext;
    finder.sendQueryToContext = () =>
      new Promise(resolve => requests.at(-1).push(resolve));

    let request = () => {
      requests.push([]);
      finder.requestMatchesCount("ba", {});
      return requests.at(-1);
    };
    let count = total => ({ total, current: 1, limit: 1000 });

    let first = request();
    let second = request();
    Assert.greater(first.length, 1, "The page has several frames");

    for (let resolve of second) {
      resolve(count(1));
    }
    // The top frame answered the first request before the second one reached
    // the other frames, which then returned null for it.
    first[0](count(1));
    for (let resolve of first.slice(1)) {
      resolve(null);
    }
    await TestUtils.waitForTick();
    await TestUtils.waitForTick();

    finder.sendQueryToContext = originalSend;
    finder.removeResultListener(listener);

    Assert.deepEqual(
      totals,
      [second.length],
      "Only the count of the latest request was reported"
    );
  });
  await SpecialPowers.popPrefEnv();
});
