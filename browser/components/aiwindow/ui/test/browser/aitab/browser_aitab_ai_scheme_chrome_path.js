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
const ALLOWED_MODULE = "browser/content/aiwindow/modules/AITabUtils.mjs";
const UNLISTED_MODULE = "browser/content/aiwindow/modules/ModelIcons.mjs";
const CHROME_FILE_PATH =
  "/_chrome/browser/content/aiwindow/assets/smart-page-16.svg";
const CHROME_TOKENS_PATH =
  "/_chrome/global/skin/design-system/tokens-shared.css";
const ICON_PATH = "global/skin/icons/close.svg";
const PAGE_CSS = `
  :root { --page-css: on; }
  @media -moz-pref("browser.nova.enabled") { :root { --chrome-only-css: on; } }
`;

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

  it("can import an allowed module from /_chrome/", async () => {
    const tab = await tabs.open(`ai://${HOST}/`);

    const imported = await importAsPage(
      tab.linkedBrowser,
      `/_chrome/${ALLOWED_MODULE}`
    );

    Assert.ok(imported, "The module loads");
  });

  it("can't import a module outside the allowlist from /_chrome/", async () => {
    const tab = await tabs.open(`ai://${HOST}/`);

    const imported = await importAsPage(
      tab.linkedBrowser,
      `/_chrome/${UNLISTED_MODULE}`
    );

    Assert.ok(!imported, "The module doesn't load");
  });

  it("can't import a module outside the allowlist from its chrome: URL", async () => {
    const tab = await tabs.open(`ai://${HOST}/`);

    const imported = await importAsPage(
      tab.linkedBrowser,
      `chrome://${UNLISTED_MODULE}`
    );

    Assert.ok(!imported, "The module doesn't load");
  });

  describe("with chrome-only CSS", () => {
    it("applies it from a stylesheet served from /_chrome/", async () => {
      const tab = await tabs.open(`ai://${HOST}/`);

      const { chromeOnlyApplied } = await addSheetAndCheckChromeOnlyCSS(
        tab.linkedBrowser,
        "link",
        CHROME_TOKENS_PATH
      );

      Assert.ok(
        chromeOnlyApplied,
        "A -moz-pref() rule from the stylesheet matches"
      );
    });

    it("ignores it in a stylesheet stored at the page's origin", async () => {
      await AIStorage.put(HOST, "/page.css", PAGE_CSS, "text/css");
      const tab = await tabs.open(`ai://${HOST}/`);

      const { sheetApplied, chromeOnlyApplied } =
        await addSheetAndCheckChromeOnlyCSS(
          tab.linkedBrowser,
          "link",
          "/page.css"
        );

      Assert.ok(sheetApplied, "The stylesheet's other rule matches");
      Assert.ok(
        !chromeOnlyApplied,
        "No -moz-pref() rule from the stylesheet matches"
      );
    });

    it("ignores it in an inline stylesheet", async () => {
      const tab = await tabs.open(`ai://${HOST}/`);

      const { sheetApplied, chromeOnlyApplied } =
        await addSheetAndCheckChromeOnlyCSS(
          tab.linkedBrowser,
          "style",
          PAGE_CSS
        );

      Assert.ok(sheetApplied, "The stylesheet's other rule matches");
      Assert.ok(
        !chromeOnlyApplied,
        "No -moz-pref() rule from the stylesheet matches"
      );
    });

    it("ignores it in a constructed stylesheet", async () => {
      const tab = await tabs.open(`ai://${HOST}/`);

      const { sheetApplied, chromeOnlyApplied } =
        await addSheetAndCheckChromeOnlyCSS(
          tab.linkedBrowser,
          "constructed",
          PAGE_CSS
        );

      Assert.ok(sheetApplied, "The stylesheet's other rule matches");
      Assert.ok(
        !chromeOnlyApplied,
        "No -moz-pref() rule from the stylesheet matches"
      );
    });

    describe("in a stylesheet the page edits", () => {
      it("allows edits to a stylesheet stored at the page's origin", async () => {
        await AIStorage.put(HOST, "/page.css", PAGE_CSS, "text/css");
        const tab = await tabs.open(`ai://${HOST}/`);

        const error = await editSheetAsPage(tab.linkedBrowser, {
          href: "/page.css",
        });

        Assert.equal(error, null, "The page can insert a rule");
      });

      it("refuses edits to a stylesheet served from /_chrome/", async () => {
        const tab = await tabs.open(`ai://${HOST}/`);

        const error = await editSheetAsPage(tab.linkedBrowser, {
          href: CHROME_TOKENS_PATH,
        });

        Assert.equal(error, "SecurityError", "The page can't insert a rule");
      });

      it("refuses edits to one loaded with crossorigin", async () => {
        const tab = await tabs.open(`ai://${HOST}/`);

        const error = await editSheetAsPage(tab.linkedBrowser, {
          href: CHROME_TOKENS_PATH,
          crossOrigin: "anonymous",
        });

        Assert.equal(error, "SecurityError", "The page can't insert a rule");
      });

      it("refuses edits to one the page's own stylesheet imports", async () => {
        await AIStorage.put(
          HOST,
          "/importer.css",
          `@import url("${CHROME_TOKENS_PATH}");`,
          "text/css"
        );
        const tab = await tabs.open(`ai://${HOST}/`);

        const error = await editSheetAsPage(tab.linkedBrowser, {
          href: "/importer.css",
          editImported: true,
        });

        Assert.equal(error, "SecurityError", "The page can't insert a rule");
      });
    });

    describe("in an icon", () => {
      it("applies it in an icon served from /_chrome/", async () => {
        const { nova, proton } = await iconReferences(ICON_PATH);
        Assert.notEqual(
          nova,
          proton,
          "The icon's Nova and Proton designs render differently"
        );
        const tab = await tabs.open(`ai://${HOST}/`);

        const [rendered] = await SpecialPowers.spawn(
          tab.linkedBrowser,
          [[{ url: `/_chrome/${ICON_PATH}` }]],
          renderIcons
        );

        Assert.equal(rendered, nova, "The icon renders its Nova design");
      });

      it("ignores it in an icon stored at the page's origin", async () => {
        const { source, proton } = await iconReferences(ICON_PATH);
        await AIStorage.put(HOST, "/icon.svg", source, "image/svg+xml");
        const tab = await tabs.open(`ai://${HOST}/`);

        const [rendered] = await SpecialPowers.spawn(
          tab.linkedBrowser,
          [[{ url: "/icon.svg" }]],
          renderIcons
        );

        Assert.equal(rendered, proton, "The icon renders its Proton design");
      });

      it("ignores it in a copy the page builds of an icon it showed from /_chrome/", async () => {
        const { source, nova, proton } = await iconReferences(ICON_PATH);
        const tab = await tabs.open(`ai://${HOST}/`);

        const [packaged, copy] = await SpecialPowers.spawn(
          tab.linkedBrowser,
          [[{ url: `/_chrome/${ICON_PATH}` }, { svg: source }]],
          renderIcons
        );

        Assert.equal(
          packaged,
          nova,
          "The packaged icon renders its Nova design"
        );
        Assert.equal(copy, proton, "The page's copy renders its Proton design");
      });
    });
  });
});

/**
 * Imports a module from the page, with the page's principal.
 *
 * @param {MozBrowser} browser - The page's browser.
 * @param {string} url - The module's URL, absolute or relative to the page.
 * @returns {Promise<boolean>} Whether the module loaded.
 */
function importAsPage(browser, url) {
  return SpecialPowers.spawn(browser, [url], moduleUrl =>
    content.eval(
      `import(${JSON.stringify(moduleUrl)}).then(() => true, () => false)`
    )
  );
}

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

/**
 * Renders an icon in the browser window with and without chrome rules, to
 * compare with how the page renders it.
 *
 * @param {string} path - The icon's chrome: URL without the scheme.
 * @returns {Promise<{source: string, nova: string, proton: string}>} The
 *   icon's SVG text, and its renders from its chrome: URL, which gets chrome
 *   rules, and from a blob: URL, which doesn't.
 */
async function iconReferences(path) {
  const source = await (await fetch(`chrome://${path}`)).text();
  const [nova, proton] = await renderIcons(
    [{ url: `chrome://${path}` }, { svg: source }],
    document
  );
  return { source, nova, proton };
}

/**
 * Draws icons one after another onto canvases without context paint, so
 * context-fill falls back to black.
 *
 * @param {Array<{url: string}|{svg: string}>} sources - Each icon's URL, or
 *   its SVG text to load from a blob: URL.
 * @param {Document} [doc] - The document to draw them in, the page's when this
 *   runs through SpecialPowers.spawn.
 * @returns {Promise<string[]>} Each drawing as a PNG data: URL.
 */
async function renderIcons(sources, doc = content.document) {
  const win = doc.defaultView;
  const renders = [];
  for (const { url, svg } of sources) {
    const image = doc.createElementNS("http://www.w3.org/1999/xhtml", "img");
    image.src =
      url ??
      win.URL.createObjectURL(new win.Blob([svg], { type: "image/svg+xml" }));
    await image.decode();
    const canvas = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "canvas"
    );
    canvas.width = canvas.height = 64;
    canvas.getContext("2d").drawImage(image, 0, 0, 64, 64);
    renders.push(canvas.toDataURL());
  }
  return renders;
}

/**
 * Adds a stylesheet to the page and checks which of its rules match the root:
 * those gated by a -moz-pref() media query, which needs chrome rules, and the
 * others.
 *
 * @param {MozBrowser} browser - The page's browser.
 * @param {"link"|"style"|"constructed"} kind - How the page adds the
 *   stylesheet: a <link> to `source`, a <style> holding `source`, or an
 *   adopted constructed stylesheet holding `source`.
 * @param {string} source - A URL relative to the page for "link", CSS text
 *   otherwise.
 * @returns {Promise<{sheetApplied: boolean, chromeOnlyApplied: boolean}>}
 *   Whether a rule from it outside any -moz-pref() query matches, and whether
 *   one inside such a query does.
 */
function addSheetAndCheckChromeOnlyCSS(browser, kind, source) {
  return SpecialPowers.spawn(
    browser,
    [kind, source],
    async (sheetKind, sheetSource) => {
      const { document } = content;
      let sheet;
      if (sheetKind == "constructed") {
        sheet = new content.CSSStyleSheet();
        sheet.replaceSync(sheetSource);
        document.wrappedJSObject.adoptedStyleSheets.push(sheet.wrappedJSObject);
      } else if (sheetKind == "style") {
        const style = document.createElement("style");
        style.textContent = sheetSource;
        document.head.append(style);
        sheet = style.sheet;
      } else {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = sheetSource;
        const loaded = new Promise((resolve, reject) => {
          link.addEventListener("load", resolve, { once: true });
          link.addEventListener("error", reject, { once: true });
        });
        document.head.append(link);
        await loaded;
        sheet = link.sheet;
      }

      const isChromeOnly = rule => {
        for (let parent = rule.parentRule; parent; parent = parent.parentRule) {
          if (
            ChromeUtils.getClassName(parent) == "CSSMediaRule" &&
            parent.media.mediaText.includes("-moz-pref(")
          ) {
            return true;
          }
        }
        return false;
      };
      const matches = InspectorUtils.getMatchingCSSRules(
        document.documentElement
      ).filter(rule => rule.parentStyleSheet == sheet);
      return {
        sheetApplied: matches.some(rule => !isChromeOnly(rule)),
        chromeOnlyApplied: matches.some(isChromeOnly),
      };
    }
  );
}

/**
 * Links a stylesheet from the page, then inserts a rule into it with the
 * page's principal, since the system principal can edit any stylesheet.
 *
 * @param {MozBrowser} browser - The page's browser.
 * @param {object} options
 * @param {string} options.href - The stylesheet's URL, relative to the page.
 * @param {string} [options.crossOrigin] - The link's crossorigin value.
 * @param {boolean} [options.editImported] - Whether to edit the stylesheet
 *   its first rule imports instead.
 * @returns {Promise<string|null>} The name of the error thrown, or null if the
 *   rule was inserted.
 */
function editSheetAsPage(
  browser,
  { href, crossOrigin = null, editImported = false }
) {
  return SpecialPowers.spawn(
    browser,
    [href, crossOrigin, editImported],
    async (sheetHref, sheetCrossOrigin, shouldEditImported) => {
      const link = content.document.createElement("link");
      link.rel = "stylesheet";
      link.crossOrigin = sheetCrossOrigin;
      link.href = sheetHref;
      const loaded = new Promise((resolve, reject) => {
        link.addEventListener("load", resolve, { once: true });
        link.addEventListener("error", reject, { once: true });
      });
      content.document.head.append(link);
      await loaded;

      const pageScope = Cu.Sandbox(content, { sandboxPrototype: content });
      pageScope.sheet = shouldEditImported
        ? link.sheet.cssRules[0].styleSheet
        : link.sheet;
      return Cu.evalInSandbox(
        `try {
          sheet.insertRule(":root { --edited: on; }");
          null;
        } catch (e) {
          e.name;
        }`,
        pageScope
      );
    }
  );
}
