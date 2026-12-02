/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AIStorage } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/ai/AIStorage.sys.mjs"
);
const { AITabStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/AITabStore.sys.mjs"
);

const HOST = "hotels-in-lisbon";

function surfaceWithTitle(title) {
  return {
    components: [
      { id: "root", component: "Page", header: "hdr", children: ["lead"] },
      { id: "hdr", component: "Header", title },
      {
        id: "lead",
        component: "TextBlock",
        lead: "Budget Central Hostel is $72 / night.",
      },
    ],
    dataModel: {},
  };
}

async function storePage(title, isEdit) {
  const page = { convId: "conv-aitab", slug: HOST, title };
  await (isEdit ? AITabStore.edit(page) : AITabStore.create(page));
  await AIStorage.put(
    HOST,
    "/index.aitab",
    JSON.stringify({
      title,
      components: { metadata: {}, surface: surfaceWithTitle(title) },
    }),
    "application/vnd.mozilla.aitab+json"
  );
}

function readPage(browser, expectedTitle) {
  return SpecialPowers.spawn(browser, [expectedTitle], async title => {
    let page;
    await ContentTaskUtils.waitForCondition(() => {
      page = content.document.querySelector("aitab-page")?.wrappedJSObject;
      const header = page?.shadowRoot?.querySelector("aitab-header");
      return page?.status == "ready" && header?.title == title;
    }, `The AITab page shows "${title}"`);

    const root = page.shadowRoot;
    const script = content.document.createElement("script");
    script.textContent = "document.documentElement.dataset.injected = 'yes';";
    content.document.head.append(script);

    return {
      origin: content.origin,
      injected: content.document.documentElement.dataset.injected,
      hasL10n: !!content.document.l10n,
      title: content.document.title,
      createdAt: root.querySelector("aitab-header").createdAt,
      lead: root.querySelector("aitab-text-block")?.heading,
    };
  });
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [["network.ai-scheme.enabled", true]],
  });

  registerCleanupFunction(async () => {
    await AITabStore.destroyDatabase();
    await new Promise(resolve =>
      Services.clearData.deleteDataFromPrincipal(
        Services.scriptSecurityManager.createContentPrincipal(
          Services.io.newURI(`ai://${HOST}`),
          {}
        ),
        false,
        Ci.nsIClearDataService.CLEAR_DOM_QUOTA,
        resolve
      )
    );
  });
});

add_task(async function test_aitab_document_is_rendered() {
  await storePage("Hotels in Lisbon", false);

  const tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    `ai://${HOST}/`
  );
  let otherTab;
  try {
    const rendered = await readPage(tab.linkedBrowser, "Hotels in Lisbon");

    Assert.equal(rendered.origin, `ai://${HOST}`, "It keeps its origin");
    Assert.equal(
      rendered.injected,
      undefined,
      "The CSP of AITab documents blocks inline scripts"
    );
    Assert.ok(rendered.hasL10n, "The AITab document is localized");
    Assert.equal(rendered.title, "Hotels in Lisbon");
    Assert.equal(rendered.lead, "Budget Central Hostel is $72 / night.");
    Assert.ok(rendered.createdAt, "The parent provides the creation date");

    // A modification made while another tab is selected shows up when the
    // page is selected again.
    otherTab = await BrowserTestUtils.openNewForegroundTab(gBrowser);
    await storePage("Hotels in Porto", true);
    await BrowserTestUtils.switchTab(gBrowser, tab);
    const refreshed = await readPage(tab.linkedBrowser, "Hotels in Porto");
    Assert.equal(refreshed.title, "Hotels in Porto");
  } finally {
    if (otherTab) {
      BrowserTestUtils.removeTab(otherTab);
    }
    BrowserTestUtils.removeTab(tab);
  }
});
