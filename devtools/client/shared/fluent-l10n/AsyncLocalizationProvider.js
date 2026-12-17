/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const {
  Component,
  createElement,
} = require("resource://devtools/client/shared/vendor/react.mjs");
const PropTypes = require("resource://devtools/client/shared/vendor/react-prop-types.mjs");
const {
  LocalizationProvider,
} = require("resource://devtools/client/shared/vendor/fluent-react.js");

/**
 * LocalizationProvider for a ReactLocalization that is still loading. Its
 * children are only rendered once the localization is available.
 */
class AsyncLocalizationProvider extends Component {
  static get propTypes() {
    return {
      children: PropTypes.node,
      // Promise resolving to the ReactLocalization.
      l10nPromise: PropTypes.object.isRequired,
    };
  }

  #unmounted = false;

  constructor(props) {
    super(props);
    this.state = { l10n: null };
  }

  componentDidMount() {
    this.props.l10nPromise.then(
      l10n => {
        if (!this.#unmounted) {
          this.setState({ l10n });
        }
      },
      e => console.error("Failed to load the Fluent localization", e)
    );
  }

  componentWillUnmount() {
    this.#unmounted = true;
  }

  render() {
    const { l10n } = this.state;
    return l10n
      ? createElement(LocalizationProvider, { l10n }, this.props.children)
      : null;
  }
}

module.exports = AsyncLocalizationProvider;
