/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  AITab: "moz-src:///browser/components/aiwindow/models/aitab/AITab.sys.mjs",
  DigestActivity:
    "moz-src:///browser/components/aiwindow/ui/modules/DigestActivity.sys.mjs",
  DigestStore:
    "moz-src:///browser/components/aiwindow/models/memories/digests/DigestStore.sys.mjs",
});

let win;

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.smartwindow.memories.generateFromConversation", true],
      ["browser.smartwindow.memories.generateFromHistory", true],
    ],
  });
  win = await openSharedAIWindow();
});

function digestFields(title) {
  return {
    memory_id: `memory-${title}`,
    title,
    description: `Updates on ${title}`,
    domains: [],
    schedule: { type: "daily", hour: 9, minute: 0 },
  };
}

/**
 * @param {string} title
 * @returns {Promise<object>} An enabled digest with a finished report.
 */
async function enabledDigestWithReport(title) {
  const digest = await DigestManager.createDigest(digestFields(title), {
    enableNow: true,
  });
  return DigestStore.updateDigest(digest.id, {
    ai_tab_slug: [{ slug: `${digest.id}-report`, ran_at: Date.now() }],
  });
}

describe("Digest starters on the Smart Window page", () => {
  let aiWindow, otherWin;

  const prompts = () =>
    aiWindow.shadowRoot.querySelector("smartwindow-prompts");
  const starterTypes = () => prompts()?.prompts.map(({ type }) => type) ?? [];

  /**
   * Opens a fresh Smart Window page and waits for its starter row.
   */
  async function openPage() {
    aiWindow = await openOnlyAIWindowTab(win);
    await TestUtils.waitForCondition(
      () => prompts()?.prompts.some(({ type }) => type === "chat"),
      "The starter row loads"
    );
  }

  /**
   * Turns on the first suggestion through the create menu and digest form.
   */
  async function enableFirstSuggestion() {
    const createMenu = await TestUtils.waitForCondition(
      () =>
        prompts().shadowRoot.querySelector("smartwindow-digest-create-menu"),
      "The create menu renders"
    );
    const button = createMenu.querySelector(".sw-digest-create-menu-trigger");
    await TestUtils.waitForCondition(
      () => button.getBoundingClientRect().width,
      "The button has rendered"
    );
    // aiWindow.ownerGlobal is not the page's window, so send input to the
    // button's own window.
    const contentWin = button.documentGlobal;
    const shown = BrowserTestUtils.waitForEvent(createMenu, "shown");
    EventUtils.synthesizeMouseAtCenter(button, {}, contentWin);
    await shown;

    const [item] = createMenu
      .querySelector("smartwindow-panel-list")
      .shadowRoot.querySelectorAll("panel-item:not(.panel-section-header)");
    EventUtils.synthesizeMouseAtCenter(item, {}, contentWin);
    const doc = aiWindow.ownerDocument;
    const form = await TestUtils.waitForCondition(
      () =>
        doc.body
          .querySelector("smartwindow-digest-modal")
          ?.shadowRoot?.querySelector("smartwindow-digest-form"),
      "The digest form opens"
    );
    await form.updateComplete;
    form.shadowRoot.querySelector(".description-input").focus();
    EventUtils.sendString("Zero-waste recipes", contentWin);
    await form.updateComplete;

    const submit = form.shadowRoot.querySelector(".submit-button");
    submit.scrollIntoView({ block: "center" });
    await new Promise(resolve => contentWin.requestAnimationFrame(resolve));
    EventUtils.synthesizeMouseAtCenter(submit, {}, contentWin);
  }

  let stubbedReport;

  /**
   * Stubs report generation so every run keeps going until the test ends.
   */
  function stubReport() {
    stubbedReport = Promise.withResolvers();
    sinon
      .stub(DigestManager, "_generateDigestReport")
      .callsFake(() => stubbedReport.promise);
  }

  beforeEach(async () => {
    await deleteAllDigests();
  });

  afterEach(async () => {
    if (stubbedReport) {
      stubbedReport.resolve(null);
      await TestUtils.waitForCondition(
        () => !DigestManager._reportRuns.size,
        "Every report run has settled"
      );
      sinon.restore();
      DigestActivity.takeCreateFailures();
      stubbedReport = null;
    }
    if (otherWin) {
      await BrowserTestUtils.closeWindow(otherWin);
    }
    aiWindow = otherWin = null;
    await deleteAllDigests();
  });

  it("starts the row with each enabled digest, then the create menu", async () => {
    const enabled = await enabledDigestWithReport("Tennis");
    await DigestManager.createDigest(digestFields("Zero-waste cooking"));

    await openPage();

    Assert.deepEqual(
      starterTypes().slice(0, 2),
      ["digest", "digest-create"],
      "The digest prompt comes first, then the create menu"
    );
    const pill = await TestUtils.waitForCondition(
      () => prompts().shadowRoot.querySelector("smartwindow-digest-prompt"),
      "The digest prompt renders"
    );
    is(pill.prompt.id, enabled.id, "The prompt is for the enabled digest");
    is(pill.prompt.title, "Tennis", "The prompt shows the digest's title");
    is(
      pill.querySelector(".sw-digest-prompt-icon").getAttribute("src"),
      "chrome://browser/content/aiwindow/assets/smart-page-16.svg",
      "The prompt shows the smart page icon"
    );
    const deleteButton = pill.querySelector(".sw-prompt-dismiss");
    is(
      deleteButton.dataset.l10nId,
      "aiwindow-digest-delete",
      "An enabled digest's button is labeled delete"
    );
    is(
      deleteButton.querySelector("img").getAttribute("src"),
      "chrome://global/skin/icons/delete.svg",
      "An enabled digest's button shows the trash icon"
    );
  });

  describe("with a report", () => {
    let reportURL;

    beforeEach(async () => {
      sinon.stub(DigestManager, "_generateDigestReport").resolves(null);
      const digest = await DigestManager.createDigest(digestFields("Tennis"), {
        enableNow: true,
      });
      await DigestStore.updateDigest(digest.id, {
        ai_tab_slug: [
          { slug: "tennis-old", ran_at: 1000 },
          { slug: "tennis-new", ran_at: 2000 },
        ],
      });
      reportURL = AITab.buildViewerURL("tennis-new");
      await openPage();
    });

    afterEach(async () => {
      await TestUtils.waitForCondition(
        () => !DigestManager._reportRuns.size,
        "Every report run has settled"
      );
      sinon.restore();
    });

    /**
     * Clicks the digest prompt.
     *
     * @param {object} [eventOptions] - Options for the synthesized click.
     */
    async function clickDigestPrompt(eventOptions = {}) {
      const link = await TestUtils.waitForCondition(
        () =>
          prompts()
            .shadowRoot.querySelector("smartwindow-digest-prompt")
            ?.querySelector(".sw-prompt-link[href]"),
        "The digest prompt links to its report"
      );
      is(link.getAttribute("href"), reportURL, "It links to the newest report");
      await TestUtils.waitForCondition(
        () => link.getBoundingClientRect().width,
        "The prompt has rendered"
      );
      EventUtils.synthesizeMouseAtCenter(
        link,
        eventOptions,
        link.documentGlobal
      );
    }

    it("opens the newest report in the current tab", async () => {
      const opened = BrowserTestUtils.waitForLocationChange(
        win.gBrowser,
        reportURL
      );
      await clickDigestPrompt();
      await opened;
      is(win.gBrowser.tabs.length, 1, "The report opens without a new tab");
    });

    it("links to a report that finishes while the prompt shows", async () => {
      const [digest] = await DigestManager.getEnabledDigests();
      const link = await TestUtils.waitForCondition(
        () =>
          prompts()
            .shadowRoot.querySelector("smartwindow-digest-prompt")
            ?.querySelector(".sw-prompt-link[href]"),
        "The digest prompt has a link"
      );
      is(link.getAttribute("href"), reportURL, "It links to the newest report");

      const newURL = AITab.buildViewerURL("tennis-newest");
      DigestManager._generateDigestReport.callsFake(async id =>
        DigestStore.updateDigest(id, {
          ai_tab_slug: [
            ...digest.ai_tab_slug,
            { slug: "tennis-newest", ran_at: 3000 },
          ],
        })
      );
      await DigestManager.generateDigestReport(digest.id);
      await TestUtils.waitForCondition(
        () => link.getAttribute("href") === newURL,
        "The prompt links to the report that just finished"
      );
    });

    it("loads the new report in place of the one the click opened", async () => {
      const [digest] = await DigestManager.getEnabledDigests();
      await DigestManager.editDigest(digest.id, {
        schedule: { type: "on-demand" },
      });
      const report = Promise.withResolvers();
      DigestManager._generateDigestReport.callsFake(async id => {
        await report.promise;
        const { ai_tab_slug } = await DigestManager.getDigestById(id);
        return DigestStore.updateDigest(id, {
          ai_tab_slug: [
            ...ai_tab_slug,
            { slug: "tennis-newest", ran_at: 3000 },
          ],
        });
      });
      await openPage();
      const pageURL = win.gBrowser.currentURI.spec;

      const opened = BrowserTestUtils.waitForLocationChange(
        win.gBrowser,
        reportURL
      );
      await clickDigestPrompt();
      await opened;

      const newURL = AITab.buildViewerURL("tennis-newest");
      const loaded = BrowserTestUtils.waitForLocationChange(
        win.gBrowser,
        newURL
      );
      report.resolve();
      await loaded;

      const back = BrowserTestUtils.waitForLocationChange(
        win.gBrowser,
        pageURL
      );
      win.gBrowser.goBack();
      await back;
      ok(true, "Back skips the report the new one replaced");
    });

    it("starts a new report for an on-demand digest before opening it", async () => {
      const [digest] = await DigestManager.getEnabledDigests();
      await DigestManager.editDigest(digest.id, {
        schedule: { type: "on-demand" },
      });
      await openPage();

      const opened = BrowserTestUtils.waitForLocationChange(
        win.gBrowser,
        reportURL
      );
      await clickDigestPrompt();
      await opened;
      ok(
        DigestManager._generateDigestReport.calledOnceWith(digest.id),
        "A new report was made"
      );
    });

    it("opens a scheduled digest without a new report", async () => {
      const opened = BrowserTestUtils.waitForLocationChange(
        win.gBrowser,
        reportURL
      );
      await clickDigestPrompt();
      await opened;
      ok(
        DigestManager._generateDigestReport.notCalled,
        "No new report was made"
      );
    });

    it("starts a new report for a scheduled digest edited since its last one", async () => {
      const [digest] = await DigestManager.getEnabledDigests();
      await DigestManager.editDigest(digest.id, {
        description: "Grand Slam results",
      });
      await openPage();

      const opened = BrowserTestUtils.waitForLocationChange(
        win.gBrowser,
        reportURL
      );
      await clickDigestPrompt();
      await opened;
      ok(
        DigestManager._generateDigestReport.calledOnceWith(digest.id),
        "A new report was made with the edit"
      );
    });

    it("opens the newest report in a new tab on an accel click", async () => {
      const opened = BrowserTestUtils.waitForNewTab(
        win.gBrowser,
        reportURL,
        false,
        true
      );
      await clickDigestPrompt({ accelKey: true });
      BrowserTestUtils.removeTab(await opened);
    });
  });

  it("links a digest without a page yet to the error page while its first report runs", async () => {
    stubReport();
    const digest = await DigestManager.createDigest(digestFields("Tennis"), {
      enableNow: true,
    });
    DigestManager.generateDigestReport(digest.id);
    await openPage();
    const link = await TestUtils.waitForCondition(
      () =>
        prompts()
          .shadowRoot.querySelector("smartwindow-digest-prompt")
          ?.querySelector(".sw-prompt-link[href]"),
      "The digest prompt has a link"
    );
    is(
      link.getAttribute("href"),
      AITab.buildViewerURL("error"),
      "It links to the error page"
    );
  });

  it("returns a digest whose first report was cut off to the create menu", async () => {
    const digest = await DigestManager.createDigest(digestFields("Tennis"), {
      enableNow: true,
    });

    await openPage();

    await TestUtils.waitForCondition(
      () =>
        prompts()
          .prompts.find(({ type }) => type === "digest-create")
          ?.suggestions.some(({ id }) => id === digest.id),
      "The digest is back in the create menu"
    );
    ok(!starterTypes().includes("digest"), "It has no prompt");
    is(
      (await DigestManager.getDigestById(digest.id)).status,
      "suggested",
      "It is a suggestion again"
    );
    Assert.deepEqual(
      DigestActivity.takeCreateFailures(),
      [],
      "No toast is owed"
    );
  });

  describe("new digest", () => {
    let digest, generation;

    const errorToasts = () =>
      [
        ...aiWindow.ownerDocument.body.querySelectorAll(
          "smartwindow-digest-toast"
        ),
      ].filter(toast => toast.type === "error");

    beforeEach(async () => {
      generation = Promise.withResolvers();
      sinon
        .stub(DigestManager, "_generateDigestReport")
        .callsFake(() => generation.promise);
      digest = await DigestManager.createDigest(digestFields("Tennis"), {
        enableNow: true,
      });
      digest = await DigestStore.updateDigest(digest.id, {
        ai_tab_slug: [{ slug: "tennis-suggested", ran_at: null }],
      });
      DigestActivity.startFirstReport(digest);
      await openPage();
    });

    afterEach(async () => {
      generation.resolve(null);
      await TestUtils.waitForCondition(
        () => !DigestManager._reportRuns.size,
        "Every report run has settled"
      );
      sinon.restore();
      DigestActivity.takeCreateFailures();
    });

    /**
     * Removes the error toasts from the page.
     */
    function removeErrorToasts() {
      for (const toast of errorToasts()) {
        toast.remove();
      }
    }

    it("opens its page without starting another report when its prompt is clicked", async () => {
      const link = await TestUtils.waitForCondition(
        () =>
          prompts()
            .shadowRoot.querySelector("smartwindow-digest-prompt")
            ?.querySelector(".sw-prompt-link[href]"),
        "The digest prompt has a link"
      );
      await TestUtils.waitForCondition(
        () => link.getBoundingClientRect().width,
        "The prompt has rendered"
      );
      const opened = BrowserTestUtils.waitForLocationChange(
        win.gBrowser,
        AITab.buildViewerURL("tennis-suggested")
      );
      EventUtils.synthesizeMouseAtCenter(link, {}, link.documentGlobal);
      await opened;
      ok(
        DigestManager._generateDigestReport.calledOnceWith(digest.id),
        "Only the first report started when it was created is being made"
      );

      generation.reject(new Error("The report failed"));
      await TestUtils.waitForCondition(
        async () =>
          (await DigestManager.getDigestById(digest.id)).status === "suggested",
        "The digest is a suggestion again"
      );
      ok(
        DigestActivity.takeCreateFailures().some(({ id }) => id === digest.id),
        "A toast is owed for the next Smart Window page"
      );
    });

    it("puts the digest back in the create menu with a toast when its first report fails", async () => {
      generation.reject(new Error("The report failed"));

      const [toast] = await TestUtils.waitForCondition(
        () => errorToasts().length && errorToasts(),
        "A toast says the digest couldn't be created"
      );
      is(toast.mode, "default", "The toast is for creating a digest");
      is(toast.digest.title, "Tennis", "The toast names the digest");
      await TestUtils.waitForCondition(
        () =>
          prompts()
            .prompts.find(({ type }) => type === "digest-create")
            ?.suggestions.some(({ id }) => id === digest.id),
        "The suggestion is back in the create menu"
      );
      ok(
        !prompts().prompts.some(
          ({ type, id }) => type === "digest" && id === digest.id
        ),
        "Its prompt is gone"
      );
      removeErrorToasts();
    });

    it("shows the first report on the page the click opened", async () => {
      const link = await TestUtils.waitForCondition(
        () =>
          prompts()
            .shadowRoot.querySelector("smartwindow-digest-prompt")
            ?.querySelector(".sw-prompt-link[href]"),
        "The digest prompt has a link"
      );
      await TestUtils.waitForCondition(
        () => link.getBoundingClientRect().width,
        "The prompt has rendered"
      );
      const pageURL = AITab.buildViewerURL("tennis-suggested");
      const opened = BrowserTestUtils.waitForLocationChange(
        win.gBrowser,
        pageURL
      );
      EventUtils.synthesizeMouseAtCenter(link, {}, link.documentGlobal);
      await opened;
      await BrowserTestUtils.browserLoaded(
        win.gBrowser.selectedBrowser,
        false,
        pageURL
      );

      const reloaded = BrowserTestUtils.browserLoaded(
        win.gBrowser.selectedBrowser,
        false,
        pageURL
      );
      await DigestStore.updateDigest(digest.id, {
        ai_tab_slug: [{ slug: "tennis-suggested", ran_at: Date.now() }],
      });
      generation.resolve(null);
      await reloaded;
      ok(true, "The page reloads to show its first report");
    });

    it("keeps the digest once its first report is made", async () => {
      await DigestStore.updateDigest(digest.id, {
        ai_tab_slug: [{ slug: "tennis-suggested", ran_at: Date.now() }],
      });
      generation.resolve(null);
      await TestUtils.waitForCondition(
        () => !DigestManager._reportRuns.size,
        "The report is done"
      );

      is(
        (await DigestManager.getDigestById(digest.id)).status,
        "enabled",
        "The digest stays enabled"
      );
      is(errorToasts().length, 0, "No toast shows");
    });

    it("waits to show the failure toast until a Smart Window page is visible", async () => {
      const doc = aiWindow.ownerDocument;
      const pageTab = win.gBrowser.selectedTab;
      const otherTab = await BrowserTestUtils.openNewForegroundTab(
        win.gBrowser,
        "about:blank"
      );
      await TestUtils.waitForCondition(
        () => doc.visibilityState === "hidden",
        "The Smart Window page is hidden"
      );
      const failed = TestUtils.topicObserved(
        DigestActivity.DIGEST_CREATE_FAILED
      );
      generation.reject(new Error("The report failed"));
      await failed;
      is(errorToasts().length, 0, "No toast shows on a hidden page");

      await BrowserTestUtils.switchTab(win.gBrowser, pageTab);
      await TestUtils.waitForCondition(
        () => errorToasts().length === 1,
        "The toast shows once the page is visible"
      );
      BrowserTestUtils.removeTab(otherTab);
      removeErrorToasts();
    });
  });

  it("starts the new digest's first report", async () => {
    stubReport();
    const suggestion = await DigestManager.createDigest(
      digestFields("Zero-waste cooking")
    );
    await openPage();

    await enableFirstSuggestion();

    await TestUtils.waitForCondition(
      () => DigestManager._generateDigestReport.calledWith(suggestion.id),
      "The first report starts"
    );
    ok(
      DigestManager.isGeneratingReport(suggestion.id),
      "The first report is running"
    );
  });

  it("opens the digest's report from the success toast", async () => {
    stubReport();
    await DigestManager.createDigest(digestFields("Zero-waste cooking"));
    await openPage();
    await enableFirstSuggestion();

    const doc = aiWindow.ownerDocument;
    const viewButton = await TestUtils.waitForCondition(
      () =>
        doc.body
          .querySelector("smartwindow-digest-toast:popover-open")
          ?.shadowRoot.querySelector(".view-button"),
      "The success toast shows"
    );
    const opened = BrowserTestUtils.waitForLocationChange(
      win.gBrowser,
      AITab.buildViewerURL("error")
    );
    EventUtils.synthesizeMouseAtCenter(viewButton, {}, doc.defaultView);
    await opened;
  });

  it("adds a digest's prompt as soon as it is enabled", async () => {
    stubReport();
    await DigestManager.createDigest(digestFields("Zero-waste cooking"));
    await openPage();
    ok(!starterTypes().includes("digest"), "There is no digest prompt yet");

    await enableFirstSuggestion();

    await TestUtils.waitForCondition(
      () => starterTypes()[0] === "digest",
      "The new digest's prompt starts the row"
    );
    ok(
      !starterTypes().includes("digest-create"),
      "The create menu leaves once its last suggestion is enabled"
    );
  });

  it("puts a newly enabled digest's prompt first", async () => {
    stubReport();
    const existing = await enabledDigestWithReport("Tennis");
    await DigestManager.createDigest(digestFields("Zero-waste cooking"));
    await openPage();

    await enableFirstSuggestion();

    const digestIds = () =>
      prompts()
        .prompts.filter(({ type }) => type === "digest")
        .map(({ id }) => id);
    await TestUtils.waitForCondition(
      () => digestIds().length === 2,
      "The new digest's prompt is added"
    );
    const [first, second] = digestIds();
    isnot(first, existing.id, "The new digest's prompt comes first");
    is(second, existing.id, "The existing digest's prompt comes after it");
  });

  it("updates the row in other windows when a digest is enabled", async () => {
    stubReport();
    await DigestManager.createDigest(digestFields("Zero-waste cooking"));
    otherWin = await openAIWindow();
    const otherAIWindow = await openOnlyAIWindowTab(otherWin);
    const otherTypes = () =>
      otherAIWindow.shadowRoot
        .querySelector("smartwindow-prompts")
        ?.prompts.map(({ type }) => type) ?? [];
    await TestUtils.waitForCondition(
      () => otherTypes().includes("digest-create"),
      "The other window shows the create menu"
    );
    await SimpleTest.promiseFocus(win);
    await openPage();

    await enableFirstSuggestion();

    await TestUtils.waitForCondition(
      () => otherTypes()[0] === "digest",
      "The other window's row starts with the new digest's prompt"
    );
    ok(
      !otherTypes().includes("digest-create"),
      "The other window's create menu leaves"
    );
  });

  describe("with memories off", () => {
    beforeEach(async () => {
      await SpecialPowers.pushPrefEnv({
        set: [
          ["browser.smartwindow.memories.generateFromConversation", false],
          ["browser.smartwindow.memories.generateFromHistory", false],
        ],
      });
    });

    afterEach(async () => {
      await SpecialPowers.popPrefEnv();
    });

    it("leaves digests out", async () => {
      await DigestManager.createDigest(digestFields("Tennis"), {
        enableNow: true,
      });
      await DigestManager.createDigest(digestFields("Zero-waste cooking"));

      await openPage();

      ok(
        !starterTypes().some(type => type.startsWith("digest")),
        "No digest prompt or create menu is shown"
      );
    });
  });

  describe("with the pref off", () => {
    beforeEach(async () => {
      await SpecialPowers.pushPrefEnv({
        set: [["browser.smartwindow.memories.dailyDigest.enabled", false]],
      });
    });

    afterEach(async () => {
      await SpecialPowers.popPrefEnv();
    });

    it("leaves digests out", async () => {
      await DigestManager.createDigest(digestFields("Tennis"), {
        enableNow: true,
      });
      await DigestManager.createDigest(digestFields("Zero-waste cooking"));

      await openPage();

      ok(
        !starterTypes().some(type => type.startsWith("digest")),
        "No digest prompt or create menu is shown"
      );
    });
  });
});
