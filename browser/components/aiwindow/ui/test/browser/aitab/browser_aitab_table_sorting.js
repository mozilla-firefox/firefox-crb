/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const NAME_COLUMN = { key: "name", type: "text", role: "title" };
const VALUE_COLUMN = { key: "value", label: "Value" };

useFilePrefs([["browser.toolbars.bookmarks.visibility", "never"]]);

describe("aitab-table sorting", () => {
  let browser;

  beforeEach(async () => {
    const tab = await openComponentTestPage(
      "page/test_aitab_table_page.html",
      "aitab-table"
    );
    browser = tab.linkedBrowser;
  });

  it("sorts numbers through ascending, descending, and model order", async () => {
    await setTableProps(browser, {
      columns: [NAME_COLUMN, { ...VALUE_COLUMN, type: "number" }],
      rows: [
        { name: "Middle", value: 20 },
        { name: "Highest", value: 100 },
        { name: "Lowest", value: 3 },
      ],
    });
    assertSortState(browser, ["Middle", "Highest", "Lowest"], [null, null]);

    await activateSortHeader(browser, 1);

    assertSortState(
      browser,
      ["Lowest", "Middle", "Highest"],
      [null, "ascending"],
      {
        id: "ai-tab-table-sort-status-ascending",
        args: { column: "Value" },
      }
    );

    await activateSortHeader(browser, 1);

    assertSortState(
      browser,
      ["Highest", "Middle", "Lowest"],
      [null, "descending"],
      {
        id: "ai-tab-table-sort-status-descending",
        args: { column: "Value" },
      }
    );

    await activateSortHeader(browser, 1);

    assertSortState(browser, ["Middle", "Highest", "Lowest"], [null, null], {
      id: "ai-tab-table-sort-status-restored",
      args: null,
    });
  });

  it("sorts currency and keeps ties, text, and blanks in their original position", async () => {
    await setTableProps(browser, {
      columns: [
        NAME_COLUMN,
        { ...VALUE_COLUMN, type: "currency", goal: "min" },
      ],
      rows: [
        { name: "First text", value: "$142 / night" },
        { name: "First tie", value: 100 },
        { name: "Missing" },
        { name: "Lowest", value: 7.5 },
        { name: "Second tie", value: 100 },
        { name: "Second text", value: "Call for a quote" },
        { name: "Blank", value: "" },
      ],
    });

    await activateSortHeader(browser, 1);

    assertSortState(
      browser,
      [
        "Lowest",
        "First tie",
        "Second tie",
        "First text",
        "Second text",
        "Missing",
        "Blank",
      ],
      [null, "ascending"]
    );

    await activateSortHeader(browser, 1);

    assertSortState(
      browser,
      [
        "First tie",
        "Second tie",
        "Lowest",
        "First text",
        "Second text",
        "Missing",
        "Blank",
      ],
      [null, "descending"]
    );
  });

  it("sorts ratings highest first with goal max and then reverses them", async () => {
    await setTableProps(browser, {
      columns: [
        NAME_COLUMN,
        { ...VALUE_COLUMN, type: "rating", max: 10, goal: "max" },
      ],
      rows: [
        { name: "Medium", value: 8.5 },
        { name: "Low", value: 3 },
        { name: "High", value: 10 },
      ],
    });

    await activateSortHeader(browser, 1);

    assertSortState(browser, ["High", "Medium", "Low"], [null, "descending"]);

    await activateSortHeader(browser, 1);

    assertSortState(browser, ["Low", "Medium", "High"], [null, "ascending"]);
  });

  it("sorts date-only and date-time values chronologically", async () => {
    await setTableProps(browser, {
      columns: [NAME_COLUMN, { ...VALUE_COLUMN, type: "date" }],
      rows: [
        { name: "Later", value: "2026-12-11T22:00:00-02:00" },
        { name: "Text", value: "On request" },
        { name: "Earlier", value: "2026-12-12T00:30:00+02:00" },
        { name: "Date only", value: "2026-12-11" },
      ],
    });

    await activateSortHeader(browser, 1);

    assertSortState(
      browser,
      ["Date only", "Earlier", "Later", "Text"],
      [null, "ascending"]
    );

    await activateSortHeader(browser, 1);

    assertSortState(
      browser,
      ["Later", "Earlier", "Date only", "Text"],
      [null, "descending"]
    );
  });

  it("sorts the first column by title only and using numeric collation", async () => {
    await setTableProps(browser, {
      columns: [
        NAME_COLUMN,
        { key: "subtitle", type: "text", role: "subtitle" },
      ],
      rows: [
        { name: "Item 10", subtitle: "A" },
        { name: "Item 2", subtitle: "Z" },
        { name: "Item 3", subtitle: "M" },
      ],
    });

    await activateSortHeader(browser, 0);

    assertSortState(browser, ["Item 2", "Item 3", "Item 10"], ["ascending"]);
  });

  it("sorts a different column with Enter and keeps focus on its button", async () => {
    await setTableProps(browser, {
      columns: [NAME_COLUMN, { ...VALUE_COLUMN, type: "number", goal: "max" }],
      rows: [
        { name: "Beta", value: 2 },
        { name: "Charlie", value: 3 },
        { name: "Alpha", value: 1 },
      ],
    });

    await activateSortHeader(browser, 0);

    assertSortState(browser, ["Alpha", "Beta", "Charlie"], ["ascending", null]);

    const table = browser.contentDocument.getElementById("table");
    const button = table.shadowRoot.querySelector(
      "thead th:nth-child(2) moz-button"
    );
    await button.updateComplete;
    button.focus();
    EventUtils.synthesizeKey("KEY_Enter", {}, browser.contentWindow);
    await table.updateComplete;

    assertSortState(
      browser,
      ["Charlie", "Beta", "Alpha"],
      [null, "descending"]
    );
    Assert.equal(
      table.shadowRoot.activeElement,
      button,
      "Focus stays on the sort button"
    );
  });
});

/**
 * Activates a column's sort button and waits for the table to render.
 *
 * @param {Browser} browser
 * @param {number} index The zero-based visible column index.
 */
async function activateSortHeader(browser, index) {
  await browser.contentWindow.customElements.whenDefined("moz-button");
  const table = browser.contentDocument.getElementById("table");
  const button = table.shadowRoot.querySelectorAll("thead moz-button")[index];
  await button.updateComplete;
  EventUtils.synthesizeMouseAtCenter(button, {}, browser.contentWindow);
  await table.updateComplete;
}

/**
 * Checks the rendered row order, sort state, and optional status announcement.
 *
 * @param {Browser} browser
 * @param {string[]} names The visible row titles in order.
 * @param {Array<?string>} directions The aria-sort value of each header.
 * @param {object} [announcement] The expected Fluent message ID and arguments.
 */
function assertSortState(browser, names, directions, announcement = null) {
  const { contentDocument } = browser;
  const shadow = contentDocument.getElementById("table").shadowRoot;
  Assert.deepEqual(
    [...shadow.querySelectorAll("tbody .aitab-table-name")].map(
      name => name.textContent
    ),
    names,
    "Rows are rendered in the expected order"
  );
  Assert.deepEqual(
    [...shadow.querySelectorAll("thead th")].map(header =>
      header.getAttribute("aria-sort")
    ),
    directions,
    "Only the sorted header exposes its direction"
  );
  if (announcement) {
    const message = shadow.querySelector('[role="status"] [data-l10n-id]');
    Assert.ok(message, "Sorting updates the live region");
    if (message) {
      Assert.deepEqual(
        contentDocument.l10n.getAttributes(message),
        announcement,
        "The live region announces the expected sort status"
      );
    }
  }
}
