/**
 * @file Reject use of non-zero values in setTimeout
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

import helpers from "../helpers.mjs";

var testTypes = new Set(["browser", "xpcshell"]);

function isTimer({ callee, arguments: [firstArg] }) {
  // nsISocketTransport.setTimeout(type, value) sets a limit on the socket.
  return (
    helpers.maybeGetMemberPropertyName(callee) === "setTimeout" &&
    firstArg?.object?.property?.name !== "nsISocketTransport"
  );
}

export default {
  meta: {
    docs: {
      url: "https://source.firefox.dev/docs/code-quality/lint/linters/eslint-plugin-mozilla/rules/no-arbitrary-setTimeout.html",
    },
    messages: {
      listenForEvents:
        "listen for events instead of setTimeout() with arbitrary delay",
    },
    schema: [],
    type: "problem",
  },

  create(context) {
    // We don't want to run this on mochitest plain as it already
    // prevents flaky setTimeout at runtime. This check is built-in
    // to the rule itself as sometimes other tests can live alongside
    // plain mochitests and so it can't be configured via eslintrc.
    if (!testTypes.has(helpers.getTestType(context))) {
      return {};
    }

    return {
      CallExpression(node) {
        if (!isTimer(node) || node.arguments.length < 2) {
          return;
        }

        let timeout = node.arguments[1];
        if (timeout.type !== "Literal" || timeout.value > 0) {
          context.report({
            node,
            messageId: "listenForEvents",
          });
        }
      },
    };
  },
};
