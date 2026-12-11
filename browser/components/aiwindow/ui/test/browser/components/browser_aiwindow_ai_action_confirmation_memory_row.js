/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const ROW_ID = "test-memory-row";

const MEMORY = {
  id: "memory-1",
  memorySummary: "you're sewing a quilt for your sister",
};

describe("ai-action-confirmation-memory-row", () => {
  let browser;

  beforeEach(async () => {
    const tab = await openComponentTestPage(
      "test_ai_action_confirmation_memory_row_page.html",
      "ai-action-confirmation-memory-row"
    );
    browser = tab.linkedBrowser;

    await setComponentProps(browser, ROW_ID, { memory: MEMORY });
    await recordRowEvents(browser);
  });

  it("shows the memory summary and its actions", async () => {
    await SpecialPowers.spawn(
      browser,
      [ROW_ID, MEMORY],
      (elementId, memory) => {
        const shadow = content.document.getElementById(elementId).shadowRoot;

        Assert.equal(
          shadow.querySelector(".memory-row-label").textContent,
          memory.memorySummary,
          "shows the memory summary"
        );
        Assert.ok(
          shadow.querySelector(".memory-row-edit"),
          "has an edit button"
        );
        Assert.ok(
          shadow.querySelector(".memory-row-delete"),
          "has a delete button"
        );
      }
    );
  });

  describe("delete", () => {
    it("requests removal by id", async () => {
      await SpecialPowers.spawn(
        browser,
        [ROW_ID, MEMORY],
        async (elementId, memory) => {
          const el = content.document.getElementById(elementId);

          el.shadowRoot.querySelector(".memory-row-delete").click();
          await el.updateComplete;

          const emitted = content.wrappedJSObject.emitted;
          Assert.equal(emitted.length, 1, "one event fired");
          Assert.equal(emitted[0].name, "delete", "it was the delete event");
          Assert.equal(emitted[0].detail.id, memory.id, "it carries the id");
          Assert.equal(
            emitted[0].detail.memorySummary,
            undefined,
            "it does not carry the text across the process boundary"
          );
        }
      );
    });
  });

  describe("edit", () => {
    it("replaces the label with an input", async () => {
      await SpecialPowers.spawn(browser, [ROW_ID], async elementId => {
        const el = content.document.getElementById(elementId);
        Assert.ok(
          !el.shadowRoot.querySelector("moz-input-text"),
          "no input before editing"
        );

        el.shadowRoot.querySelector(".memory-row-edit").click();
        await el.updateComplete;

        Assert.ok(
          el.shadowRoot.querySelector("moz-input-text"),
          "the input replaces the label"
        );
        Assert.ok(
          !el.shadowRoot.querySelector(".memory-row-label"),
          "the label is gone while editing"
        );
      });
    });

    it("commits trimmed text on Enter", async () => {
      await SpecialPowers.spawn(
        browser,
        [ROW_ID, MEMORY],
        async (elementId, memory) => {
          const el = content.document.getElementById(elementId);
          el.shadowRoot.querySelector(".memory-row-edit").click();
          await el.updateComplete;
          const field = el.shadowRoot.querySelector("moz-input-text");
          field.value = "  you are sewing a quilt for your brother  ";

          field.dispatchEvent(
            new content.KeyboardEvent("keydown", {
              key: "Enter",
              bubbles: true,
              composed: true,
            })
          );
          await el.updateComplete;

          const emitted = content.wrappedJSObject.emitted;
          Assert.equal(emitted.length, 1, "one event fired");
          Assert.equal(emitted[0].name, "edit", "it was the edit event");
          Assert.equal(emitted[0].detail.id, memory.id, "it carries the id");
          Assert.equal(
            emitted[0].detail.memorySummary,
            "you are sewing a quilt for your brother",
            "the new text is trimmed"
          );
          Assert.ok(
            el.shadowRoot.querySelector(".memory-row-label"),
            "editing finished"
          );
        }
      );
    });

    it("saves nothing on Escape", async () => {
      await SpecialPowers.spawn(browser, [ROW_ID], async elementId => {
        const el = content.document.getElementById(elementId);
        el.shadowRoot.querySelector(".memory-row-edit").click();
        await el.updateComplete;
        const field = el.shadowRoot.querySelector("moz-input-text");
        field.value = "something else entirely";

        field.dispatchEvent(
          new content.KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            composed: true,
          })
        );
        await el.updateComplete;

        Assert.equal(
          content.wrappedJSObject.emitted.length,
          0,
          "escape saves nothing"
        );
        Assert.ok(
          el.shadowRoot.querySelector(".memory-row-label"),
          "editing finished"
        );
      });
    });

    it("saves nothing when the text is unchanged", async () => {
      await SpecialPowers.spawn(browser, [ROW_ID], async elementId => {
        const el = content.document.getElementById(elementId);
        el.shadowRoot.querySelector(".memory-row-edit").click();
        await el.updateComplete;
        const field = el.shadowRoot.querySelector("moz-input-text");

        field.dispatchEvent(
          new content.KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            composed: true,
          })
        );
        await el.updateComplete;

        Assert.equal(
          content.wrappedJSObject.emitted.length,
          0,
          "committing the same text saves nothing"
        );
      });
    });
  });
});

/**
 * Collects the row's edit and delete events so a test can assert on them.
 *
 * @param {MozBrowser} pageBrowser - The test page's browser.
 */
async function recordRowEvents(pageBrowser) {
  await SpecialPowers.spawn(pageBrowser, [ROW_ID], elementId => {
    const el = content.document.getElementById(elementId);
    content.wrappedJSObject.emitted = [];
    for (const name of ["edit", "delete"]) {
      el.addEventListener(
        `ai-action-confirmation-memory-row:${name}`,
        event => {
          content.wrappedJSObject.emitted.push({
            name,
            detail: Cu.cloneInto(event.detail, content),
          });
        }
      );
    }
  });
}
