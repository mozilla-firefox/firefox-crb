/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

const ZOOM_LEVELS = [50, 110, 150];
const ZOOM_MODE_PREF = "browser.zoom.full";
const PAGE = `
  <!doctype html>
  <meta charset="utf-8">
  <h2 style="display: inline-block; font: 20px / 1 sans-serif">Zoom sample</h2>
`;
const IMAGE = `
  <img width="80" height="40" alt=""
       src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">
`;

describe("Default zoom in Accessibility settings", () => {
  const contentPrefs = Cc["@mozilla.org/content-pref/service;1"].getService(
    Ci.nsIContentPrefService2
  );
  const loadContext = Cu.createLoadContext();
  const defaultZoomPref = FullZoom.CONTENT_PREF_NAME;
  let tabs, settingsTab, zoomGroup, zoomSelect, originalZoom, zoomChanged;
  let firstTab, firstBaseline;

  beforeEach(async () => {
    tabs = [];
    zoomChanged = false;
    originalZoom = await new Promise(resolve => {
      let value;
      contentPrefs.getGlobal(defaultZoomPref, loadContext, {
        handleResult(pref) {
          value = pref.value;
        },
        handleCompletion() {
          resolve(value);
        },
      });
    });

    await openPreferencesViaOpenPreferencesAPI("accessibility", {
      leaveOpen: true,
    });
    settingsTab = gBrowser.selectedTab;
    tabs.push(settingsTab);
    zoomGroup = settingsTab.linkedBrowser.contentDocument.querySelector(
      'setting-group[groupid="zoom"]'
    );
    zoomSelect = zoomGroup.querySelector("#defaultZoom");
    await BrowserTestUtils.waitForMutationCondition(
      zoomSelect,
      { childList: true, subtree: true },
      () => zoomSelect.inputEl?.options.length > 0
    );
    firstTab = await openPage("example.org");
    firstBaseline = await measure(firstTab);
  });

  // Restore the default zoom before closing the fixture tabs.
  afterEach(async () => {
    for (const tab of tabs.reverse()) {
      await BrowserTestUtils.removeTab(tab);
    }
  });

  afterEach(async () => {
    if (!zoomChanged) {
      return;
    }

    await new Promise((resolve, reject) => {
      const callback = {
        handleCompletion: resolve,
        handleError: result =>
          reject(new Error(`Could not restore default zoom: ${result}`)),
      };
      if (originalZoom === undefined) {
        contentPrefs.removeGlobal(defaultZoomPref, loadContext, callback);
      } else {
        contentPrefs.setGlobal(
          defaultZoomPref,
          originalZoom,
          loadContext,
          callback
        );
      }
    });
  });

  function waitForZoomApplied(browser, url = browser.currentURI.spec) {
    return TestUtils.topicObserved(
      "browser-fullZoom:location-change",
      subject => subject === browser && browser.currentURI.spec === url
    );
  }

  async function selectTab(tab) {
    if (gBrowser.selectedTab !== tab) {
      await Promise.all([
        waitForZoomApplied(tab.linkedBrowser),
        BrowserTestUtils.switchTab(gBrowser, tab),
      ]);
    }
  }

  async function openPage(host, includeImage = true) {
    // Mochitest serves both versions of the document on local HTTPS aliases.
    const html = PAGE + (includeImage ? IMAGE : "");
    const uriString = `https://${host}/document-builder.sjs?html=${encodeURIComponent(html)}`;
    const tab = await BrowserTestUtils.openNewForegroundTab(
      gBrowser,
      "about:blank"
    );
    tabs.push(tab);
    const browser = tab.linkedBrowser;
    // A page load and Firefox's application of the saved zoom are separate.
    await Promise.all([
      waitForZoomApplied(browser, uriString),
      BrowserTestUtils.loadURIString({ browser, uriString }),
    ]);
    return tab;
  }

  async function setDefaultZoom(percent) {
    await selectTab(settingsTab);

    // The setting is written asynchronously. Wait for the global write before
    // selecting tabs that should pick up the new value.
    const { promise: saved, resolve } = Promise.withResolvers();
    const observer = {
      onContentPrefSet(domain, name, value, isPrivate) {
        if (domain === null && !isPrivate && Number(value) === percent / 100) {
          resolve();
        }
      },
      onContentPrefRemoved(domain, name, isPrivate) {
        if (domain === null && !isPrivate && percent === 100) {
          resolve();
        }
      },
    };
    contentPrefs.addObserverForName(defaultZoomPref, observer);
    try {
      zoomChanged = true;
      const select = zoomSelect.inputEl;
      select.value = String(percent);
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await saved;
    } finally {
      contentPrefs.removeObserverForName(defaultZoomPref, observer);
    }
  }

  async function measure(tab) {
    await selectTab(tab);
    return SpecialPowers.spawn(tab.linkedBrowser, [], () => {
      const doc = content.document;
      const heading = doc.querySelector("h2");
      const image = doc.querySelector("img");
      return {
        viewport: doc.documentElement.clientWidth,
        text: heading.getBoundingClientRect().width,
        image: image ? [image.width, image.height] : null,
      };
    });
  }

  function assertScaled(actual, expected, message) {
    // Viewport and glyph widths can round differently across platforms.
    Assert.lessOrEqual(Math.abs(actual - expected), expected * 0.05, message);
  }

  function checkTextZoom(current, baseline, percent, page) {
    assertScaled(
      current.text,
      (baseline.text * percent) / 100,
      `${page}: text at ${percent}%`
    );
    Assert.equal(
      current.viewport,
      baseline.viewport,
      `${page}: viewport width stays the same`
    );
    Assert.deepEqual(
      current.image,
      baseline.image,
      `${page}: image dimensions stay the same`
    );
  }

  it("scales both websites and Settings with full-page zoom", async () => {
    const second = await openPage("example.net", false);
    const secondWidth = (await measure(second)).viewport;
    await selectTab(settingsTab);
    const settingsRoot = zoomSelect.ownerDocument.documentElement;
    const settingsWidth = settingsRoot.clientWidth;

    for (const percent of ZOOM_LEVELS) {
      await setDefaultZoom(percent);
      assertScaled(
        (await measure(firstTab)).viewport,
        (firstBaseline.viewport * 100) / percent,
        `First site viewport at ${percent}%`
      );
      assertScaled(
        (await measure(second)).viewport,
        (secondWidth * 100) / percent,
        `Second site viewport at ${percent}%`
      );
      await selectTab(settingsTab);
      assertScaled(
        settingsRoot.clientWidth,
        (settingsWidth * 100) / percent,
        `Settings viewport at ${percent}%`
      );
    }
  });

  describe("when Zoom text only is enabled", () => {
    let originalZoomMode = null;

    beforeEach(async () => {
      await selectTab(settingsTab);
      originalZoomMode = getUserZoomMode();
      zoomGroup.querySelector("moz-checkbox").inputEl.click();
      Assert.ok(
        !Services.prefs.getBoolPref(ZOOM_MODE_PREF),
        "Zoom text only switches off full-page zoom"
      );
    });

    afterEach(() => {
      // Mochia can reach teardown before nested setup ran.
      const previousMode = originalZoomMode;
      originalZoomMode = null;
      if (previousMode === null || previousMode === getUserZoomMode()) {
        return;
      }
      if (previousMode === undefined) {
        Services.prefs.clearUserPref(ZOOM_MODE_PREF);
      } else {
        Services.prefs.setBoolPref(ZOOM_MODE_PREF, previousMode);
      }
    });

    function getUserZoomMode() {
      if (Services.prefs.prefHasUserValue(ZOOM_MODE_PREF)) {
        return Services.prefs.getBoolPref(ZOOM_MODE_PREF);
      }
      return undefined;
    }

    it("scales text at 50%, 110%, and 150% on already open sites", async () => {
      const secondTab = await openPage("example.net", false);
      const secondBaseline = await measure(secondTab);

      for (const percent of ZOOM_LEVELS) {
        await setDefaultZoom(percent);
        checkTextZoom(
          await measure(firstTab),
          firstBaseline,
          percent,
          "First site"
        );
        checkTextZoom(
          await measure(secondTab),
          secondBaseline,
          percent,
          "Second site"
        );
      }
    });

    it("applies 110% to a new tab and resets both tabs to 100%", async () => {
      await setDefaultZoom(110);
      checkTextZoom(await measure(firstTab), firstBaseline, 110, "First site");

      const newTab = await openPage("test1.example.org");
      checkTextZoom(await measure(newTab), firstBaseline, 110, "New site");

      await setDefaultZoom(100);
      Assert.deepEqual(
        await measure(firstTab),
        firstBaseline,
        "The first site returns to 100%"
      );
      Assert.deepEqual(
        await measure(newTab),
        firstBaseline,
        "The new site returns to 100%"
      );
    });
  });
});
