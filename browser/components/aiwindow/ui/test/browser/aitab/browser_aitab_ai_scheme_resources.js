/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AIStorage } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/ai/AIStorage.sys.mjs"
);
const { AITabStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/AITabStore.sys.mjs"
);

const HOST = "every-block";
const CHROME_PATH_URL = `ai://${HOST}/_chrome/`;
const TITLE = "Lisbon trip";
const SOURCE = { title: "example.com", href: "https://example.com/" };

const RENDERED_ELEMENTS = [
  "aitab-header",
  "ai-grouped-chip-container",
  "aitab-page-actions",
  "moz-button",
  "aitab-highlights",
  "smartwindow-chip",
  "aitab-text-block",
  "aitab-image",
  "aitab-table",
  "aitab-timeline",
  "aitab-list",
  "aitab-footer",
];

const SURFACE = {
  components: [
    {
      id: "root",
      component: "Page",
      header: "header",
      children: ["highlights", "text", "table", "timeline", "list"],
    },
    {
      id: "header",
      component: "Header",
      title: TITLE,
      references: { items: [SOURCE] },
    },
    {
      id: "highlights",
      component: "Highlights",
      title: "At a glance",
      items: [
        {
          title: "Mild weather",
          body: "Highs of 20°C.",
          sources: { items: [SOURCE] },
        },
        {
          title: "Walkable centre",
          body: "Most sights are within 2 km.",
        },
      ],
    },
    {
      id: "text",
      component: "TextBlock",
      lead: "Lisbon is hilly.",
      paragraphs: ["Bring good shoes."],
      image: {
        src: "/_chrome/browser/content/aiwindow/assets/aitab-error-kit.svg",
        alt_text: "",
      },
      image_position: "left",
    },
    {
      id: "table",
      component: "RankedTable",
      title: "Hotels",
      columns: [
        { key: "name", label: "Hotel", type: "text", role: "title" },
        { key: "price", label: "Price", type: "currency", goal: "min" },
      ],
      rows: [{ name: "Budget Central Hostel", price: 72 }],
    },
    {
      id: "timeline",
      component: "Timeline",
      title: "Plan",
      items: [{ date_label: "Thu, Oct 9", title: "Arrive" }],
    },
    {
      id: "list",
      component: "List",
      title: "Packing",
      groups: [{ items: [{ text: "Shoes" }] }],
    },
  ],
  dataModel: {},
};

describe("an ai: Smart Page with every Block", () => {
  usePrefs([["network.ai-scheme.enabled", true]]);
  const tabs = useTabs();

  beforeEach(async () => {
    await AITabStore.create({
      convId: "conv-every-block",
      slug: HOST,
      title: TITLE,
    });
    await AIStorage.put(
      HOST,
      "/index.aitab",
      JSON.stringify({
        title: TITLE,
        components: { metadata: {}, surface: SURFACE },
      }),
      "application/vnd.mozilla.aitab+json"
    );
  });

  afterEach(async () => {
    await AITabStore.destroyDatabase();
    await AIStorage.clear(HOST);
  });

  it("renders every Block from its own /_chrome/ path", async () => {
    const tab = await tabs.open(`ai://${HOST}/`);

    const resources = await collectResources(
      tab.linkedBrowser,
      RENDERED_ELEMENTS
    );

    Assert.deepEqual(
      resources.missingElements,
      [],
      "Every element is defined and rendered"
    );
    Assert.equal(resources.status, "ready", "The page finished loading");
    Assert.greater(
      resources.stylesheets.length,
      0,
      "The page loads stylesheets"
    );
    Assert.deepEqual(
      failedUrls(
        resources.stylesheets.map(s => ({ url: s.href, ok: s.hasRules }))
      ),
      [],
      "No stylesheet is blocked, missing or from elsewhere"
    );
    Assert.greater(resources.images.length, 0, "The page loads images");
    Assert.deepEqual(
      failedUrls(resources.images.map(i => ({ url: i.src, ok: i.ok }))),
      [],
      "No image is blocked, missing or from elsewhere"
    );
    Assert.deepEqual(
      failedUrls(resources.stylesheetUrls),
      [],
      "Every url() and @import resolves under the /_chrome/ path"
    );
    Assert.ok(
      resources.novaToken,
      "Tokens behind -moz-pref() resolve, so served sheets get chrome rules"
    );
    Assert.ok(
      resources.headerBackground?.startsWith("linear-gradient("),
      `The header has its gradient, found ${resources.headerBackground}`
    );
  });
});

/**
 * Lists the loads that failed or came from outside the page's /_chrome/ path.
 *
 * @param {Array<{url: string, ok: boolean}>} loads
 * @returns {string[]}
 */
function failedUrls(loads) {
  return loads
    .filter(load => !load.url.startsWith(CHROME_PATH_URL) || !load.ok)
    .map(load => load.url);
}

/**
 * Waits for the Smart Page to settle, then lists what it rendered and loaded
 * across the document and every shadow root, since each Block links its own
 * stylesheet. A failed load never settles, so the wait gives up and the
 * report shows the failure.
 *
 * @param {MozBrowser} browser - The browser showing the Smart Page.
 * @param {string[]} elements - Custom elements the page should render.
 * @returns {Promise<{
 *   status: ?string,
 *   missingElements: string[],
 *   novaToken: string,
 *   headerBackground: ?string,
 *   stylesheets: Array<{href: string, hasRules: boolean}>,
 *   images: Array<{src: string, ok: boolean}>,
 *   stylesheetUrls: Array<{url: string, ok: boolean}>
 * }>}
 */
function collectResources(browser, elements) {
  return SpecialPowers.spawn(browser, [elements], async expectedElements => {
    const document = content.document.wrappedJSObject;
    const roots = () => {
      const found = [document];
      for (let i = 0; i < found.length; i++) {
        for (const element of found[i].querySelectorAll("*")) {
          if (element.shadowRoot) {
            found.push(element.shadowRoot);
          }
        }
      }
      return found;
    };
    const all = selector =>
      roots().flatMap(root => [...root.querySelectorAll(selector)]);
    // The page can't read the rules of /_chrome/ stylesheets, so read them
    // with the test's principal.
    const rulesOf = sheet => {
      try {
        return [...(Cu.unwaiveXrays(sheet)?.cssRules ?? [])];
      } catch {
        return [];
      }
    };
    const missingElements = () =>
      expectedElements.filter(
        tag => !all(tag).some(element => element.shadowRoot)
      );

    await ContentTaskUtils.waitForCondition(
      () =>
        document.querySelector("aitab-page")?.status == "ready" &&
        !missingElements().length &&
        all("link[rel=stylesheet]").every(link => rulesOf(link.sheet).length) &&
        all("img").every(image => image.complete),
      "The Smart Page settles",
      100,
      300
    ).catch(() => {});

    const sheets = [];
    const addSheet = (sheet, base) => {
      sheets.push({ sheet, base });
      for (const rule of rulesOf(sheet)) {
        if (rule.styleSheet) {
          addSheet(rule.styleSheet, rule.styleSheet.href);
        }
      }
    };
    for (const link of all("link[rel=stylesheet]")) {
      addSheet(link.sheet, link.href);
    }
    for (const root of roots()) {
      for (const sheet of root.adoptedStyleSheets) {
        addSheet(sheet, document.baseURI);
      }
    }

    const references = new Set();
    for (const { sheet, base } of sheets) {
      for (const rule of rulesOf(sheet)) {
        // @namespace uses url() syntax but names a namespace, it loads nothing.
        if (ChromeUtils.getClassName(rule) == "CSSNamespaceRule") {
          continue;
        }
        for (const [, , reference] of rule.cssText.matchAll(
          /url\(\s*(["']?)([^"')]+)\1\s*\)/g
        )) {
          if (!reference.startsWith("data:") && !reference.startsWith("#")) {
            references.add(new URL(reference, base).href);
          }
        }
      }
    }

    const header = all(".aitab-header")[0];

    return {
      status: document.querySelector("aitab-page")?.status,
      missingElements: missingElements(),
      novaToken: content
        .getComputedStyle(document.documentElement)
        .getPropertyValue("--color-violet-desaturated-90"),
      headerBackground: header
        ? content.getComputedStyle(header).backgroundImage
        : null,
      stylesheets: all("link[rel=stylesheet]").map(link => ({
        href: link.href,
        hasRules: !!rulesOf(link.sheet).length,
      })),
      images: await Promise.all(
        all("img").map(async image => ({
          src: image.src,
          ok: await image.decode().then(
            () => true,
            () => false
          ),
        }))
      ),
      stylesheetUrls: await Promise.all(
        [...references].map(async url => ({
          url,
          ok:
            url.startsWith("ai:") &&
            (await content.fetch(url).then(
              response => response.ok,
              () => false
            )),
        }))
      ),
    };
  });
}
