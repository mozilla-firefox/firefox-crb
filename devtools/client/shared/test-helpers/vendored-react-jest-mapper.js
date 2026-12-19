/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/* global __dirname */

const fixturesDir = `${__dirname}/jest-fixtures`;

/**
 * Jest moduleNameMapper rules making the node modules (e.g. enzyme) use the
 * vendored React, so that they share the same React instance as the
 * components. This is required to render components using hooks, such as
 * fluent-react's Localized.
 *
 * The vendored libraries (e.g. fluent-react) require react.mjs directly, and
 * get the React object as they do with the DevTools loaders, rather than the
 * module namespace.
 *
 * react-dom/server and react-test-renderer/shallow aren't vendored, so enzyme's
 * `render` and `shallow` can't be used with components using hooks.
 */
module.exports = {
  "^react$": `${fixturesDir}/react`,
  "^resource://devtools/client/shared/vendor/react\\.mjs$": `${fixturesDir}/react`,
  "^react-dom$": `${fixturesDir}/react-dom`,
  "^react-dom/test-utils$": `${fixturesDir}/react-dom-test-utils`,
  "^react-test-renderer$": `${fixturesDir}/react-test-renderer`,
};
