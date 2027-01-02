/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The Smart Window features the suggestions toolbar offers for each kind of
 * page.
 */

import { formatPrice } from "moz-src:///browser/components/aiwindow/ui/modules/PageFacts.sys.mjs";

/**
 * @import { PageInfo } from "moz-src:///browser/components/aiwindow/ui/modules/PageFacts.sys.mjs"
 */

/**
 * @typedef {object} Kind
 * @property {(info: PageInfo) => ?[string, object?]} [chat] - Fluent ID for the
 *   label, which is also the question, followed by its arguments.
 * @property {boolean} [compare] - Whether a Smart Page can compare its open
 *   pages, for a kind without a group.
 * @property {string} [group] - Fluent id of grouping its open pages, which
 *   a Smart Page can compare too.
 * @property {string} [jump] - Fluent id of jumping to its steps.
 * @property {(info: PageInfo) => ?[string, string, object?]} [smartPage] -
 *   Fluent IDs for the label and focus, followed by their shared arguments.
 * @property {(info: PageInfo) => ?[string, string, object?]} [watch] -
 *   Fluent IDs for the label and condition, followed by their shared arguments.
 */

const WATCH_RESTOCK = [
  "smart-actions-watch-restock",
  "smart-actions-watch-restock-condition",
];

/**
 * @param {Pick<PageInfo, "rating" | "ratingCount">} info
 * @returns {?[string, object]} A kind's question about what people rated it,
 *   for pages that show the reviews or how the ratings split.
 */
function askRating({ rating, ratingCount }) {
  // Whole thousands or millions take the same plural as the label's "33K".
  const unit = [1e6, 1e3].find(size => ratingCount >= size) ?? 1;
  return rating
    ? [
        "smart-actions-chat-rating",
        {
          averageRating: rating,
          ratingCount: Math.round(ratingCount / unit) * unit,
          shortRatingCount: new Intl.NumberFormat(Services.locale.appLocale, {
            notation: "compact",
          }).format(ratingCount),
        },
      ]
    : null;
}

/**
 * @param {Pick<PageInfo, "pages" | "rating" | "ratingCount">} info
 * @returns {?[string, object]} Whether a book is a weekend's read, or why many
 *   people rated it low.
 */
function askBook({ pages, rating, ratingCount }) {
  return pages >= 100 && pages <= 700 && !(rating < 4)
    ? ["smart-actions-chat-weekend", { pages }]
    : askRating({ rating, ratingCount });
}

/**
 * @param {Pick<PageInfo, "price">} info
 * @returns {?[string, string, object]} A kind's watch for a lower price.
 */
function watchPrice({ price }) {
  return price
    ? [
        "smart-actions-watch-price",
        "smart-actions-watch-price-condition",
        { price: formatPrice(price) },
      ]
    : null;
}

/**
 * By a key of PAGE_KINDS.
 *
 * Each action needs a fact the page declares and has to do what a chat can't,
 * or be a question that fact makes worth asking. Check five or more real pages
 * before adding a kind or a question, the chat's answers included, and leave out
 * what the model suggests anyway.
 *
 * @type {Record<string, Kind>}
 */
export const KINDS = {
  article: {
    chat: ({ news }) => news && ["smart-actions-chat-coverage"],
  },
  book: {
    chat: askBook,
    compare: true,
    watch: info => (info.soldOut ? WATCH_RESTOCK : watchPrice(info)),
  },
  course: {
    chat: askRating,
    compare: true,
    watch: info => (info.soldOut ? WATCH_RESTOCK : watchPrice(info)),
  },
  event: {
    smartPage: ({ evening, upcoming, venue }) =>
      upcoming &&
      venue &&
      (evening
        ? [
            "smart-actions-smart-page-night-out",
            "smart-actions-smart-page-night-out-focus",
            { venue },
          ]
        : [
            "smart-actions-smart-page-day-out",
            "smart-actions-smart-page-day-out-focus",
            { venue },
          ]),
    watch: ({ upcoming }) =>
      upcoming && [
        "smart-actions-watch-event",
        "smart-actions-watch-event-condition",
      ],
  },
  home: {
    chat: ({ price, soldOut }) =>
      price &&
      !soldOut && [
        "smart-actions-chat-fair-price",
        { price: formatPrice(price) },
      ],
    compare: true,
    watch: info => (info.soldOut ? null : watchPrice(info)),
  },
  "how-to": {
    jump: "smart-actions-jump-steps",
    smartPage: ({ stepCount: count }) =>
      count >= 5 && [
        "smart-actions-smart-page-step-by-step",
        "smart-actions-smart-page-step-by-step-focus",
        { count },
      ],
  },
  job: {
    smartPage: ({ org }) =>
      org && [
        "smart-actions-smart-page-interview",
        "smart-actions-smart-page-interview-focus",
        { org },
      ],
  },
  live: {
    watch: () => [
      "smart-actions-watch-live",
      "smart-actions-watch-live-condition",
    ],
  },
  movie: {
    chat: ({ year }) => {
      const years = new Date().getFullYear() - year;
      return year && years >= 25 && ["smart-actions-chat-classic", { years }];
    },
    compare: true,
  },
  product: {
    chat: askRating,
    group: "smart-actions-group-products",
    smartPage: ({ brand }) =>
      brand
        ? [
            "smart-actions-smart-page-spec-sheet-brand",
            "smart-actions-smart-page-spec-sheet-brand-focus",
            { brand },
          ]
        : [
            "smart-actions-smart-page-spec-sheet",
            "smart-actions-smart-page-spec-sheet-focus",
          ],
    watch: ({ price, soldOut, soldOutSizeCount, soldOutSizes }) => {
      if (soldOut) {
        return WATCH_RESTOCK;
      }
      if (soldOutSizes) {
        return [
          soldOutSizeCount <= 2
            ? "smart-actions-watch-sizes"
            : "smart-actions-watch-more-sizes",
          "smart-actions-watch-sizes-condition",
          { sizes: soldOutSizes },
        ];
      }
      return (
        watchPrice({ price }) ?? [
          "smart-actions-watch-product",
          "smart-actions-watch-product-condition",
        ]
      );
    },
  },
  profile: {
    watch: () => [
      "smart-actions-watch-profile",
      "smart-actions-watch-profile-condition",
    ],
  },
  recipe: {
    group: "smart-actions-group-recipes",
    jump: "smart-actions-jump-recipe",
    smartPage: ({ minutes: time, servings }) => {
      if (time >= 60) {
        return [
          "smart-actions-smart-page-cook-along",
          "smart-actions-smart-page-cook-along-focus",
          { hours: time >= 90 ? Math.round(time / 30) / 2 : 0, minutes: time },
        ];
      }
      if (servings && (servings >= 8 || servings <= 2)) {
        return [
          "smart-actions-smart-page-scale",
          "smart-actions-smart-page-scale-focus",
          { servings },
        ];
      }
      return [
        "smart-actions-smart-page-recipe",
        "smart-actions-smart-page-recipe-focus",
      ];
    },
  },
  restaurant: {
    chat: ({ line: name }) => name && ["smart-actions-chat-order", { name }],
    compare: true,
  },
  software: {
    smartPage: ({ os }) =>
      os && [
        "smart-actions-smart-page-setup",
        "smart-actions-smart-page-setup-focus",
        { os },
      ],
    watch: ({ version }) =>
      version && [
        "smart-actions-watch-release",
        "smart-actions-watch-release-condition",
        { version },
      ],
  },
  stay: {
    group: "smart-actions-group-stays",
    // Places to stay declare no price, since it depends on the dates.
    watch: () => [
      "smart-actions-watch-stay",
      "smart-actions-watch-stay-condition",
    ],
  },
  trip: {
    group: "smart-actions-group-trips",
    smartPage: ({ stops }) =>
      stops >= 2
        ? [
            "smart-actions-smart-page-day-by-day",
            "smart-actions-smart-page-day-by-day-focus",
            { count: stops },
          ]
        : [
            "smart-actions-smart-page-packing-list",
            "smart-actions-smart-page-packing-list-focus",
          ],
    watch: ({ price }) =>
      price && [
        "smart-actions-watch-trip-price",
        "smart-actions-watch-trip-price-condition",
        { price: formatPrice(price) },
      ],
  },
};
