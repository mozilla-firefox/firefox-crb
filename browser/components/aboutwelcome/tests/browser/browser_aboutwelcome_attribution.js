"use strict";

const { ASRouter } = ChromeUtils.importESModule(
  "resource:///modules/asrouter/ASRouter.sys.mjs"
);
const { AboutWelcomeDefaults } = ChromeUtils.importESModule(
  "resource:///modules/aboutwelcome/AboutWelcomeDefaults.sys.mjs"
);
const { AttributionCode } = ChromeUtils.importESModule(
  "moz-src:///browser/components/attribution/AttributionCode.sys.mjs"
);
const { AddonRepository } = ChromeUtils.importESModule(
  "resource://gre/modules/addons/AddonRepository.sys.mjs"
);

const TEST_ATTRIBUTION_DATA = {
  source: "addons.mozilla.org",
  medium: "referral",
  campaign: "non-fx-button",
  // with the sinon override, the id doesn't matter
  content: "rta:whatever",
};

const TEST_ADDON_INFO = [
  {
    name: "Test Add-on",
    sourceURI: { scheme: "https", spec: "https://test.xpi" },
    icons: { 32: "test.png", 64: "test.png" },
    type: "extension",
  },
];

const TEST_UA_ATTRIBUTION_DATA = {
  ua: "chrome",
};

const TEST_SMART_WINDOW_ATTRIBUTION_DATA = {
  campaign: "smart_window",
};

const TEST_PROTON_CONTENT = [
  {
    id: "AW_STEP1",
    content: {
      title: "Step 1",
      primary_button: {
        label: "Next",
        action: {
          navigate: true,
        },
      },
    },
  },
  {
    id: "AW_STEP2",
    content: {
      title: "Step 2",
      primary_button: {
        label: {
          string_id: "onboarding-multistage-import-primary-button-label",
        },
        action: {
          type: "SHOW_MIGRATION_WIZARD",
          data: {},
        },
      },
    },
  },
];

async function openRTAMOWithAttribution() {
  const sandbox = sinon.createSandbox();
  sandbox.stub(AddonRepository, "getAddonsByIDs").resolves(TEST_ADDON_INFO);

  await AttributionCode.deleteFileAsync();
  await ASRouter.forceAttribution(TEST_ATTRIBUTION_DATA);

  AttributionCode._clearCache();
  const data = await AttributionCode.getAttrDataAsync();

  Assert.equal(
    data.source,
    "addons.mozilla.org",
    "Attribution data should be set"
  );

  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "about:welcome",
    true
  );
  registerCleanupFunction(async () => {
    BrowserTestUtils.removeTab(tab);
    await ASRouter.forceAttribution("");
    sandbox.restore();
  });
  return tab.linkedBrowser;
}

/**
 * Setup and test RTAMO welcome UI
 */
async function test_screen_content(
  browser,
  experiment,
  expectedSelectors = [],
  unexpectedSelectors = []
) {
  await SpecialPowers.spawn(
    browser,
    [{ expectedSelectors, experiment, unexpectedSelectors }],
    async ({
      expectedSelectors: expected,
      experiment: experimentName,
      unexpectedSelectors: unexpected,
    }) => {
      for (let selector of expected) {
        await ContentTaskUtils.waitForCondition(
          () => content.document.querySelector(selector),
          `Should render ${selector} in ${experimentName}`
        );
      }
      for (let selector of unexpected) {
        ok(
          !content.document.querySelector(selector),
          `Should not render ${selector} in ${experimentName}`
        );
      }
    }
  );
}

add_setup(async () => {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.backup.restore.enabled", false]],
  });
});

add_task(async function test_rtamo_attribution() {
  let browser = await openRTAMOWithAttribution();

  await test_screen_content(
    browser,
    "RTAMO UI",
    // Expected selectors:
    [
      "div.onboardingContainer",
      "h2[data-l10n-id='mr1-return-to-amo-addon-title']",
      "div.rtamo-icon",
      "button.primary",
      "button.secondary",
    ],
    // Unexpected selectors:
    [
      "main.AW_STEP1",
      "main.AW_STEP2",
      "main.AW_STEP3",
      "div.tiles-container.info",
    ]
  );
});

async function openMultiStageWithUserAgentAttribution() {
  const sandbox = sinon.createSandbox();
  await ASRouter.forceAttribution(TEST_UA_ATTRIBUTION_DATA);
  const TEST_PROTON_JSON = JSON.stringify(TEST_PROTON_CONTENT);

  await setAboutWelcomePref(true);
  await pushPrefs(["browser.aboutwelcome.screens", TEST_PROTON_JSON]);

  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "about:welcome",
    true
  );
  registerCleanupFunction(async () => {
    BrowserTestUtils.removeTab(tab);
    await ASRouter.forceAttribution("");
    sandbox.restore();
  });
  return tab.linkedBrowser;
}

async function onButtonClick(browser, elementId) {
  await SpecialPowers.spawn(
    browser,
    [{ elementId }],
    async ({ elementId: buttonId }) => {
      await ContentTaskUtils.waitForCondition(
        () => content.document.querySelector(buttonId),
        buttonId
      );
      let button = content.document.querySelector(buttonId);
      button.click();
    }
  );
}

add_task(async function test_ua_attribution() {
  let browser = await openMultiStageWithUserAgentAttribution();

  await test_screen_content(
    browser,
    "multistage step 1 with ua attribution",
    // Expected selectors:
    ["div.onboardingContainer", "main.AW_STEP1", "button.primary"],
    // Unexpected selectors:
    ["main.AW_STEP2"]
  );

  await onButtonClick(browser, "button.primary");

  await test_screen_content(
    browser,
    "multistage step 2 with ua attribution",
    // Expected selectors:
    [
      "div.onboardingContainer",
      "main.AW_STEP2",
      "button.primary[data-l10n-args*='Google Chrome']",
    ],
    // Unexpected selectors:
    ["main.AW_STEP1"]
  );
});

add_task(async function test_smart_window_attribution() {
  const sandbox = sinon.createSandbox();

  await AttributionCode.deleteFileAsync();
  await ASRouter.forceAttribution(TEST_SMART_WINDOW_ATTRIBUTION_DATA);

  AttributionCode._clearCache();
  const data = await AttributionCode.getAttrDataAsync();

  Assert.equal(
    data.campaign,
    "smart_window",
    "Attribution campaign should be set"
  );

  const attributionContent = await AboutWelcomeDefaults.getAttributionContent();

  Assert.equal(
    attributionContent.campaign,
    "smart_window",
    "Smart Window campaign was returned"
  );
  Assert.equal(
    Services.prefs.getBoolPref("browser.smartwindow.enabled", false),
    true,
    "Smart Window enabled pref is set to true"
  );

  registerCleanupFunction(async () => {
    await ASRouter.forceAttribution("");
    Services.prefs.clearUserPref("browser.smartwindow.enabled");
    sandbox.restore();
  });
});

/**
 * Returns which Smart Window screens the campaign would show, for the current
 * value of the refresh pref.
 *
 * @param {object[]} screens
 * @returns {Promise<string[]>}
 */
async function getShownSmartWindowScreens(screens) {
  const { TargetingContext } = ChromeUtils.importESModule(
    "resource://messaging-system/targeting/Targeting.sys.mjs"
  );
  const context = new TargetingContext({ isSmartWindowOnboarding: true });
  const shown = [];
  for (const screen of screens.filter(s =>
    s.id.startsWith("AW_SMART_WINDOW")
  )) {
    if (await context.evalWithDefault(screen.targeting)) {
      shown.push(screen.id);
    }
  }
  return shown;
}

add_task(async function test_smart_window_default_screen() {
  const { screens } = AboutWelcomeDefaults.getDefaults();
  const screen = screens.find(s => s.id === "AW_SMART_WINDOW");
  Assert.ok(screen, "Found the Smart Window onboarding screen");
  Assert.deepEqual(
    await getShownSmartWindowScreens(screens),
    ["AW_SMART_WINDOW"],
    "The default screen is shown when the refresh pref is off"
  );

  const termsText = screen.content.below_button_content?.find(
    item => item.text?.string_id === "smartwindow-onboarding-terms"
  );
  Assert.deepEqual(
    termsText?.link_keys,
    ["terms_of_use", "privacy_notice"],
    "The Terms of Use and Privacy Notice are linked below the button"
  );
  Assert.equal(
    screen.content.primary_button.label.string_id,
    "smartwindow-onboarding-agree-button"
  );
  Assert.ok(
    screen.content.primary_button.action.data.actions.some(
      a => a.type === "FXA_AIWINDOW_SIGNIN_FLOW"
    ),
    "Agreeing opens Smart Window"
  );
  Assert.equal(
    screen.content.secondary_button.label.string_id,
    "smartwindow-onboarding-skip-to-classic-button"
  );
  Assert.ok(
    !JSON.stringify(screen.content.secondary_button.action).includes(
      "FXA_AIWINDOW_SIGNIN_FLOW"
    ),
    "Skipping stays in a Classic window"
  );
});

add_task(async function test_smart_window_refresh_screen() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.aboutwelcome.smartWindowRefresh.enabled", true]],
  });
  const { screens } = AboutWelcomeDefaults.getDefaults();
  Assert.deepEqual(
    await getShownSmartWindowScreens(screens),
    ["AW_SMART_WINDOW_REFRESH"],
    "Only the refreshed screen is shown when the refresh pref is on"
  );

  const ids = screens.map(s => s.id);
  Assert.greater(
    ids.indexOf("AW_SMART_WINDOW_REFRESH"),
    ids.indexOf("AW_IMPORT_SETTINGS_EMBEDDED"),
    "The refreshed screen comes after the Classic onboarding and import screens"
  );
  const { content } = screens.find(s => s.id === "AW_SMART_WINDOW_REFRESH");
  Assert.equal(
    content.title.string_id,
    "smartwindow-onboarding-ai-terms-title"
  );
  Assert.ok(!content.tiles, "The refreshed screen has no checkboxes");
  Assert.deepEqual(
    content.above_button_content[0].link_keys,
    ["terms_of_use", "privacy_notice"],
    "The Terms of Use and Privacy Notice are linked"
  );
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_smart_window_default_screen_terms_link() {
  const screen = AboutWelcomeDefaults.getDefaults().screens.find(
    s => s.id === "AW_SMART_WINDOW"
  );
  // Show the screen without the campaign attribution it targets.
  delete screen.targeting;
  const browser = await openAboutWelcome(JSON.stringify([screen]));
  const termsLinkSelector = ".legal-paragraph a[data-l10n-name='terms_of_use']";

  await SpecialPowers.spawn(browser, [termsLinkSelector], async selector => {
    const link = await ContentTaskUtils.waitForCondition(
      () => content.document.querySelector(selector)?.textContent,
      "The Terms of Use link is translated"
    ).then(() => content.document.querySelector(selector));
    const buttons = content.document.querySelector(".action-buttons");
    Assert.ok(
      buttons.compareDocumentPosition(link) &
        content.Node.DOCUMENT_POSITION_FOLLOWING,
      "The Terms of Use text is below the button"
    );
  });

  // Stubbed only once the screen has rendered, since rendering it needs the
  // actor's answers.
  const aboutWelcomeActor = await getAboutWelcomeParent(browser);
  const sandbox = sinon.createSandbox();
  sandbox.stub(aboutWelcomeActor, "onContentMessage");
  await SpecialPowers.spawn(browser, [termsLinkSelector], selector => {
    content.document.querySelector(selector).click();
  });

  await TestUtils.waitForCondition(
    () =>
      aboutWelcomeActor.onContentMessage.calledWithMatch(
        "AWPage:SPECIAL_ACTION",
        sinon.match({
          type: "OPEN_URL",
          data: sinon.match({
            args: sinon.match(
              /^https:\/\/www\.mozilla\.org\/about\/legal\/terms\/smart-window\//
            ),
          }),
        })
      ),
    "The Terms of Use link opens the Smart Window terms"
  );
  sandbox.restore();
  await popPrefs();
  await popPrefs();
});
