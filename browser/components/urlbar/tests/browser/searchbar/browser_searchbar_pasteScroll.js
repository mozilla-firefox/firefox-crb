/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Checks that pasting a long text into the empty search bar scrolls the input
// to the caret at the end of the text.
add_task(async function test_paste_into_empty_searchbar() {
  let searchbar = document.getElementById("searchbar-new");
  let input = searchbar.inputField;
  let text = "The quick brown fox jumps over the lazy dog ".repeat(5) + "END";

  searchbar.focus();
  Assert.ok(input.matches(":placeholder-shown"), "The placeholder is shown");

  await SimpleTest.promiseClipboardChange(text, () => {
    Cc["@mozilla.org/widget/clipboardhelper;1"]
      .getService(Ci.nsIClipboardHelper)
      .copyString(text);
  });
  EventUtils.synthesizeKey("v", { accelKey: true });
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

  Assert.equal(input.value, text, "The text was pasted");
  Assert.equal(input.selectionStart, text.length, "The caret is at the end");
  let editorRoot = input.editor.rootElement;
  let maxScrollLeft = editorRoot.scrollWidth - editorRoot.clientWidth;
  Assert.greater(maxScrollLeft, 0, "The text overflows the input");
  Assert.less(
    Math.abs(input.scrollLeft - maxScrollLeft),
    1,
    "The input is scrolled to the end"
  );

  searchbar.handleRevert();
});
