/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Tests that a slow query embedding stops semantic history results for the
// rest of the urlbar search session, and that they come back in the next one.

const { getPlacesSemanticHistoryManager } = ChromeUtils.importESModule(
  "resource://gre/modules/PlacesSemanticHistoryManager.sys.mjs"
);

const SEMANTIC_URL = "https://semantic.example.com/";

async function hasSemanticResult() {
  let count = UrlbarTestUtils.getResultCount(window);
  for (let i = 0; i < count; i++) {
    let details = await UrlbarTestUtils.getDetailsOfResultAt(window, i);
    if (details.result.providerName == "UrlbarProviderSemanticHistorySearch") {
      return true;
    }
  }
  return false;
}

add_task(async function test_slow_embedding_stops_session() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["places.semanticHistory.featureGate", true],
      ["browser.urlbar.suggest.semanticHistory.minLength", 5],
    ],
  });
  let semanticManager = getPlacesSemanticHistoryManager();
  let sandbox = sinon.createSandbox();
  sandbox.stub(semanticManager, "canUseSemanticSearch").get(() => true);
  sandbox
    .stub(semanticManager, "hasSufficientEntriesForSearching")
    .resolves(true);
  let semanticResult = {
    id: 1,
    title: "Semantic page",
    url: SEMANTIC_URL,
    distance: 0.1,
    frecency: 100,
    lastVisit: Date.now() * 1000,
  };
  let inferStub = sandbox
    .stub(semanticManager, "infer")
    .callsFake(async (_context, _threshold, onSlowEmbedding) => {
      onSlowEmbedding();
      return { results: [semanticResult] };
    });
  Services.fog.testResetFOG();

  await UrlbarTestUtils.promiseAutocompleteResultPopup({
    window,
    value: "semantic query",
  });
  Assert.ok(
    await hasSemanticResult(),
    "The slow query still shows its semantic result"
  );
  Assert.equal(
    Glean.places.semanticHistorySearchStopped.testGetValue(),
    1,
    "The stop is counted"
  );

  await UrlbarTestUtils.promiseAutocompleteResultPopup({
    window,
    value: "semantic query again",
  });
  Assert.ok(
    !(await hasSemanticResult()),
    "No semantic result for the rest of the search session"
  );
  Assert.equal(inferStub.callCount, 1, "The query is not embedded again");

  await UrlbarTestUtils.promisePopupClose(window, () => gURLBar.blur());

  inferStub.callsFake(async () => ({ results: [semanticResult] }));
  await UrlbarTestUtils.promiseAutocompleteResultPopup({
    window,
    value: "semantic query",
  });
  Assert.ok(
    await hasSemanticResult(),
    "Semantic results come back in the next search session"
  );
  Assert.equal(inferStub.callCount, 2, "The query is embedded again");
  Assert.equal(
    Glean.places.semanticHistorySearchStopped.testGetValue(),
    1,
    "A fast embedding is not counted"
  );

  await UrlbarTestUtils.promisePopupClose(window, () => gURLBar.blur());
  sandbox.restore();
  await SpecialPowers.popPrefEnv();
  Services.prefs.clearUserPref("places.semanticHistory.initialized");
});
