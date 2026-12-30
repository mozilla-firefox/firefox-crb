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

describe("Digest starters on the Smart Window page", () => {
  let aiWindow, otherWin;

  const prompts = () =>
    aiWindow.shadowRoot.querySelector("smartwindow-prompts");
  const starterTypes = () => prompts()?.prompts.map(({ type }) => type) ?? [];

  /**
   * Opens a fresh Smart Window page and waits for its starter row.
   */
  async function openPage() {
    ({ aiWindow } = await openStartersPage(win));
  }

  /**
   * Turns on the first suggestion through the create menu and digest form.
   */
  async function enableFirstSuggestion() {
    const createMenu = prompts().shadowRoot.querySelector(
      "smartwindow-digest-create-menu"
    );
    await createMenu.updateComplete;
    const button = createMenu.querySelector(".sw-digest-create-menu-trigger");
    await waitForRenderedWidth(button);
    // aiWindow.ownerGlobal is not the page's window, so send input to the
    // button's own window.
    const contentWin = button.documentGlobal;
    const { shadowRoot } = createMenu.querySelector("smartwindow-panel-list");
    await openPanelList(shadowRoot.querySelector("panel-list"), () =>
      EventUtils.synthesizeMouseAtCenter(button, {}, contentWin)
    );

    const [item] = shadowRoot.querySelectorAll(
      "panel-item:not(.panel-section-header)"
    );
    EventUtils.synthesizeMouseAtCenter(item, {}, contentWin);
    const { form } = await waitForDigestForm(aiWindow.ownerDocument);
    form.shadowRoot.querySelector(".description-input").focus();
    EventUtils.sendString("Zero-waste recipes", contentWin);
    await form.updateComplete;

    const submit = form.shadowRoot.querySelector(".submit-button");
    submit.scrollIntoView({ block: "center" });
    await new Promise(resolve => contentWin.requestAnimationFrame(resolve));
    EventUtils.synthesizeMouseAtCenter(submit, {}, contentWin);
  }

  beforeEach(async () => {
    await deleteAllDigests();
  });

  afterEach(async () => {
    if (otherWin) {
      await BrowserTestUtils.closeWindow(otherWin);
    }
    aiWindow = otherWin = null;
    await deleteAllDigests();
  });

  it("starts the row with each enabled digest, then the create menu", async () => {
    const enabled = await DigestManager.createDigest(digestFields("Tennis"), {
      enableNow: true,
    });
    await DigestManager.createDigest(digestFields("Zero-waste cooking"));

    await openPage();

    Assert.deepEqual(
      starterTypes().slice(0, 2),
      ["digest", "digest-create"],
      "The digest prompt comes first, then the create menu"
    );
    const pill = prompts().shadowRoot.querySelector(
      "smartwindow-digest-prompt"
    );
    await pill.updateComplete;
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

  describe("best suggestion", () => {
    const digestPrompts = () => [
      ...prompts().shadowRoot.querySelectorAll("smartwindow-digest-prompt"),
    ];

    /**
     * Stores the suggestion generation picked as best, with a report.
     *
     * @param {string} title
     * @returns {Promise<object>} The stored digest.
     */
    async function storeTryDigest(title) {
      const digest = await DigestManager.createDigest(digestFields(title));
      return DigestStore.updateDigest(digest.id, {
        best_suggestion: true,
        ai_tab_slug: [{ slug: "best-report", ran_at: 1000 }],
      });
    }

    it("starts the row with the best suggestion that has a report", async () => {
      const best = await storeTryDigest("Tennis");
      const other = await DigestManager.createDigest(
        digestFields("Zero-waste cooking")
      );
      await DigestManager.createDigest(digestFields("Chess"), {
        enableNow: true,
      });

      await openPage();

      Assert.deepEqual(
        starterTypes().slice(0, 3),
        ["digest", "digest", "digest-create"],
        "The best suggestion's prompt and the enabled digest come before the menu"
      );
      const [first] = prompts().prompts;
      ok(first.bestSuggestion, "The first prompt is the best suggestion's");
      is(first.id, best.id, "It is for the best suggestion");
      const menu = prompts().prompts.find(
        ({ type }) => type === "digest-create"
      );
      Assert.deepEqual(
        menu.suggestions.map(({ id }) => id),
        [other.id],
        "The create menu lists only the other suggestions"
      );

      const [pill] = await TestUtils.waitForCondition(
        () => digestPrompts().length && digestPrompts(),
        "The digest prompts render"
      );
      const label = pill.querySelector(".sw-digest-prompt-title");
      is(
        label.dataset.l10nId,
        "smartwindow-digest-prompt-try",
        "It is labeled as a digest to try"
      );
      Assert.deepEqual(
        JSON.parse(label.dataset.l10nArgs),
        { title: "Tennis" },
        "The label names the digest"
      );
      is(
        pill.querySelector(".sw-prompt-link").getAttribute("href"),
        AITab.buildViewerURL("best-report"),
        "It links to the suggestion's report"
      );
    });

    it("leaves a best suggestion without a report in the create menu", async () => {
      const digest = await DigestManager.createDigest(digestFields("Tennis"));
      await DigestStore.updateDigest(digest.id, { best_suggestion: true });

      await openPage();

      ok(
        !prompts().prompts.some(({ bestSuggestion }) => bestSuggestion),
        "There is no best suggestion prompt"
      );
      const menu = prompts().prompts.find(
        ({ type }) => type === "digest-create"
      );
      Assert.deepEqual(
        menu.suggestions.map(({ id }) => id),
        [digest.id],
        "The suggestion is in the create menu"
      );
    });

    it("turns the digest on without a highlight when opened", async () => {
      const best = await storeTryDigest("Tennis");
      await openPage();
      const link = await TestUtils.waitForCondition(
        () => digestPrompts()[0]?.querySelector(".sw-prompt-link[href]"),
        "The best suggestion's prompt renders"
      );
      await TestUtils.waitForCondition(
        () => link.getBoundingClientRect().width,
        "The prompt has rendered"
      );

      const opened = BrowserTestUtils.waitForNewTab(
        win.gBrowser,
        AITab.buildViewerURL("best-report"),
        false,
        true
      );
      EventUtils.synthesizeMouseAtCenter(
        link,
        { accelKey: true },
        link.documentGlobal
      );
      BrowserTestUtils.removeTab(await opened);

      await TestUtils.waitForCondition(
        async () =>
          (await DigestManager.getDigestById(best.id)).status ===
          DIGEST_STATUS.ENABLED,
        "The digest is turned on"
      );
      await TestUtils.waitForCondition(
        () =>
          prompts().prompts.some(
            ({ id, bestSuggestion }) => id === best.id && !bestSuggestion
          ),
        "The row shows it as an enabled digest"
      );
      const pill = await TestUtils.waitForCondition(
        () => digestPrompts().find(el => el.prompt.id === best.id),
        "The digest's prompt renders"
      );
      await pill.updateComplete;
      ok(
        !pill
          .querySelector(".sw-prompt-link")
          .classList.contains("sw-digest-highlighted"),
        "It isn't highlighted"
      );
      is(
        pill.querySelector(".sw-digest-prompt-title").textContent,
        "Tennis",
        "It is labeled with the title alone"
      );
    });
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

    it("updates its link when a new report finishes", async () => {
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

    it("opens an on-demand digest's unread report without a new report", async () => {
      const [digest] = await DigestManager.getEnabledDigests();
      await DigestStore.updateDigest(digest.id, {
        schedule: { type: "on-demand" },
        unread: true,
      });
      await openPage();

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
      ok(
        !(await DigestManager.getDigestById(digest.id)).unread,
        "The report is read"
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

  it("links a digest without a report to the error page", async () => {
    await DigestManager.createDigest(digestFields("Tennis"), {
      enableNow: true,
    });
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
      await openPage();
    });

    afterEach(async () => {
      generation.resolve(null);
      await TestUtils.waitForCondition(
        () => !DigestManager._reportRuns.size,
        "Every report run has settled"
      );
      sinon.restore();
    });

    /**
     * Middle-clicks the digest's prompt, which opens its page in a background
     * tab and starts its first report, then closes that tab.
     */
    async function middleClickPrompt() {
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
      const tabCount = win.gBrowser.tabs.length;
      const opened = BrowserTestUtils.waitForNewTab(
        win.gBrowser,
        AITab.buildViewerURL("tennis-suggested")
      );
      EventUtils.synthesizeMouseAtCenter(
        link,
        { button: 1 },
        link.documentGlobal
      );
      const tab = await opened;
      is(win.gBrowser.tabs.length, tabCount + 1, "Only one tab opens");
      BrowserTestUtils.removeTab(tab);
    }

    it("starts a scheduled digest's first report when its prompt is clicked", async () => {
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
        "The first report is being made"
      );
    });

    it("keeps the digest and its prompt, with no toast, when its first report fails", async () => {
      await middleClickPrompt();
      generation.reject(new Error("The report failed"));
      await TestUtils.waitForCondition(
        () => !DigestManager._reportRuns.size,
        "The report is done"
      );

      is(
        (await DigestManager.getDigestById(digest.id)).status,
        "enabled",
        "The digest stays enabled"
      );
      ok(
        prompts().prompts.some(
          ({ type, id }) => type === "digest" && id === digest.id
        ),
        "Its prompt stays"
      );
      is(errorToasts().length, 0, "No toast shows");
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
      await middleClickPrompt();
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
  });

  it("starts a digest's first report on Create and opens it from the success toast", async () => {
    const generation = Promise.withResolvers();
    sinon
      .stub(DigestManager, "_generateDigestReport")
      .callsFake(() => generation.promise);
    const suggestion = await DigestManager.createDigest(
      digestFields("Zero-waste cooking")
    );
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
    ok(
      DigestManager._generateDigestReport.calledOnceWith(suggestion.id),
      "Its first report starts"
    );
    const opened = BrowserTestUtils.waitForLocationChange(
      win.gBrowser,
      AITab.buildViewerURL("error")
    );
    EventUtils.synthesizeMouseAtCenter(viewButton, {}, doc.defaultView);
    await opened;
    ok(
      DigestManager._generateDigestReport.calledOnce,
      "View digest starts no second report"
    );

    generation.resolve(null);
    await TestUtils.waitForCondition(
      () => !DigestManager._reportRuns.size,
      "The report is done"
    );
    sinon.restore();
  });

  it("adds a digest's prompt as soon as it is enabled", async () => {
    await DigestManager.createDigest(digestFields("Zero-waste cooking"));
    await openPage();
    ok(!starterTypes().includes("digest"), "There is no digest prompt yet");

    await enableFirstSuggestion();

    await waitForChange(
      prompts().shadowRoot,
      () => starterTypes()[0] === "digest",
      "The new digest's prompt starts the row"
    );
    ok(
      !starterTypes().includes("digest-create"),
      "The create menu leaves once its last suggestion is enabled"
    );
  });

  it("puts a newly enabled digest's prompt first", async () => {
    const existing = await DigestManager.createDigest(digestFields("Tennis"), {
      enableNow: true,
    });
    await DigestManager.createDigest(digestFields("Zero-waste cooking"));
    await openPage();

    await enableFirstSuggestion();

    const digestIds = () =>
      prompts()
        .prompts.filter(({ type }) => type === "digest")
        .map(({ id }) => id);
    await waitForChange(
      prompts().shadowRoot,
      () => digestIds().length === 2,
      "The new digest's prompt is added"
    );
    const [first, second] = digestIds();
    isnot(first, existing.id, "The new digest's prompt comes first");
    is(second, existing.id, "The existing digest's prompt comes after it");
  });

  it("updates the row in other windows when a digest is enabled", async () => {
    await DigestManager.createDigest(digestFields("Zero-waste cooking"));
    otherWin = await openAIWindow();
    const { aiWindow: otherAIWindow } = await openStartersPage(otherWin);
    const otherPrompts = otherAIWindow.shadowRoot.querySelector(
      "smartwindow-prompts"
    );
    const otherTypes = () => otherPrompts.prompts.map(({ type }) => type);
    Assert.ok(
      otherTypes().includes("digest-create"),
      "The other window shows the create menu"
    );
    await SimpleTest.promiseFocus(win);
    await openPage();

    await enableFirstSuggestion();

    await waitForChange(
      otherPrompts.shadowRoot,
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
