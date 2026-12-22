/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Replacements for eslint-plugin-react rules that @eslint-react does not
 * provide, adapted from the @eslint-react migration guide. Each function is
 * registered with @eslint-react/kit, which names the rule after the function
 * in kebab-case.
 */

import eslintReactKit from "@eslint-react/kit";

/**
 * Requires an explicit value for boolean JSX attributes, e.g.
 * `<C disabled={true} />` rather than `<C disabled />`.
 *
 * @returns {import("@eslint-react/kit").RuleFunction}
 */
function jsxBooleanValue() {
  return context => ({
    JSXAttribute(node) {
      if (node.value !== null) {
        return;
      }
      context.report({
        fix: fixer => fixer.insertTextAfter(node.name, "={true}"),
        message: "Value must be set for boolean attributes.",
        node,
      });
    },
  });
}

/**
 * Disallows `.bind()` in JSX props. Inline arrow functions and function
 * expressions are allowed.
 *
 * @returns {import("@eslint-react/kit").RuleFunction}
 */
function jsxNoBind() {
  return context => ({
    JSXAttribute(node) {
      const expr =
        node.value?.type === "JSXExpressionContainer" && node.value.expression;
      if (
        expr?.type === "CallExpression" &&
        expr.callee.type === "MemberExpression" &&
        !expr.callee.computed &&
        expr.callee.property.name === "bind"
      ) {
        context.report({ message: "JSX props should not use .bind().", node });
      }
    },
  });
}

/**
 * Disallows duplicate props on a JSX element.
 *
 * @returns {import("@eslint-react/kit").RuleFunction}
 */
function jsxNoDuplicateProps() {
  return context => ({
    JSXOpeningElement(node) {
      const seen = new Set();
      for (const attr of node.attributes) {
        if (
          attr.type !== "JSXAttribute" ||
          attr.name.type !== "JSXIdentifier"
        ) {
          continue;
        }
        const { name } = attr.name;
        if (seen.has(name)) {
          context.report({
            message: `No duplicate props allowed: "${name}".`,
            node: attr,
          });
          continue;
        }
        seen.add(name);
      }
    },
  });
}

const PASCAL_CASE_PATTERN = /^[A-Z][a-zA-Z0-9]*$/;

/**
 * Enforces PascalCase for user-defined JSX components.
 *
 * @returns {import("@eslint-react/kit").RuleFunction}
 */
function jsxPascalCase() {
  return context => ({
    JSXOpeningElement(node) {
      const { name } = node;
      if (name.type !== "JSXIdentifier") {
        return;
      }
      const componentName = name.name;
      const firstChar = componentName[0];
      if (firstChar !== "_" && firstChar === firstChar.toLowerCase()) {
        return;
      }
      const isAllCaps =
        componentName.length > 1 &&
        componentName === componentName.toUpperCase();
      if (isAllCaps || !PASCAL_CASE_PATTERN.test(componentName)) {
        context.report({
          message: `Imported JSX component ${componentName} must be in PascalCase.`,
          node: name,
        });
      }
    },
  });
}

export default eslintReactKit()
  .use(jsxBooleanValue)
  .use(jsxNoBind)
  .use(jsxNoDuplicateProps)
  .use(jsxPascalCase)
  .getPlugin();
