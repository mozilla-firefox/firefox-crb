/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The kinds of page the smart actions toolbar offers Smart Window features
 * for, and the facts each reads from what the page declares.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

/**
 * @import { PageInfo } from "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs"
 * @import { StructuredMetadataReader } from "moz-src:///toolkit/components/pageextractor/StructuredMetadataReader.sys.mjs"
 */

// Lazy, since the page info reads the kinds.
const lazy = XPCOMUtils.declareLazy({
  stepsAnchor:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs",
});

/**
 * @typedef {object} Kind
 * @property {string[]} types - Types of the one item a page of the kind is
 *   about.
 * @property {(
 *   reader: StructuredMetadataReader,
 *   item: object,
 *   page: string
 * ) => object} [facts] - What the page declares about that item, checked
 *   and parsed.
 * @property {string} [jump] - Fluent id of jumping to its steps.
 * @property {(info: PageInfo) => ?Array<string | object>} [smartPage] - Fluent
 *   id and arguments of the Smart Page the facts make most useful. Its
 *   "-focus" message tells the Smart Page what to make.
 * @property {(info: PageInfo) => ?Array<string | object>} [watch] - Fluent ids
 *   of the watch label and of the condition the create form suggests, and
 *   their arguments, or nothing when there's nothing worth watching.
 */

/**
 * The kinds of page, most specific first, since a page is the first kind it
 * declares exactly one item of.
 *
 * A kind's actions replace the model's of the same type, so each needs a fact
 * the page declares and has to do what a chat can't. Check five or more real
 * pages before adding a kind, and leave out what the model suggests anyway.
 *
 * @type {Record<string, Kind>}
 */
export const KINDS = {
  recipe: {
    types: ["Recipe"],
    facts: (reader, recipe, page) => ({
      // Jumping to the first ingredient finds the recipe when its steps have
      // no anchor, and does nothing when the page doesn't show the text.
      steps:
        lazy.stepsAnchor(reader, recipe.recipeInstructions, page) ??
        reader.text(recipe.recipeIngredient),
    }),
    jump: "suggestions-bar-jump-recipe",
    smartPage: () => ["suggestions-bar-smart-page-recipe"],
  },
  live: {
    types: ["LiveBlogPosting"],
    watch: () => [
      "suggestions-bar-watch-live",
      "suggestions-bar-watch-live-condition",
    ],
  },
};
