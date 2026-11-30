"use strict";

/* global ContentTaskUtils */

const PREF_BRANCH = "browser.newtabpage.activity-stream.";

// The add-clock fields' placeholders use the deemphasized text color, since
// the default placeholder color doesn't meet WCAG AA contrast (bug 2099459).
test_newtab({
  async before({ pushPrefs }) {
    await pushPrefs(
      [`${PREF_BRANCH}nova.enabled`, true],
      [
        `${PREF_BRANCH}discoverystream.config`,
        JSON.stringify({ collapsible: true, enabled: true }),
      ],
      [`${PREF_BRANCH}widgets.system.enabled`, true],
      [`${PREF_BRANCH}widgets.enabled`, true],
      [`${PREF_BRANCH}widgets.order`, "clocks"],
      [`${PREF_BRANCH}widgets.system.clocks.enabled`, true],
      [`${PREF_BRANCH}widgets.clocks.enabled`, true],
      // Fewer than the maximum, so the add button shows.
      [`${PREF_BRANCH}widgets.clocks.zones`, JSON.stringify(["Europe/Paris"])],
      // Opening the add form sets this; pushing it restores it afterwards.
      [`${PREF_BRANCH}widgets.clocks.interaction`, false]
    );
  },
  test: async function test_clocks_placeholder_color() {
    const addButton = await ContentTaskUtils.waitForCondition(
      () => content.document.querySelector(".clocks-widget .clocks-add-button"),
      "Wait for the clocks widget add button"
    );
    addButton.click();

    const probe = content.document.createElement("span");
    probe.style.color = "var(--text-color-deemphasized)";
    content.document.querySelector(".clocks-widget").append(probe);
    const expected = content.getComputedStyle(probe).color;
    probe.remove();

    for (const selector of [
      ".clocks-search-location-input",
      ".clocks-nickname-input",
    ]) {
      const host = await ContentTaskUtils.waitForCondition(
        () => content.document.querySelector(`.clocks-widget ${selector}`),
        `Wait for ${selector}`
      );
      await Cu.waiveXrays(host).updateComplete;
      const input = host.shadowRoot.querySelector("input");
      Assert.ok(input.placeholder, `${selector} has a placeholder`);
      Assert.equal(
        content.getComputedStyle(input, "::placeholder").color,
        expected,
        `${selector} placeholder uses --text-color-deemphasized`
      );
    }
  },
});
