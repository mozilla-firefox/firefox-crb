/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

// Mochitest serves the source and destination on two local HTTPS origins.
const DESTINATION_URL =
  "https://example.com/document-builder.sjs?html=Destination";
const SOURCE_URL = `https://example.org/document-builder.sjs?html=${encodeURIComponent(
  `<a id="link" href="${DESTINATION_URL}">Open destination</a>`
)}`;

describe("Opening a link in a background tab", () => {
  let sourceTab;
  let destinationTab;

  beforeEach(async () => {
    sourceTab = await BrowserTestUtils.openNewForegroundTab(
      gBrowser,
      SOURCE_URL
    );
  });

  afterEach(async () => {
    if (destinationTab) {
      await BrowserTestUtils.removeTab(destinationTab);
      destinationTab = null;
    }
    if (sourceTab) {
      await BrowserTestUtils.removeTab(sourceTab);
      sourceTab = null;
    }
  });

  for (const [gesture, mouseEvent] of [
    ["middle-click", { button: 1 }],
    ["Ctrl/Cmd-click", { accelKey: true }],
  ]) {
    it(`opens the destination in the background after ${gesture}`, async () => {
      const tabOpened = BrowserTestUtils.waitForNewTab(gBrowser, null, true);
      await BrowserTestUtils.synthesizeMouseAtCenter(
        "#link",
        mouseEvent,
        sourceTab.linkedBrowser
      );
      destinationTab = await tabOpened;

      Assert.equal(
        gBrowser.selectedTab,
        sourceTab,
        "The source tab remains selected"
      );
      Assert.equal(
        destinationTab.linkedBrowser.currentURI.spec,
        DESTINATION_URL,
        "The new tab loads the link destination"
      );
    });
  }
});
