/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AIStorage } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/ai/AIStorage.sys.mjs"
);
const { AITabStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/AITabStore.sys.mjs"
);

const HOST = "chrome-path";
const TITLE = "Chrome path";
const CHROME_FILE_PATH =
  "/_chrome/browser/content/aiwindow/assets/smart-page-16.svg";

describe("an ai: Smart Page", () => {
  usePrefs([["network.ai-scheme.enabled", true]]);
  const tabs = useTabs();

  beforeEach(async () => {
    await AITabStore.create({
      convId: "conv-chrome-path",
      slug: HOST,
      title: TITLE,
    });
    await AIStorage.put(
      HOST,
      "/index.aitab",
      JSON.stringify({
        title: TITLE,
        components: { metadata: {}, surface: makeAITabSurface(TITLE) },
      }),
      "application/vnd.mozilla.aitab+json"
    );
  });

  afterEach(async () => {
    await AITabStore.destroyDatabase();
    await AIStorage.clear(HOST);
  });

  it("can't move its URL under /_chrome/", async () => {
    const tab = await tabs.open(`ai://${HOST}/`);

    const errors = await SpecialPowers.spawn(
      tab.linkedBrowser,
      [CHROME_FILE_PATH],
      path =>
        ["pushState", "replaceState"].map(method => {
          try {
            content.history[method](null, "", path);
            return null;
          } catch (e) {
            return e.name;
          }
        })
    );

    Assert.deepEqual(errors, ["SecurityError", "SecurityError"]);
    Assert.equal(tab.linkedBrowser.currentURI.spec, `ai://${HOST}/`);
  });

  it("loads a /_chrome/ file as an image", async () => {
    const tab = await tabs.open(`ai://${HOST}/`);

    const imageLoaded = await SpecialPowers.spawn(
      tab.linkedBrowser,
      [CHROME_FILE_PATH],
      path => {
        const image = content.document.createElement("img");
        image.src = path;
        return image.decode().then(
          () => true,
          () => false
        );
      }
    );

    Assert.ok(imageLoaded, "The file loads as an image");
  });

  it("can't show a /_chrome/ file in a frame", async () => {
    const tab = await tabs.open(`ai://${HOST}/`);

    const frameDocumentURI = await SpecialPowers.spawn(
      tab.linkedBrowser,
      [CHROME_FILE_PATH],
      async path => {
        const frame = content.document.createElement("iframe");
        const frameLoaded = new Promise(resolve =>
          frame.addEventListener("load", resolve, { once: true })
        );
        frame.src = path;
        content.document.body.append(frame);
        await frameLoaded;
        return frame.contentDocument?.documentURI ?? null;
      }
    );

    Assert.notEqual(
      frameDocumentURI,
      `ai://${HOST}${CHROME_FILE_PATH}`,
      "The frame doesn't show the file"
    );
  });

  it("can't get a document from a /_chrome/ file with XHR", async () => {
    const tab = await tabs.open(`ai://${HOST}/`);

    const documentURI = await xhrDocumentURI(
      tab.linkedBrowser,
      CHROME_FILE_PATH
    );

    Assert.equal(documentURI, null, "XHR returns no document");
  });

  it("can get a document from its own content with XHR", async () => {
    await AIStorage.put(
      HOST,
      "/image.svg",
      `<svg xmlns="http://www.w3.org/2000/svg"/>`,
      "image/svg+xml"
    );
    const tab = await tabs.open(`ai://${HOST}/`);

    const documentURI = await xhrDocumentURI(tab.linkedBrowser, "/image.svg");

    Assert.equal(documentURI, `ai://${HOST}/image.svg`);
  });
});

/**
 * Requests a URL from the page with XHR, asking for a document.
 *
 * @param {MozBrowser} browser - The page's browser.
 * @param {string} url - A URL relative to the page.
 * @returns {Promise<?string>} The URL of the document XHR returned, or null if
 *   it returned none.
 */
function xhrDocumentURI(browser, url) {
  return SpecialPowers.spawn(browser, [url], async requestUrl => {
    const request = new content.XMLHttpRequest();
    request.open("GET", requestUrl);
    request.responseType = "document";
    const finished = new Promise(resolve =>
      request.addEventListener("loadend", resolve, { once: true })
    );
    request.send();
    await finished;
    return request.responseXML?.documentURI ?? null;
  });
}
