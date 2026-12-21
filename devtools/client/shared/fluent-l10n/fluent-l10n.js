/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const FluentReact = require("resource://devtools/client/shared/vendor/fluent-react.js");

/**
 * Generates the Fluent bundles for the given resource ids, in the app locales.
 *
 * @param {string[]} resourceIds
 * @returns {Promise<FluentBundle[]>}
 */
function getFluentBundles(resourceIds) {
  return Array.fromAsync(
    L10nRegistry.getInstance().generateBundles(
      Services.locale.appLocales,
      resourceIds
    )
  );
}

/**
 * Creates a ReactLocalization from already generated bundles. Pass it as the
 * `l10n` prop of a LocalizationProvider, or use its `getString` method.
 *
 * The default markup parser needs a `document` global: load this module with
 * the BrowserLoader of the document rendering the components, not with the
 * main DevTools loader.
 *
 * @param {Iterable<FluentBundle>} bundles
 * @returns {ReactLocalization}
 */
function createReactLocalization(bundles) {
  return new FluentReact.ReactLocalization(bundles);
}

/**
 * Generates the bundles for the given resource ids, and creates a
 * ReactLocalization from them.
 *
 * @param {string[]} resourceIds
 * @returns {Promise<ReactLocalization>}
 */
async function getReactLocalization(resourceIds) {
  const bundles = await getFluentBundles(resourceIds);
  return createReactLocalization(bundles);
}

/**
 * Holder for a ReactLocalization, for modules that need to export a
 * localization singleton before the bundles are generated.
 */
class FluentL10n {
  /**
   * Generates the bundles for the given resource ids. It can optionally add the
   * right attributes to the document element.
   *
   * @param {string[]} resourceIds
   * @param {object} [options]
   * @param {boolean} [options.setAttributesOnDocument]
   */
  async init(resourceIds, { setAttributesOnDocument } = {}) {
    if (setAttributesOnDocument) {
      document.documentElement.setAttribute("lang", Services.locale.appLocale);
      const direction = Services.locale.isAppLocaleRTL ? "rtl" : "ltr";
      document.documentElement.setAttribute("dir", direction);
    }

    this.reactLocalization = await getReactLocalization(resourceIds);
  }

  /**
   * Returns the localized string for the provided id, formatted using args.
   *
   * @param {string} id
   * @param {object} [args]
   * @param {string} [fallback]
   * @returns {string}
   */
  getString(id, args, fallback) {
    return this.reactLocalization.getString(id, args, fallback);
  }
}

exports.createReactLocalization = createReactLocalization;
exports.FluentL10n = FluentL10n;
exports.getFluentBundles = getFluentBundles;
exports.getReactLocalization = getReactLocalization;
