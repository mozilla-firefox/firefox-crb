/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { readFileSync } = require("fs");

/**
 * Creates a FluentBundle with the en-US FTL files from the source tree.
 *
 * @param {object} fluentBundle
 *        The @fluent/bundle module, which must be required from the test suite
 *        folder, as this file doesn't have access to its node_modules.
 * @param {string[]} resourceIds
 *        e.g. "devtools/shared/foo.ftl" for
 *        "devtools/shared/locales/en-US/foo.ftl".
 * @return {FluentBundle}
 */
function createSourceBundle({ FluentBundle, FluentResource }, resourceIds) {
  // Gecko doesn't insert bidi isolation marks around placeables.
  const bundle = new FluentBundle("en-US", { useIsolating: false });
  for (const resourceId of resourceIds) {
    const index = resourceId.lastIndexOf("/");
    const sourcePath = `${resourceId.substring(0, index)}/locales/en-US${resourceId.substring(index)}`;
    let filePath;
    try {
      // devtools/ paths are mapped to the source tree by the Jest config.
      filePath = require.resolve(sourcePath);
    } catch (e) {
      continue;
    }
    bundle.addResource(
      new FluentResource(readFileSync(filePath, { encoding: "utf8" }))
    );
  }
  return bundle;
}

/**
 * Creates a ReactLocalization with the en-US FTL files from the source tree,
 * to test that components render the actual translations.
 *
 * @param {object} fluentBundle
 *        See createSourceBundle.
 * @param {string[]} resourceIds
 * @return {ReactLocalization}
 */
function createSourceReactLocalization(fluentBundle, resourceIds) {
  const FluentReact = require("resource://devtools/client/shared/vendor/fluent-react.js");
  return new FluentReact.ReactLocalization([
    createSourceBundle(fluentBundle, resourceIds),
  ]);
}

/**
 * Creates a mock of the platform Localization class, reading en-US FTL files
 * from the source tree.
 *
 * @param {object} fluentBundle
 *        See createSourceBundle.
 * @return {Function}
 *         The Localization class.
 */
function createLocalizationMock(fluentBundle) {
  return class Localization {
    constructor(resourceIds) {
      this.bundle = createSourceBundle(fluentBundle, resourceIds);
    }

    formatValueSync(id, args) {
      const message = this.bundle.getMessage(id);
      if (!message?.value) {
        return null;
      }
      return this.bundle.formatPattern(message.value, args);
    }

    formatMessagesSync(keys) {
      return keys.map(({ id, args }) => {
        const message = this.bundle.getMessage(id);
        if (!message) {
          return null;
        }
        return {
          value: message.value
            ? this.bundle.formatPattern(message.value, args)
            : null,
          attributes: Object.entries(message.attributes).map(
            ([name, value]) => ({
              name,
              value: this.bundle.formatPattern(value, args),
            })
          ),
        };
      });
    }
  };
}

module.exports = { createLocalizationMock, createSourceReactLocalization };
