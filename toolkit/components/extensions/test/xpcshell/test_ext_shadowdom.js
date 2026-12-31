"use strict";

// ExtensionContent.sys.mjs needs to know when it's running from xpcshell,
// to use the right timeout for content scripts executed at document_idle.
ExtensionTestUtils.mockAppInfo();

const server = createHttpServer();
server.registerDirectory("/data/", do_get_file("data"));

const BASE_URL = `http://localhost:${server.identity.primaryPort}/data`;

add_task(async function test_contentscript_shadowDOM() {
  function backgroundScript() {
    browser.test.assertTrue(
      "openOrClosedShadowRoot" in document.documentElement,
      "Should have openOrClosedShadowRoot in Element in background script."
    );

    browser.test.assertTrue(
      "mozComposedPathIncludingClosedShadow" in new Event("foo"),
      "Should have mozComposedPathIncludingClosedShadow in Event in background script"
    );
  }

  function contentScript() {
    let host = document.getElementById("host");
    browser.test.assertTrue(
      "openOrClosedShadowRoot" in host,
      "Should have openOrClosedShadowRoot in Element."
    );
    browser.test.assertTrue(
      "mozComposedPathIncludingClosedShadow" in new Event("foo"),
      "Should have mozComposedPathIncludingClosedShadow"
    );
    let shadowRoot = host.openOrClosedShadowRoot;
    browser.test.assertEq(
      shadowRoot.mode,
      "closed",
      "Should have closed ShadowRoot."
    );
    for (let element of document.querySelectorAll("input,select,video")) {
      browser.test.assertEq(
        element.openOrClosedShadowRoot,
        null,
        "Should not expose UA shadow roots."
      );
    }

    function stringifyPath(path) {
      function stringifyEventTarget(target) {
        if (target == window) {
          return "Window";
        }
        if (target == document) {
          return "Document";
        }
        if (target instanceof ShadowRoot) {
          return "ShadowRoot";
        }
        if (target.tagName !== undefined) {
          return `<${target.tagName.toLowerCase()}${
            target.id != null ? ` id="${target.id}"` : ""
          }>`;
        }
        return "Unknown";
      }
      if (!path.length) {
        return "[]";
      }
      let result = "[";
      for (let i = 0; i < path.length; i++) {
        if (result != "[") {
          result += ",";
        }
        result += stringifyEventTarget(path[i]);
      }
      return (result += "]");
    }

    const closedHost = document.getElementById("closedShadowHost");
    const closedShadowRoot = closedHost.openOrClosedShadowRoot;
    let path = [];
    addEventListener(
      "click",
      event => {
        path = event.mozComposedPathIncludingClosedShadow();
      },
      { capture: true }
    );
    // Test the mozComposedPathIncludingClosedShadow result of a click on an
    // element in the closed shadow.
    closedShadowRoot.getElementById("closedShadowContent").click();
    browser.test.assertEq(
      stringifyPath(path),
      stringifyPath([
        closedShadowRoot.getElementById("closedShadowContent"),
        closedShadowRoot,
        closedHost,
        document.body,
        document.documentElement,
        document,
        window,
      ]),
      "Should get the full flattened tree path to closedShadowContent"
    );
    // Test the mozComposedPathIncludingClosedShadow result of a click on an
    // assigned element in the closed shadow.
    path = [];
    document.getElementById("closedShadowHostChild").click();
    browser.test.assertEq(
      stringifyPath(path),
      stringifyPath([
        document.getElementById("closedShadowHostChild"),
        closedShadowRoot.querySelector("slot"),
        closedShadowRoot,
        closedHost,
        document.body,
        document.documentElement,
        document,
        window,
      ]),
      "Should get the full flattened tree path to closedShadowHostChild which is assigned to a <slot>"
    );

    // Test click on <input>, but we need chrome privilege for synthesizing
    // a click event in the UA widget shadow. So, we'll synthesize it with
    // contentPage.spawn below.
    const input = document.querySelector("input");
    addEventListener(
      "click",
      event => {
        browser.test.sendMessage("inputPath", {
          result: stringifyPath(event.mozComposedPathIncludingClosedShadow()),
          expected: stringifyPath([
            input,
            document.body,
            document.documentElement,
            document,
            window,
          ]),
        });
      },
      { capture: true, once: true }
    );

    browser.test.sendMessage("contentScript");
  }

  let extension = ExtensionTestUtils.loadExtension({
    manifest: {
      content_scripts: [
        {
          matches: ["http://*/*/file_shadowdom.html"],
          js: ["content_script.js"],
        },
      ],
    },
    background: backgroundScript,
    files: {
      "content_script.js": contentScript,
    },
  });

  await extension.startup();

  let contentPage = await ExtensionTestUtils.loadContentPage(
    `${BASE_URL}/file_shadowdom.html`
  );
  await extension.awaitMessage("contentScript");

  // Synthesize click in the UA widget shadow of <input> and receive the result
  // from the content script.
  await contentPage.spawn([], () => {
    const input = content.document.querySelector("input");
    const shadowRoot = input.openOrClosedShadowRoot;
    const anonymousDiv = shadowRoot.querySelector("div");
    anonymousDiv.click();
  });
  const testData = await extension.awaitMessage("inputPath");
  Assert.equal(
    testData.result,
    testData.expected,
    "UA shadow of <input> shouldn't be exposed"
  );

  await contentPage.close();
  await extension.unload();
});
