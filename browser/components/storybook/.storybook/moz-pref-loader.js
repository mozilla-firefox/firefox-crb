/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * This file contains a PostCSS plugin which replaces `-moz-pref("name")` media
 * query conditions in a stylesheet with conditions that always or never match,
 * according to the `prefs` option. `-moz-pref()` is only parsed in chrome
 * stylesheets, so without this the rules it guards never apply in Storybook.
 * Prefs missing from `prefs` are left alone.
 *
 * For example, with `prefs: { "browser.nova.enabled": true }`, the condition
 * `-moz-pref("browser.nova.enabled")` gets rewritten to `(width >= 0)`.
 *
 * Only at-rules from files whose path matches `filePattern` are rewritten.
 */

const MOZ_PREF_REGEX = /-moz-pref\(\s*["']([^"']+)["']\s*\)/g;

module.exports = function mozPrefPlugin({ prefs = {}, filePattern }) {
  return {
    postcssPlugin: "firefox-storybook-moz-pref",
    AtRule: {
      media(atRule) {
        const file = atRule.source?.input.file ?? "";
        if (filePattern && !filePattern.test(file.replaceAll("\\", "/"))) {
          return;
        }
        atRule.params = atRule.params.replace(MOZ_PREF_REGEX, (match, name) => {
          if (!(name in prefs)) {
            return match;
          }
          return prefs[name] ? "(width >= 0)" : "(width < 0)";
        });
      },
    },
  };
};

module.exports.postcss = true;
