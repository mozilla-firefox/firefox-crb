/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * @typedef {typeof import("./actors/TranslationsParent.sys.mjs").TranslationsParent} TranslationsParent
 * @typedef {typeof import("./TranslationsUtils.mjs").TranslationsUtils} TranslationsUtils
 */

/** @type {{ TranslationsParent: TranslationsParent, TranslationsUtils: TranslationsUtils }} */
const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  TranslationsParent: "resource://gre/actors/TranslationsParent.sys.mjs",
  TranslationsUtils:
    "chrome://global/content/translations/TranslationsUtils.mjs",
});

/**
 * Static functionality for context menu items that open the
 * SelectTranslationsPanel, shared by the applications that use the panel.
 */
export class SelectTranslationsContextMenu {
  /**
   * Gets the text that a context menu offers to translate, prioritizing selected
   * text over link text.
   *
   * @param {object} options
   * @param {boolean} options.isTextSelected - Whether there is a text selection.
   * @param {string} [options.selectedText] - The full selected text.
   * @param {string} [options.linkText] - The text of the link the menu is for.
   * @returns {string} The text to translate, or an empty string if there is none.
   */
  static getTextToTranslate({ isTextSelected, selectedText, linkText }) {
    if (isTextSelected) {
      // If there is an active selection, we will always offer to translate.
      return selectedText.trim();
    }

    linkText = linkText?.trim();
    if (!linkText) {
      // There was no underlying link text, so do not offer to translate.
      return "";
    }

    if (URL.canParse(linkText)) {
      // The underlying link text is a URL, we should not offer to translate.
      return "";
    }

    // Since the underlying link text is not a URL, we should offer to translate it.
    return linkText;
  }

  /**
   * Displays or hides a context menu item that opens the SelectTranslationsPanel,
   * and localizes it.
   *
   * @param {XULElement} menuItem - The menu item.
   * @param {object} options
   * @param {Window} options.panelWindow - The window of the SelectTranslationsPanel.
   * @param {MozBrowser} options.browser - The browser whose content the text is from.
   * @param {string} options.textToTranslate - See getTextToTranslate().
   * @param {boolean} options.isTextSelected - Whether the text is from a selection
   *   rather than from a link.
   * @returns {Promise<{sourceLanguage?: string, targetLanguage?: string}> | null}
   *   The language pair to pass to SelectTranslationsPanel.open(), or null if the
   *   item is hidden.
   */
  static updateMenuItem(
    menuItem,
    { panelWindow, browser, textToTranslate, isTextSelected }
  ) {
    menuItem.hidden =
      // Only show the item if the feature is enabled.
      !lazy.TranslationsParent.AIFeature.isEnabled ||
      !Services.prefs.getBoolPref("browser.translations.select.enable") ||
      // Only show the item if Translations is supported on this hardware.
      !lazy.TranslationsParent.getIsTranslationsEngineSupported() ||
      // Only show the item if the window has a panel to open.
      !("SelectTranslationsPanel" in panelWindow) ||
      // If there is no text to translate, we have nothing to do.
      !textToTranslate;

    if (menuItem.hidden) {
      menuItem.removeAttribute("target-language");
      return null;
    }

    const langPairPromise =
      panelWindow.SelectTranslationsPanel.getLangPairPromise(
        browser,
        textToTranslate
      );
    SelectTranslationsContextMenu.#localizeMenuItem(
      menuItem,
      isTextSelected,
      langPairPromise
    );
    return langPairPromise;
  }

  /**
   * Localizes a translate-selection menu item, either with the display name of
   * the target language, or in a generic way without a target language.
   *
   * @param {XULElement} menuItem
   * @param {boolean} isTextSelected
   * @param {Promise<{sourceLanguage?: string, targetLanguage?: string}>} langPairPromise
   */
  static async #localizeMenuItem(menuItem, isTextSelected, langPairPromise) {
    const { l10n } = menuItem.ownerDocument;
    const { sourceLanguage, targetLanguage } = await langPairPromise;

    if (
      targetLanguage &&
      !lazy.TranslationsUtils.langTagsMatch(sourceLanguage, targetLanguage)
    ) {
      let displayName;
      try {
        displayName =
          lazy.TranslationsParent.createLanguageDisplayNames().of(
            targetLanguage
          );
      } catch {
        // languageDisplayNames.of threw, do nothing.
      }

      if (displayName) {
        menuItem.setAttribute("target-language", targetLanguage);
        l10n.setAttributes(
          menuItem,
          isTextSelected
            ? "main-context-menu-translate-selection-to-language"
            : "main-context-menu-translate-link-text-to-language",
          { language: displayName }
        );
        return;
      }
    }

    // Either no to-language exists, it is the same as the from-language, or an
    // error occurred, so localize the menuitem without a target language.
    menuItem.removeAttribute("target-language");
    l10n.setAttributes(
      menuItem,
      isTextSelected
        ? "main-context-menu-translate-selection"
        : "main-context-menu-translate-link-text"
    );
  }
}
