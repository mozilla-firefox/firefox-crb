/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const FluentReact = require("resource://devtools/client/shared/vendor/fluent-react.js");

/**
 * Mock for devtools/client/shared/fluent-l10n/fluent-l10n
 */
function getReactLocalization() {
  return new FluentReact.ReactLocalization([], undefined, () => {});
}

class FluentL10n {
  async init() {
    this.reactLocalization = getReactLocalization();
  }

  getString(id, args) {
    return args ? `${id}__${JSON.stringify(args)}` : id;
  }
}

exports.createReactLocalization = getReactLocalization;
exports.FluentL10n = FluentL10n;
exports.getFluentBundles = async () => [];
exports.getReactLocalization = async () => getReactLocalization();
