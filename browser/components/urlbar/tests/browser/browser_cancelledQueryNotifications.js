/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

// Tests that the child controller keeps a cancelled query's results away from
// the listeners. Over the actor message path, results can already be on their
// way when closing the view cancels their query. Acting on them would reopen
// the view with the old heuristic result selected, and Enter would pick it.

"use strict";

add_task(async function cancelledQueryResultsKeepTheViewClosed() {
  let cancelled = await UrlbarTestUtils.promiseAutocompleteResultPopup({
    window,
    value: "example",
  });
  Assert.ok(gURLBar.view.isOpen, "The view is open");

  gURLBar.view.close();
  Assert.ok(!gURLBar.view.isOpen, "The view is closed");

  info("Deliver the cancelled query's remaining notifications");
  gURLBar.controller.notify("onQueryResults", cancelled);
  gURLBar.controller.notify("onQueryFinished", cancelled);

  Assert.ok(!gURLBar.view.isOpen, "The view is still closed");

  await UrlbarTestUtils.promiseAutocompleteResultPopup({
    window,
    value: "example",
  });
  Assert.ok(gURLBar.view.isOpen, "A new query opens the view");

  await UrlbarTestUtils.promisePopupClose(window);
});

add_task(async function cancelledQueryEndKeepsFrozenRows() {
  let cancelled = await UrlbarTestUtils.promiseAutocompleteResultPopup({
    window,
    value: "example",
  });
  let rows = [...UrlbarTestUtils.getResultsContainer(window).children];
  Assert.greater(rows.length, 0, "The view has rows");

  // Replay the start of the query, so the view has none of its results when
  // moving the selection freezes the rows.
  gURLBar.controller.notify("onQueryStarted", cancelled);
  EventUtils.synthesizeKey("KEY_ArrowDown");

  let notifications = [];
  let listener = {
    onQueryCancelled: () => notifications.push("cancelled"),
    onQueryFinished: () => notifications.push("finished"),
  };
  gURLBar.controller.addListener(listener);

  info("Deliver the end of the query that moving the selection cancelled");
  gURLBar.controller.notify("onQueryFinished", cancelled);
  gURLBar.controller.removeListener(listener);

  Assert.deepEqual(
    notifications,
    ["cancelled", "finished"],
    "The query is reported as cancelled before it ends"
  );

  Assert.ok(gURLBar.view.isOpen, "The view is still open");
  Assert.deepEqual(
    [...UrlbarTestUtils.getResultsContainer(window).children],
    rows,
    "The rows are still there"
  );

  await UrlbarTestUtils.promisePopupClose(window);
});
