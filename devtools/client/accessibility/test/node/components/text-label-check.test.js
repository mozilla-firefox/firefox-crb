/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { mount } = require("enzyme");
const {
  createFactory,
} = require("resource://devtools/client/shared/vendor/react.mjs");
const TextLabelCheckClass = require("resource://devtools/client/accessibility/components/TextLabelCheck.js");
const TextLabelCheck = createFactory(TextLabelCheckClass);

const FluentReact = require("resource://devtools/client/shared/vendor/fluent-react.js");
const LocalizationProvider = createFactory(FluentReact.LocalizationProvider);
const {
  createReactLocalization,
} = require("resource://devtools/client/shared/fluent-l10n/fluent-l10n.js");
const {
  createSourceReactLocalization,
} = require("resource://devtools/client/shared/test-helpers/jest-fixtures/Localization.js");

const {
  testCustomCheck,
} = require("resource://devtools/client/accessibility/test/node/helpers.js");
const {
  A11Y_TEXT_LABEL_LINKS,
} = require("resource://devtools/client/accessibility/constants.js");

const {
  accessibility: {
    AUDIT_TYPE: { TEXT_LABEL },
    ISSUE_TYPE: {
      [TEXT_LABEL]: {
        AREA_NO_NAME_FROM_ALT,
        DIALOG_NO_NAME,
        FORM_NO_VISIBLE_NAME,
      },
    },
    SCORES: { BEST_PRACTICES, FAIL, WARNING },
  },
} = require("resource://devtools/shared/constants.js");

describe("TextLabelCheck component:", () => {
  const testProps = [
    { issue: AREA_NO_NAME_FROM_ALT, score: FAIL },
    { issue: FORM_NO_VISIBLE_NAME, score: WARNING },
    { issue: DIALOG_NO_NAME, score: BEST_PRACTICES },
  ];

  for (const props of testProps) {
    it(`${props.score} render`, () => {
      const wrapper = mount(
        LocalizationProvider(
          { l10n: createReactLocalization([]) },
          TextLabelCheck(props)
        )
      );

      const textLabelCheck = wrapper.find(TextLabelCheckClass);
      testCustomCheck(textLabelCheck, props);
    });
  }

  it("renders the localized annotation with its elements", () => {
    const l10n = createSourceReactLocalization(require("@fluent/bundle"), [
      "devtools/client/accessibility.ftl",
    ]);
    const wrapper = mount(
      LocalizationProvider(
        { l10n },
        TextLabelCheck({ issue: AREA_NO_NAME_FROM_ALT, score: FAIL })
      )
    );

    const annotation = wrapper.find(".accessibility-check-annotation");
    expect(annotation.text()).toBe(
      "Use alt attribute to label area elements that have the href attribute. Learn more"
    );
    expect(annotation.find("code").map(node => node.text())).toEqual([
      "alt",
      "area",
      "href",
    ]);
    const link = annotation.find("a");
    expect(link.text()).toBe("Learn more");
    expect(link.prop("href")).toBe(A11Y_TEXT_LABEL_LINKS.AREA_NO_NAME_FROM_ALT);
  });
});
