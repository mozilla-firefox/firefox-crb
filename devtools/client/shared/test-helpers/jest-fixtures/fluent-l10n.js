/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const FluentReact = require("resource://devtools/client/shared/vendor/fluent-react.js");

/**
 * ReactLocalization that doesn't report errors, as the bundles are empty and
 * every lookup is missing.
 */
class ReactLocalization extends FluentReact.ReactLocalization {
  constructor(bundles, parseMarkup, reportError = () => {}) {
    super(bundles, parseMarkup, reportError);
  }
}

/**
 * Mock for devtools/client/shared/fluent-l10n/fluent-l10n
 */
class FluentL10n {
  async init() {
    this.reactLocalization = new ReactLocalization([]);
  }

  getString(id, args) {
    return args ? `${id}__${JSON.stringify(args)}` : id;
  }
}

exports.FluentL10n = FluentL10n;
exports.getFluentBundles = async () => [];
exports.ReactLocalization = ReactLocalization;
