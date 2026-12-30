/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

describe("aitab-list", () => {
  usePrefs([["browser.smartwindow.aitab.enabled", true]]);
  const tabs = useTabs();
  let browser;

  beforeEach(async () => {
    browser = (await tabs.open("about:smartpage")).linkedBrowser;
  });

  it("renders the title and each group with items under its heading", async () => {
    await SpecialPowers.spawn(
      browser,
      [
        [
          {
            heading: "Food",
            items: [
              { text: "Omicho market for lunch" },
              { text: "Kanazawa-style curry" },
            ],
          },
          { items: [{ text: "Kenroku-en at opening" }] },
          // A group the model left empty would otherwise render as a heading
          // with nothing under it.
          { heading: "Practical", items: [] },
        ],
      ],
      async groups => {
        await content.customElements.whenDefined("aitab-list");
        const element = content.document.createElement("aitab-list");
        content.document.body.append(element);
        const list = element.wrappedJSObject;
        await list.updateComplete;

        Assert.ok(
          !list.shadowRoot.querySelector(".aitab-list"),
          "Nothing is rendered before there are any groups"
        );

        list.title = "Kanazawa shortlist";
        list.groups = Cu.cloneInto(groups, content);
        await list.updateComplete;

        Assert.equal(
          list.shadowRoot.querySelector(".aitab-list-title").textContent.trim(),
          "Kanazawa shortlist",
          "The block title renders above the groups"
        );
        Assert.deepEqual(
          [...list.shadowRoot.querySelectorAll(".aitab-list-group")].map(
            group =>
              [
                group.querySelector(".aitab-list-group-heading")?.textContent ??
                  "",
                ...[...group.querySelectorAll(".aitab-list-item")].map(
                  item => item.textContent
                ),
              ].map(text => text.trim())
          ),
          [
            ["Food", "Omicho market for lunch", "Kanazawa-style curry"],
            ["", "Kenroku-en at opening"],
          ],
          "Each group with items renders its heading, if any, over its items"
        );
        Assert.ok(
          !list.shadowRoot.querySelector("moz-checkbox"),
          "An ordinary list renders without checkboxes"
        );
      }
    );
  });

  it("groups labelled checkboxes that toggle by click and Space", async () => {
    await SpecialPowers.spawn(browser, [], async () => {
      await content.customElements.whenDefined("aitab-list");
      const element = content.document.createElement("aitab-list");
      content.document.body.append(element);
      const list = element.wrappedJSObject;
      list.checklist = true;
      list.groups = Cu.cloneInto(
        [
          {
            heading: "Reservations",
            items: [
              { id: "train", text: "Book the train", checked: true },
              { id: "hotel", text: "Reserve a room" },
            ],
          },
          {
            heading: "Before departure",
            items: [{ id: "map", text: "Download the map" }],
          },
        ],
        content
      );
      await list.updateComplete;

      const root = list.shadowRoot;
      const boxes = [...root.querySelectorAll("moz-checkbox")];
      Assert.equal(boxes.length, 3, "There is one checkbox per item");
      await Promise.all(boxes.map(box => box.updateComplete));
      const labels = boxes.map(box => box.shadowRoot.querySelector("label"));
      const inputs = boxes.map(box => box.shadowRoot.querySelector("input"));
      Assert.deepEqual(
        [...root.querySelectorAll(".aitab-list-group")].map(group => ({
          heading: group
            .querySelector(".aitab-list-group-heading")
            .textContent.trim(),
          labels: [...group.querySelectorAll("moz-checkbox")].map(box =>
            box.shadowRoot.querySelector("label").textContent.trim()
          ),
        })),
        [
          {
            heading: "Reservations",
            labels: ["Book the train", "Reserve a room"],
          },
          { heading: "Before departure", labels: ["Download the map"] },
        ],
        "Each group's labelled checkboxes appear under its own heading"
      );
      Assert.ok(
        inputs.every((input, index) =>
          [...input.labels].some(label => label.isSameNode(labels[index]))
        ),
        "Each label is associated with its native input"
      );
      Assert.ok(
        labels.every(
          label => content.getComputedStyle(label).cursor == "pointer"
        ),
        "Hovering a checkbox label shows the pointer cursor"
      );
      Assert.deepEqual(
        inputs.map(input => input.checked),
        [true, false, false],
        "Each checkbox renders its initial checked state"
      );

      labels[0].click();
      Assert.deepEqual(
        inputs.map(input => input.checked),
        [false, false, false],
        "Clicking the label unchecks only its item"
      );

      inputs[2].focus();
      ContentTaskUtils.getEventUtils(content).synthesizeKey(" ", {}, content);
      Assert.deepEqual(
        inputs.map(input => input.checked),
        [false, false, true],
        "Pressing Space checks only the focused item"
      );
    });
  });

  it("reflects its layout to the attribute the stylesheet selects on", async () => {
    await SpecialPowers.spawn(browser, [], async () => {
      await content.customElements.whenDefined("aitab-list");
      const element = content.document.createElement("aitab-list");
      content.document.body.append(element);
      const list = element.wrappedJSObject;
      list.groups = Cu.cloneInto(
        [{ items: [{ text: "Sear the thighs" }] }],
        content
      );
      await list.updateComplete;

      Assert.equal(
        list.getAttribute("layout"),
        "column",
        "The intro sits above the groups unless the props say otherwise"
      );

      list.layout = "row";
      await list.updateComplete;

      Assert.equal(
        list.getAttribute("layout"),
        "row",
        "The layout reflects to the attribute the stylesheet selects on"
      );
    });
  });

  it("spaces its items and groups", async () => {
    await SpecialPowers.spawn(browser, [], async () => {
      await content.customElements.whenDefined("aitab-list");
      const element = content.document.createElement("aitab-list");
      content.document.body.append(element);
      const list = element.wrappedJSObject;
      list.groups = Cu.cloneInto(
        [
          { heading: "Food", items: [{ text: "Omicho" }, { text: "Curry" }] },
          { heading: "Sights", items: [{ text: "Kenroku-en" }] },
        ],
        content
      );
      await list.updateComplete;

      const root = list.shadowRoot;
      const item = content.getComputedStyle(
        root.querySelector(".aitab-list-item")
      );
      Assert.equal(item.paddingBlockStart, "12px", "Items have 12px above");
      Assert.equal(item.paddingBlockEnd, "14px", "Items have 14px below");

      const groups = content.getComputedStyle(
        root.querySelector(".aitab-list-groups")
      );
      Assert.equal(groups.rowGap, "36px", "Stacked groups are 36px apart");
      Assert.equal(
        groups.columnGap,
        "36px",
        "Side by side groups are 36px apart"
      );
    });
  });
});
