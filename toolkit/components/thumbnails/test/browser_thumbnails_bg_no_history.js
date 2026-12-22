/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Check that pages captured in the background are not added to history.
 * Clearing the thumbnails container doesn't remove visits, because there should
 * be none.
 */
add_task(async function thumbnails_bg_no_history() {
  registerCleanupFunction(() => PlacesUtils.history.clear());

  let finalURL = "https://example.com/redirected-no-history";
  let originalURL = bgTestPageURL({ redirect: finalURL });
  let captureOriginalPromise = bgAddPageThumbObserver(originalURL);
  let captureFinalPromise = bgAddPageThumbObserver(finalURL);
  await bgCapture(originalURL);
  await captureOriginalPromise;
  await captureFinalPromise;

  // Visits are stored in order, so once this one is stored any visit from the
  // capture would be too.
  let visitedURL =
    "https://example.com/browser/toolkit/components/thumbnails/test/background_red.html";
  let visitedPromise = PlacesTestUtils.waitForNotification(
    "page-visited",
    events => events.some(e => e.url == visitedURL)
  );
  await BrowserTestUtils.withNewTab(visitedURL, () => visitedPromise);

  for (let url of [originalURL, finalURL]) {
    Assert.ok(
      !(await PlacesTestUtils.isPageInDB(url)),
      `${url} should not be in history`
    );
  }

  removeThumbnail(originalURL);
  removeThumbnail(finalURL);
});
