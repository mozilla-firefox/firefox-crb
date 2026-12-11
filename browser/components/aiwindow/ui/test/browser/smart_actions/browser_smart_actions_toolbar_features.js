/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

describe("Smart actions toolbar suggested features", () => {
  const page = useToolbarWindow();

  describe("with a prompt reading the page's metadata", () => {
    usePrefs([[PROMPT_PREF, "Declares:\n{page_metadata|40}"]]);

    it("tells the model what the page declares", async () => {
      await loadInTab(page.tab, kindUrl("recipe"));

      const { content } = await askForSuggestions(page);

      Assert.equal(
        content,
        `Declares:\n${JSON.stringify({
          "@context": "https://schema.org",
          "@type": "Recipe",
        }).slice(0, 40)}`,
        "Has the page's JSON-LD, within the limit"
      );
    });
  });
});
