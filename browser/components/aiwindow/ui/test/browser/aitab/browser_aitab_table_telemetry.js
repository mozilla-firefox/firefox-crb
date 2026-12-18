/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

describe("Smart Page table sorting telemetry", () => {
  const slug = "table_sort_telemetry";

  usePrefs([
    ["browser.smartwindow.aitab.enabled", true],
    ["browser.toolbars.bookmarks.visibility", "never"],
  ]);
  useTelemetry();

  beforeEach(async () => {
    await AITabStore.destroyDatabase();
    await AITabStore.create(makeAITabWithRankedTable(slug));
  });

  afterEach(async () => {
    await AITabStore.destroyDatabase();
  });

  it("records one event for each sort heading activation", async () => {
    await BrowserTestUtils.withNewTab(
      `about:smartpage?page=${slug}`,
      async browser => {
        await TestUtils.waitForCondition(
          () => Glean.smartWindow.aitabView.testGetValue()?.length,
          "The initial view is recorded"
        );

        const sortMetric = Glean.smartWindow.aitabTableSort;
        Assert.ok(
          !sortMetric.testGetValue(),
          "Opening the page records no sort"
        );

        await SpecialPowers.spawn(browser, [], async () => {
          const buttons = await ContentTaskUtils.waitForCondition(() => {
            const table = content.document
              .querySelector("aitab-page")
              ?.shadowRoot?.querySelector("aitab-table");
            const headings =
              table?.shadowRoot?.querySelectorAll("thead moz-button");
            return headings?.length === 2 ? headings : null;
          }, "The two sort headings render");
          const [nameHeading, ratingHeading] = Array.from(
            buttons,
            button => button.wrappedJSObject
          );
          await Promise.all([
            nameHeading.updateComplete,
            ratingHeading.updateComplete,
          ]);

          ratingHeading.click();
          ratingHeading.click();
          ratingHeading.click();
          nameHeading.click();
        });

        const expected = [
          { column_type: "rating", goal: "max", sort_state: "best_first" },
          { column_type: "rating", goal: "max", sort_state: "reversed" },
          { column_type: "rating", goal: "max", sort_state: "model_order" },
          { column_type: "text", goal: "none", sort_state: "best_first" },
        ];
        await TestUtils.waitForCondition(
          () => sortMetric.testGetValue()?.length >= expected.length,
          "The sort events are recorded"
        );
        const events = sortMetric.testGetValue();
        Assert.equal(events.length, expected.length, "One event per click");
        Assert.deepEqual(
          events.map(event => event.extra),
          expected,
          "The sort extras match the clicks in order"
        );
        Assert.equal(
          Glean.smartWindow.aitabView.testGetValue().length,
          1,
          "Sorting does not record additional views"
        );
      }
    );
  });
});
