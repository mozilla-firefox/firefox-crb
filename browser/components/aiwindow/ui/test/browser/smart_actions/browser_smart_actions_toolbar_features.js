/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

describe("Smart actions toolbar suggested features", () => {
  const page = useToolbarWindow();

  describe("with a prompt reading the page's metadata", () => {
    usePrefs([[PROMPT_PREF, "Declares:\n{page_metadata}"]]);

    it("tells the model what the page declares", async () => {
      await loadInTab(page.tab, kindUrl("recipe"));

      const { content } = await askForSuggestions(page);

      Assert.stringMatches(
        content,
        /^Declares:\n\{"@context":"https:\/\/schema\.org","@type":"Recipe",.*\}$/,
        "Has the page's whole JSON-LD block"
      );
    });
  });

  describe("with a metadata limit shorter than a block", () => {
    usePrefs([[PROMPT_PREF, "Declares:\n{page_metadata|40}"]]);

    it("leaves out a block that doesn't fit the limit", async () => {
      await loadInTab(page.tab, kindUrl("recipe"));

      const { content } = await askForSuggestions(page);

      Assert.equal(content, "Declares:\n", "Leaves the block out whole");
    });
  });
});
