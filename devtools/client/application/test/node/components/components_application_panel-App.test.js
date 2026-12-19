/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Import libs
const { shallow } = require("enzyme");
const { createFactory } = require("react");

const {
  createReactLocalization,
} = require("resource://devtools/client/shared/fluent-l10n/fluent-l10n.js");

// Import component
const App = createFactory(
  require("resource://devtools/client/application/src/components/App.js")
);

describe("App", () => {
  it("renders the expected snapshot", () => {
    const wrapper = shallow(
      App({ reactLocalization: createReactLocalization([]) })
    );
    expect(wrapper).toMatchSnapshot();
  });
});
