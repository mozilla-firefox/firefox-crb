/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { AddonTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/AddonTestUtils.sys.mjs"
);
AddonTestUtils.initMochitest(this);

const PDF_URL =
  getRootDirectory(gTestPath).replace(
    "chrome://mochitests/content",
    "https://example.org"
  ) + "file_pdfjs_form.pdf";
const PDF_FIELD =
  ".annotationLayer .textWidgetAnnotation :is(input, textarea):not([readonly], [disabled])";
const ROMANIAN_LOCALE = "ro-RO";
const WRONG_WORD = "frumoas";
const CORRECT_WORD = "frumoasă";
const DICTIONARIES = [
  {
    locale: ROMANIAN_LOCALE,
    word: CORRECT_WORD,
    id: "romanian@pdf-spellcheck.test",
  },
  { locale: "it-IT", word: "farfalla", id: "italian@pdf-spellcheck.test" },
];

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.settings-redesign.enabled", true],
      ["dom.disable_beforeunload", true],
      // About Add-ons should display the installed dictionaries without
      // requesting recommendations, metadata, or updates.
      ["extensions.htmlaboutaddons.discover.enabled", false],
      ["extensions.htmlaboutaddons.recommendations.enabled", false],
      ["extensions.getAddons.cache.enabled", false],
      ["extensions.update.enabled", false],
      // Prevent speculative connections before the catalog click is intercepted.
      ["network.dns.disablePrefetch", true],
      ["network.http.speculative-parallel-limit", 0],
      ["network.predictor.enabled", false],
      ["network.prefetch-next", false],
    ],
  });
});

add_task(async function test_settings_dictionary_download_link() {
  const settingsURL = "about:preferences#languages";
  await BrowserTestUtils.withNewTab(settingsURL, async browser => {
    const selector = "#downloadDictionaries";
    await SpecialPowers.spawn(browser, [selector], async linkSelector => {
      await ContentTaskUtils.waitForCondition(
        () => content.document.querySelector(linkSelector),
        "The Languages pane shows the dictionary download link"
      );
    });
    await BrowserTestUtils.waitForPaintingUnsuppressed(browser.browsingContext);

    const existingTabs = new Set(gBrowser.tabs);
    const findCatalogTab = () =>
      Array.from(gBrowser.tabs).find(tab => !existingTabs.has(tab));
    let requestedURL;

    function stopDocumentLoad(subject) {
      const channel = subject.QueryInterface(Ci.nsIHttpChannel);
      if (
        channel.loadInfo.externalContentPolicyType !==
        Ci.nsIContentPolicy.TYPE_DOCUMENT
      ) {
        return;
      }

      // Cancel before the channel connects, even if a regression has changed
      // the link destination. Check the requested URL after cancelling.
      channel.cancel(Cr.NS_BINDING_ABORTED);
      requestedURL ??= channel.URI.spec;
    }

    Services.obs.addObserver(stopDocumentLoad, "http-on-opening-request");
    try {
      await BrowserTestUtils.synthesizeMouseAtCenter(selector, {}, browser);
      await TestUtils.waitForCondition(
        () => requestedURL && findCatalogTab(),
        "The dictionary link opened a new tab and attempted a page load"
      );

      const catalog = new URL(requestedURL);
      Assert.equal(catalog.origin, "https://addons.mozilla.org");
      Assert.ok(
        /\/firefox\/(?:dictionaries|language-tools)\/?$/.test(catalog.pathname),
        "The link targets the Firefox dictionary catalog"
      );
    } finally {
      Services.obs.removeObserver(stopDocumentLoad, "http-on-opening-request");
      const catalogTab = findCatalogTab();
      if (catalogTab) {
        BrowserTestUtils.removeTab(catalogTab);
      }
    }
  });
});

async function installTestDictionaries() {
  for (const { id, locale, word } of DICTIONARIES) {
    const dictionary = `dictionaries/${locale}`;
    // Hunspell needs an affix file even for a dictionary with just one word.
    const xpi = AddonTestUtils.createTempWebExtensionFile({
      manifest: {
        manifest_version: 2,
        name: `PDF spellcheck fixture (${locale})`,
        version: "1.0",
        browser_specific_settings: { gecko: { id } },
        dictionaries: { [locale]: `${dictionary}.dic` },
      },
      files: {
        [`${dictionary}.dic`]: `1\n${word}\n`,
        [`${dictionary}.aff`]: "SET UTF-8\nTRY aăorsmuf\n",
      },
    });
    const addon = await AddonManager.installTemporaryAddon(xpi);
    registerCleanupFunction(() => addon.uninstall());
    Assert.equal(addon.type, "dictionary", `Installed ${locale} dictionary`);
  }
}

async function checkDictionariesInAddonsManager() {
  const ids = DICTIONARIES.map(dictionary => dictionary.id);
  await BrowserTestUtils.withNewTab("about:addons", async browser => {
    const categorySelector = 'moz-page-nav-button[view="dictionary"]';
    await SpecialPowers.spawn(browser, [categorySelector], async selector => {
      await ContentTaskUtils.waitForCondition(
        () =>
          content.document.querySelector(selector)?.getBoundingClientRect()
            .height,
        "About Add-ons shows the dictionary category"
      );
    });
    await BrowserTestUtils.waitForPaintingUnsuppressed(browser.browsingContext);
    // A mouse event reaches the button inside the category's shadow DOM.
    await BrowserTestUtils.synthesizeMouseAtCenter(
      categorySelector,
      {},
      browser
    );

    await SpecialPowers.spawn(browser, [ids], async addonIds => {
      const doc = content.document;
      for (const id of addonIds) {
        const selector = `addon-card[addon-id="${id}"]`;
        await ContentTaskUtils.waitForCondition(
          () => doc.querySelector(selector)?.getBoundingClientRect().height,
          `About Add-ons shows the dictionary card for ${id}`
        );
      }
    });
  });
}

function waitForFieldSpellcheck(browser) {
  return SpecialPowers.spawn(browser, [PDF_FIELD], selector => {
    const { maybeOnSpellCheck } = ChromeUtils.importESModule(
      "resource://testing-common/AsyncSpellCheckTestHelper.sys.mjs"
    );
    return new Promise(resolve =>
      maybeOnSpellCheck(content.document.querySelector(selector), resolve)
    );
  });
}

add_task(async function test_installed_dictionaries_in_pdf_form() {
  await installTestDictionaries();
  await checkDictionariesInAddonsManager();

  await BrowserTestUtils.withNewTab("about:blank", async browser => {
    await waitForPdfJSAnnotationLayer(browser, PDF_URL);
    await BrowserTestUtils.waitForPaintingUnsuppressed(browser.browsingContext);
    await SpecialPowers.spawn(browser, [PDF_FIELD], async selector => {
      // The annotation layer may be available before PDF.js inserts the widget.
      const field = await ContentTaskUtils.waitForCondition(
        () => content.document.querySelector(selector),
        "The PDF form renders an editable text widget"
      );
      field.scrollIntoView({ block: "center" });
      field.focus();
    });

    const menu = document.getElementById("contentAreaContextMenu");
    const spellcheck = document.getElementById("spell-check-enabled");
    const languages = document.getElementById("spell-dictionaries");
    const languageMenu = document.getElementById("spell-dictionaries-menu");

    async function openFieldMenu() {
      const shown = BrowserTestUtils.waitForPopupEvent(menu, "shown");
      // Right-click near the left edge so the pointer lands on the typed word.
      // Padding values hardcoded, watch if layout changes significantly.
      await BrowserTestUtils.synthesizeMouse(
        PDF_FIELD,
        10,
        8,
        { type: "contextmenu", button: 2 },
        browser
      );
      await shown;
    }

    async function closeFieldMenu() {
      if (menu.state !== "closed") {
        const hidden = BrowserTestUtils.waitForPopupEvent(menu, "hidden");
        menu.hidePopup();
        await hidden;
      }
    }

    async function openLanguagesMenu() {
      if (languages.hidden || languages.disabled) {
        throw new Error("Languages is unavailable in the PDF field");
      }
      const shown = BrowserTestUtils.waitForPopupEvent(languageMenu, "shown");
      languages.openMenu(true);
      await shown;
    }

    function dictionaryItem(locale) {
      return document.getElementById(`spell-check-dictionary-${locale}`);
    }

    let dictionaryChanged = false;
    try {
      await openFieldMenu();
      Assert.ok(
        !spellcheck.hidden,
        "Check Spelling is available in the PDF field"
      );
      if (!spellcheck.hasAttribute("checked")) {
        // Dispatch the command without dismissing the popup and tearing down
        // its spellchecker. Wait for the content editor to apply the change.
        spellcheck.doCommand();
        await SpecialPowers.spawn(browser, [PDF_FIELD], async selector => {
          const field = SpecialPowers.wrap(
            content.document.querySelector(selector)
          );
          await ContentTaskUtils.waitForCondition(
            () => field.editor.getInlineSpellChecker(false)?.enableRealTimeSpell,
            "Check Spelling is enabled in the PDF field"
          );
        });
        await closeFieldMenu();
        await waitForFieldSpellcheck(browser);
        await openFieldMenu();
      }

      await openLanguagesMenu();
      for (const { locale } of DICTIONARIES) {
        const item = dictionaryItem(locale);
        Assert.ok(item && !item.hidden, `${locale} appears in Languages`);
      }

      const romanian = dictionaryItem(ROMANIAN_LOCALE);
      if (romanian.getAttribute("checked") !== "true") {
        // Keep the submenu open until the asynchronous dictionary change
        // finishes. Hiding it clears the spellchecker's menu reference.
        dictionaryChanged = BrowserTestUtils.waitForEvent(
          document,
          "spellcheck-changed",
          false,
          event => event.detail.dictionaries.includes(ROMANIAN_LOCALE)
        );
        languageMenu.activateItem(romanian);
        await dictionaryChanged;
      }
      await closeFieldMenu();

      await waitForFieldSpellcheck(browser);
      await openFieldMenu();
      await openLanguagesMenu();
      Assert.equal(
        dictionaryItem(ROMANIAN_LOCALE).getAttribute("checked"),
        "true",
        "Romanian stays selected when the menu reopens"
      );
      await closeFieldMenu();

      await SpecialPowers.spawn(
        browser,
        [PDF_FIELD, WRONG_WORD],
        (selector, word) => {
          content.document.querySelector(selector).select();
          // Use the editor so it schedules a spellcheck after the text changes.
          content.document.execCommand("insertText", false, word + " ");
        }
      );
      await waitForFieldSpellcheck(browser);
      await openFieldMenu();

      const suggestion = [...menu.querySelectorAll(".spell-suggestion")].find(
        item => item.label === CORRECT_WORD
      );
      Assert.ok(suggestion, "The Romanian dictionary suggests the correction");
      menu.activateItem(suggestion);
      await closeFieldMenu();

      await SpecialPowers.spawn(
        browser,
        [PDF_FIELD, CORRECT_WORD],
        async (selector, word) => {
          await ContentTaskUtils.waitForCondition(
            () => content.document.querySelector(selector).value === word + " ",
            "The selected correction replaces the misspelled word"
          );
        }
      );
      await waitForFieldSpellcheck(browser);
      await openFieldMenu();
      Assert.ok(
        spellcheck.hasAttribute("checked"),
        "Check Spelling remains enabled after the correction"
      );
      Assert.ok(
        !menu.querySelector(".spell-suggestion"),
        "The corrected word has no spelling suggestions"
      );
    } finally {
      await closeFieldMenu();
      if (dictionaryChanged) {
        await SpecialPowers.spawn(browser, [PDF_FIELD], async selector => {
          const field = SpecialPowers.wrap(
            content.document.querySelector(selector)
          );
          const { spellChecker } = field.editor.getInlineSpellChecker(false);
          // Clear the site-specific dictionary preference before the tab closes.
          await spellChecker.setCurrentDictionaries([]);
        });
      }
    }
  });
});
