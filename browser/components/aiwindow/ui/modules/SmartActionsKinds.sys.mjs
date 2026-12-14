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
  minutes:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs",
  offerFacts:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs",
  productNames:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs",
  shortName:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs",
  stepCount:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs",
  stepsAnchor:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs",
  supportedPlatform:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartActionsPageInfo.sys.mjs",
});

// Schema.org subtypes aren't inferred, so this lists the common ones.
const EVENT_TYPES = [
  "BusinessEvent",
  "ComedyEvent",
  "DanceEvent",
  "EducationEvent",
  "Event",
  "ExhibitionEvent",
  "Festival",
  "FoodEvent",
  "LiteraryEvent",
  "MusicEvent",
  "ScreeningEvent",
  "SocialEvent",
  "SportsEvent",
  "TheaterEvent",
];
const STAY_TYPES = [
  "BedAndBreakfast",
  "Hostel",
  "Hotel",
  "LodgingBusiness",
  "Motel",
  "Resort",
  "VacationRental",
];
const SOFTWARE_TYPES = [
  "MobileApplication",
  "SoftwareApplication",
  "VideoGame",
  "WebApplication",
];
/**
 * @typedef {object} Kind
 * @property {boolean} [compare] - Whether a Smart Page compares the open
 *   pages of the kind.
 * @property {string[]} [ogTypes] - Open Graph types that make a page this
 *   kind when it declares no item of it, like product or profile.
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
 * declares exactly one item of. Trips, stays and events come before
 * products, since a page selling one often declares a product too.
 *
 * A kind's actions replace the model's of the same type, so each needs a fact
 * the page declares and has to do what a chat can't. Check five or more real
 * pages before adding a kind, and leave out what the model suggests anyway.
 *
 * @type {Record<string, Kind>}
 */
export const KINDS = {
  recipe: {
    compare: true,
    types: ["Recipe"],
    facts: (reader, recipe, page) => ({
      minutes: lazy.minutes(reader.text(recipe.totalTime)),
      servings:
        +/^(?:serves )?(\d+)(?: (?:people|portions?|servings?))?$/i.exec(
          reader.text(recipe.recipeYield)
        )?.[1] || null,
      // Jumping to the first ingredient finds the recipe when its steps have
      // no anchor, and does nothing when the page doesn't show the text.
      steps:
        lazy.stepsAnchor(reader, recipe.recipeInstructions, page) ??
        reader.text(recipe.recipeIngredient),
    }),
    jump: "suggestions-bar-jump-recipe",
    smartPage: ({ minutes: time, servings }) => {
      if (time >= 60) {
        return [
          "suggestions-bar-smart-page-cook-along",
          { hours: time >= 90 ? Math.round(time / 30) / 2 : 0, minutes: time },
        ];
      }
      if (servings && (servings >= 8 || servings <= 2)) {
        return ["suggestions-bar-smart-page-scale", { servings }];
      }
      return ["suggestions-bar-smart-page-recipe"];
    },
  },
  "how-to": {
    types: ["HowTo"],
    facts: (reader, howTo, page) => ({
      stepCount: lazy.stepCount(reader, howTo.step),
      steps: lazy.stepsAnchor(reader, howTo.step, page),
    }),
    jump: "suggestions-bar-jump-steps",
    smartPage: ({ stepCount: count }) =>
      count >= 5 && ["suggestions-bar-smart-page-step-by-step", { count }],
  },
  trip: {
    compare: true,
    types: ["TouristTrip", "Trip"],
    facts: (reader, trip) => ({
      ...lazy.offerFacts(reader, trip),
      stops: lazy.stepCount(reader, trip.itinerary),
    }),
    smartPage: ({ stops }) =>
      stops >= 2
        ? ["suggestions-bar-smart-page-day-by-day", { count: stops }]
        : ["suggestions-bar-smart-page-packing-list"],
    watch: ({ price }) =>
      price && [
        "suggestions-bar-watch-trip-price",
        "suggestions-bar-watch-trip-price-condition",
        { price },
      ],
  },
  stay: {
    compare: true,
    types: STAY_TYPES,
    // Places to stay declare no price, since it depends on the dates.
    watch: () => [
      "suggestions-bar-watch-stay",
      "suggestions-bar-watch-stay-condition",
    ],
  },
  event: {
    types: EVENT_TYPES,
    facts: (reader, event) => {
      const start = reader.text(event.startDate);
      const end = reader.text(event.endDate) ?? start;
      const hour = +/T(\d\d)/.exec(start)?.[1];
      return {
        evening: hour >= 17 || hour < 5,
        // A date without a time lasts until that day ends, here.
        upcoming:
          Date.parse(end?.includes("T") ? end : `${end}T23:59:59`) > Date.now(),
        venue: lazy.shortName(
          reader.text(reader.objects(event.location)[0]?.name)
        ),
      };
    },
    smartPage: ({ evening, upcoming, venue }) =>
      upcoming &&
      venue && [
        evening
          ? "suggestions-bar-smart-page-night-out"
          : "suggestions-bar-smart-page-day-out",
        { venue },
      ],
    watch: ({ upcoming }) =>
      upcoming && [
        "suggestions-bar-watch-event",
        "suggestions-bar-watch-event-condition",
      ],
  },
  job: {
    types: ["JobPosting"],
    facts: (reader, job) => ({
      org: lazy.shortName(
        reader.text(reader.objects(job.hiringOrganization)[0]?.name)
      ),
    }),
    smartPage: ({ org }) =>
      org && ["suggestions-bar-smart-page-interview", { org }],
  },
  software: {
    types: SOFTWARE_TYPES,
    facts: (reader, app) => {
      const version = reader.text(app.softwareVersion);
      return {
        os: lazy.supportedPlatform(reader, app),
        version: /^[\w.-]{1,15}$/.test(version ?? "") ? version : null,
      };
    },
    smartPage: ({ os }) => os && ["suggestions-bar-smart-page-setup", { os }],
    watch: ({ version }) =>
      version && [
        "suggestions-bar-watch-release",
        "suggestions-bar-watch-release-condition",
        { version },
      ],
  },
  product: {
    compare: true,
    ogTypes: ["product"],
    types: ["Product", "ProductGroup"],
    facts: (reader, product) => ({
      ...lazy.offerFacts(reader, product),
      ...lazy.productNames(reader, product),
    }),
    smartPage: ({ brand }) =>
      brand
        ? ["suggestions-bar-smart-page-spec-sheet-brand", { brand }]
        : ["suggestions-bar-smart-page-spec-sheet"],
    watch: ({ price, soldOut }) => {
      if (soldOut) {
        return [
          "suggestions-bar-watch-restock",
          "suggestions-bar-watch-restock-condition",
        ];
      }
      return price
        ? [
            "suggestions-bar-watch-price",
            "suggestions-bar-watch-price-condition",
            { price },
          ]
        : [
            "suggestions-bar-watch-product",
            "suggestions-bar-watch-product-condition",
          ];
    },
  },
  live: {
    types: ["LiveBlogPosting"],
    watch: () => [
      "suggestions-bar-watch-live",
      "suggestions-bar-watch-live-condition",
    ],
  },
  profile: {
    ogTypes: ["profile"],
    types: ["ProfilePage"],
    watch: () => [
      "suggestions-bar-watch-profile",
      "suggestions-bar-watch-profile-condition",
    ],
  },
};
