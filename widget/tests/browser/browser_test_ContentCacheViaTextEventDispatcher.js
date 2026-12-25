/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function () {
  const TIP = Cc["@mozilla.org/text-input-processor;1"].createInstance(
    Ci.nsITextInputProcessor
  );
  const observer = (aTIP, aNotification) => {
    switch (aNotification.type) {
      case "request-to-commit":
        aTIP.commitComposition();
        break;
      case "request-to-cancel":
        aTIP.cancelComposition();
        break;
    }
    dispatchEvent(new Event(aNotification.type));
    return true;
  };

  function waitForIMENotification(aType) {
    return new Promise(resolve =>
      addEventListener(aType, resolve, { once: true })
    );
  }

  Assert.ok(
    TIP.beginInputTransactionForTests(window, observer),
    "nsITextInputProcessor.beginInputTransactionForTests should return true"
  );

  await BrowserTestUtils.withNewTab(
    "https://example.com/browser/toolkit/content/tests/browser/file_empty.html",
    async function (browser) {
      Assert.ok(browser.isRemoteBrowser, "This test passes only in e10s mode");

      {
        const waitForFocusNotification = waitForIMENotification("notify-focus");
        await SpecialPowers.spawn(browser, [], () => {
          content.document.body.innerHTML =
            "<div contenteditable>abc<br>def</div>";
          const editor = content.document.querySelector("div[contenteditable]");
          editor.focus();
        });
        await waitForFocusNotification;
      }

      function stringifyRange(aResult) {
        return aResult.notFound === false || aResult.notFound === undefined
          ? `{ offset: ${aResult.offset}, length: ${aResult.text !== undefined ? aResult.text.length : aResult.length} }`
          : "{}";
      }
      function stringifyRect(aResult) {
        return `{ top: ${aResult.top}, left: ${aResult.left}, width: ${aResult.width}, height: ${aResult.height} }`;
      }

      try {
        let desc = `Getting focus`;
        const initialTextContent = EventUtils.synthesizeQueryTextContent(
          0,
          100,
          {
            dispatchQueryContentEventDirectly: false,
          }
        );
        Assert.ok(
          initialTextContent?.succeeded,
          `${desc}: TextEventDispatcher::QueryTextContent() should've succeeded`
        );
        Assert.equal(
          initialTextContent?.text,
          "abc\ndef",
          `${desc}: TextEventDispatcher::QueryTextContent() should've found the text`
        );
        const initialSelection = EventUtils.synthesizeQuerySelectedText({
          dispatchQueryContentEventDirectly: false,
        });
        Assert.ok(
          initialSelection?.succeeded,
          `${desc}: TextEventDispatcher::QueryNormalSelection() should've succeeded`
        );
        Assert.strictEqual(
          initialSelection?.notFound,
          false,
          `${desc}: TextEventDispatcher::QueryNormalSelection() should've found a selection range`
        );
        const initialCaretRect = EventUtils.synthesizeQueryCaretRect(
          initialSelection.offset,
          { dispatchQueryContentEventDirectly: false }
        );
        Assert.ok(
          initialCaretRect?.succeeded,
          `${desc}: TextEventDispatcher::QueryCaretRect() should've succeeded`
        );
        const initialTextRect = EventUtils.synthesizeQueryTextRect(
          initialSelection.offset,
          1,
          { dispatchQueryContentEventDirectly: false }
        );
        Assert.ok(
          initialTextRect?.succeeded,
          `${desc}: TextEventDispatcher::QueryTextRect() should've succeeded`
        );
        const initialEditorRect = EventUtils.synthesizeQueryEditorRect({
          dispatchQueryContentEventDirectly: false,
        });
        Assert.ok(
          initialEditorRect?.succeeded,
          `${desc}: TextEventDispatcher::QueryEditorRect() should've succeeded`
        );
        // Change the first text node. Then, TextEventDispatcher should get the new content cache.
        desc = `Append "X" to the first Text`;
        {
          const waitForContentChange = waitForIMENotification(
            "notify-content-change"
          );
          await SpecialPowers.spawn(browser, [], () => {
            const firstText = content.document.querySelector(
              "div[contenteditable]"
            ).firstChild;
            firstText.appendData("X");
          });
          await waitForContentChange;
        }
        const textContentAfterAppendX = EventUtils.synthesizeQueryTextContent(
          0,
          100,
          {
            dispatchQueryContentEventDirectly: false,
          }
        );
        Assert.ok(
          textContentAfterAppendX?.succeeded,
          `${desc}: TextEventDispatcher::QueryTextContent() should've succeeded`
        );
        Assert.equal(
          textContentAfterAppendX?.text,
          "abcX\ndef",
          `${desc}: TextEventDispatcher::QueryTextContent() should return the appended X`
        );
        // Change selection to next Text. Then, TextEventDispatcher should get the new content cache.
        desc = `Select "d" in the second Text`;
        {
          const waitForContentChange = waitForIMENotification(
            "notify-content-change"
          );
          await SpecialPowers.spawn(browser, [], () => {
            const secondText = content.document.querySelector(
              "div[contenteditable]"
            ).lastChild;
            content.window
              .getSelection()
              .setBaseAndExtent(secondText, 0, secondText, 1);
          });
          await waitForContentChange;
        }
        const selectionAfterSet = EventUtils.synthesizeQuerySelectedText({
          dispatchQueryContentEventDirectly: false,
        });
        Assert.ok(
          selectionAfterSet?.succeeded,
          `${desc}: TextEventDispatcher::QueryNormalSelection() should've succeeded`
        );
        Assert.equal(
          stringifyRange(selectionAfterSet),
          stringifyRange({ offset: "abcX\n".length, length: "d".length }),
          `${desc}: TextEventDispatcher::QueryNormalSelection() should've returned new selection range`
        );
        const caretRectAfterSettingSelection =
          EventUtils.synthesizeQueryCaretRect(selectionAfterSet.offset, {
            dispatchQueryContentEventDirectly: false,
          });
        Assert.ok(
          caretRectAfterSettingSelection?.succeeded,
          `${desc}: TextEventDispatcher::QueryCaretRect() should've succeeded`
        );
        Assert.notEqual(
          stringifyRect(caretRectAfterSettingSelection),
          stringifyRect(initialCaretRect),
          `${desc}: TextEventDispatcher::QueryCaretRect() should return different caret rect`
        );
        const textRectAfterSettingSelection =
          EventUtils.synthesizeQueryTextRect(selectionAfterSet.offset, 1, {
            dispatchQueryContentEventDirectly: false,
          });
        Assert.ok(
          textRectAfterSettingSelection?.succeeded,
          `${desc}: TextEventDispatcher::QueryTextRect() should've succeeded`
        );
        Assert.notEqual(
          stringifyRect(textRectAfterSettingSelection),
          stringifyRect(initialTextRect),
          `${desc}: TextEventDispatcher::QueryTextRect() should return different text rect`
        );
        // Change editor style. Then, TextEventDispatcher should get the new content cache.
        desc = `Change editor size and position`;
        {
          const waitForContentChange = waitForIMENotification(
            "notify-content-change"
          );
          await SpecialPowers.spawn(browser, [], () => {
            const editor = content.document.querySelector(
              "div[contenteditable]"
            );
            editor.setAttribute(
              "style",
              "height: 1000px; width: 50px; margin-top: 500px; margin-left: 500px"
            );
          });
          await waitForContentChange;
        }
        const caretRectAfterChangingLayout =
          EventUtils.synthesizeQueryCaretRect(selectionAfterSet.offset, {
            dispatchQueryContentEventDirectly: false,
          });
        Assert.ok(
          caretRectAfterChangingLayout?.succeeded,
          `${desc}: TextEventDispatcher::QueryCaretRect() should've succeeded`
        );
        Assert.notEqual(
          caretRectAfterChangingLayout.left,
          caretRectAfterSettingSelection.left,
          `${desc}: TextEventDispatcher::QueryCaretRect() should return different caret rect left`
        );
        Assert.notEqual(
          caretRectAfterChangingLayout.top,
          caretRectAfterSettingSelection.top,
          `${desc}: TextEventDispatcher::QueryCaretRect() should return different caret rect top`
        );
        const textRectAfterChangingLayout = EventUtils.synthesizeQueryTextRect(
          selectionAfterSet.offset,
          1,
          {
            dispatchQueryContentEventDirectly: false,
          }
        );
        Assert.ok(
          textRectAfterChangingLayout?.succeeded,
          `${desc}: TextEventDispatcher::QueryTextRect() should've succeeded`
        );
        Assert.notEqual(
          textRectAfterChangingLayout.left,
          textRectAfterSettingSelection.left,
          `${desc}: TextEventDispatcher::QueryTextRect() should return different text rect left`
        );
        Assert.notEqual(
          textRectAfterChangingLayout.top,
          textRectAfterSettingSelection.top,
          `${desc}: TextEventDispatcher::QueryTextRect() should return different text rect top`
        );
        const editorRectAfterChangingLayout =
          EventUtils.synthesizeQueryEditorRect({
            dispatchQueryContentEventDirectly: false,
          });
        Assert.ok(
          editorRectAfterChangingLayout?.succeeded,
          `${desc}: TextEventDispatcher::QueryEditorRect() should've succeeded`
        );
        Assert.notEqual(
          editorRectAfterChangingLayout.left,
          initialEditorRect.left,
          `${desc}: TextEventDispatcher::QueryEditorRect() should return different caret rect left`
        );
        Assert.notEqual(
          editorRectAfterChangingLayout.top,
          initialEditorRect.top,
          `${desc}: TextEventDispatcher::QueryEditorRect() should return different caret rect top`
        );
        Assert.notEqual(
          editorRectAfterChangingLayout.width,
          initialEditorRect.width,
          `${desc}: TextEventDispatcher::QueryEditorRect() should return different caret rect width`
        );
        Assert.notEqual(
          editorRectAfterChangingLayout.height,
          initialEditorRect.height,
          `${desc}: TextEventDispatcher::QueryEditorRect() should return different caret rect height`
        );
      } catch (ex) {
        Assert.ok(false, `No exception should thrown, but got ${ex}`);
      }
    }
  );
});
