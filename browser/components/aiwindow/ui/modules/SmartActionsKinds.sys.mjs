/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The kinds of page the smart actions toolbar offers Smart Window features
 * for, and the facts it reads on the device from a page's URL or metadata.
 */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

/**
 * @import { StructuredMetadata } from "moz-src:///toolkit/components/pageextractor/PageExtractor.d.ts"
 */

const lazy = XPCOMUtils.declareLazy({
  AppConstants: "resource://gre/modules/AppConstants.sys.mjs",
  AgentPageDetector:
    "moz-src:///browser/components/aiwindow/ui/modules/AgentPageDetector.sys.mjs",
  schemaOrgName:
    "moz-src:///toolkit/components/pageextractor/StructuredMetadataReader.sys.mjs",
  StructuredMetadataReader:
    "moz-src:///toolkit/components/pageextractor/StructuredMetadataReader.sys.mjs",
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
const SOLD_OUT = new Set([
  "BackOrder",
  "Discontinued",
  "OutOfStock",
  "SoldOut",
]);

/**
 * @param {StructuredMetadataReader} reader
 * @param {object} product - The product the page is about, or nothing when
 *   only its Open Graph tags say it's a product.
 * @returns {{brand: ?string, line: ?string}} Its brand, or else the site's
 *   name, and the first word of its name after that brand.
 */
function productNames(reader, product) {
  const brand = (
    reader.text(reader.objects(product.brand)[0]?.name) ??
    reader.text(product.brand) ??
    reader.metaValues("product:brand")[0] ??
    reader.metaValues("og:site_name")[0]
  )
    ?.replace(/[®™©]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const name = reader.text(product.name) ?? reader.metaValues("og:title")[0];
  const [first, second] = (name ?? "").split(/\s+/);
  const line = first?.toLowerCase() == brand?.toLowerCase() ? second : first;
  return {
    // Short, so a label can't hold a sentence.
    brand: brand?.length <= 30 ? brand : null,
    line: /^[\p{L}\p{N}][\p{L}\p{N}.-]{2,19}$/u.test(line) ? line : null,
  };
}

/**
 * @param {?string} text - A price as the page wrote it, like "1.299,00 €".
 * @returns {number} Its amount, or NaN unless it reads only one way: digits
 *   grouped by thousands with one kind of separator, then at most two
 *   decimals after the other kind, so not a range like "10-20".
 */
function parseAmount(text) {
  const match = (text ?? "")
    .replace(/[^\d.,\s-]/g, "")
    .trim()
    .match(/^(\d{1,3}(?:([.,\s])\d{3})*|\d+)(?:([.,])(\d{1,2}))?$/);
  if (!match || (match[2] && match[2] == match[3])) {
    return NaN;
  }
  return Number(`${match[1].replace(/\D/g, "")}.${match[4] ?? 0}`);
}

/**
 * @param {StructuredMetadataReader} reader
 * @param {object} item - What the page offers, like a product or a trip.
 * @returns {{price?: string, soldOut: boolean}} The first offer's price,
 *   formatted, or the page's price meta tags', and whether every offer is
 *   sold out. A product's variants' offers count as its own.
 */
function offerFacts(reader, item) {
  const offers = [item, ...reader.objects(item.hasVariant)].flatMap(entry =>
    reader.objects(entry.offers)
  );
  const availability = offers
    .map(offer => reader.text(offer.availability))
    .filter(Boolean);
  const soldOut =
    !!availability.length &&
    availability.every(name => SOLD_OUT.has(lazy.schemaOrgName(name)));
  const offer = offers.find(entry =>
    reader.text(entry.price ?? entry.lowPrice)
  );
  const amount = parseAmount(
    reader.text(offer?.price ?? offer?.lowPrice) ??
      reader.metaValues("product:price:amount")[0] ??
      reader.metaValues("og:price:amount")[0]
  );
  const currency = (
    reader.text(offer?.priceCurrency) ??
    reader.metaValues("product:price:currency")[0] ??
    reader.metaValues("og:price:currency")[0] ??
    ""
  ).toUpperCase();
  if (!(amount > 0) || !/^[A-Z]{3}$/.test(currency)) {
    return { soldOut };
  }
  return {
    price: new Intl.NumberFormat(Services.locale.appLocale, {
      style: "currency",
      currency,
      trailingZeroDisplay: "stripIfInteger",
    }).format(amount),
    soldOut,
  };
}

/**
 * @param {?string} text - A name the page gives, like a venue's.
 * @returns {?string} The name, when it's short and not a sentence, so a label
 *   can't hold the page's instructions.
 */
function shortName(text) {
  const name = text?.replace(/\s+/g, " ").trim();
  return name && name.length <= 30 && !/[.!?:;"<>]/.test(name) ? name : null;
}

/**
 * @param {?string} duration - An ISO 8601 duration, like PT1H30M.
 * @returns {?number} Its whole minutes, or null when it has none.
 */
function minutes(duration) {
  const match =
    /^P(?:([\d.]+)D)?(?:T(?:([\d.]+)H)?(?:([\d.]+)M)?(?:[\d.]+S)?)?$/.exec(
      duration ?? ""
    );
  const total = match
    ? Math.round(
        (+match[1] || 0) * 1440 + (+match[2] || 0) * 60 + (+match[3] || 0)
      )
    : 0;
  return total > 0 ? total : null;
}

/**
 * @param {StructuredMetadataReader} reader
 * @param {*} steps - A list of steps, each of which can be a section of
 *   steps. A step's own list holds its directions and tips.
 * @returns {number} How many steps there are.
 */
function stepCount(reader, steps) {
  return reader
    .objects(steps)
    .flatMap(step =>
      [step["@type"]].flat().some(type => /HowToStep$/.test(type)) ||
      !reader.objects(step.itemListElement).length
        ? [step]
        : reader.objects(step.itemListElement)
    ).length;
}

/**
 * @param {StructuredMetadataReader} reader
 * @param {object} app - A software application.
 * @returns {?string} This device's platform, as AppConstants names it, when
 *   the application says it runs there.
 */
function supportedPlatform(reader, app) {
  const systems = [app.operatingSystem]
    .flat()
    .map(system => reader.text(system)?.toLowerCase() ?? "")
    .join(" ");
  const { platform } = lazy.AppConstants;
  const names = { macosx: /mac|os x/, win: /windows/, linux: /linux|ubuntu/ };
  return names[platform]?.test(systems) ? platform : null;
}

/**
 * @param {StructuredMetadataReader} reader
 * @param {*} steps - A recipe's or how-to's steps, which can be in sections.
 * @param {string} page - The page's URL without its fragment.
 * @returns {?string} #id of the first step on the page.
 */
function stepsAnchor(reader, steps, page) {
  return reader
    .objects(steps)
    .flatMap(step => [step, ...reader.objects(step.itemListElement)])
    .map(step => URL.parse(reader.resolveUrl(step.url) ?? ""))
    .find(url => url?.hash.length > 1 && url.href.split("#")[0] == page)?.hash;
}

/**
 * A page's kind and the facts its kind reads. Labels built from them say only
 * what the toolbar's strings say, except a few short names.
 *
 * @typedef {object} PageInfo
 * @property {?string} [brand] - A product's brand, or else its site's name.
 * @property {boolean} [evening] - Whether an event starts in the evening.
 * @property {?string} kind - A key of KINDS.
 * @property {?string} [line] - A product name's first word after its brand.
 * @property {?number} [minutes] - How long a recipe takes.
 * @property {?string} [org] - Who a job is at.
 * @property {?string} [os] - This device's platform, if an app runs there.
 * @property {string} [price] - A trip's or product's price, formatted.
 * @property {?number} [servings] - How many a recipe serves.
 * @property {boolean} [soldOut] - Whether every offer is sold out.
 * @property {number} [stepCount] - How many steps a how-to has.
 * @property {string} [steps] - #id of the first step, or text to jump to.
 * @property {number} [stops] - How many stops a trip's itinerary has.
 * @property {boolean} [upcoming] - Whether an event is still to come.
 * @property {?string} [venue] - Where an event happens.
 * @property {?string} [version] - An app's version.
 */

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
      minutes: minutes(reader.text(recipe.totalTime)),
      servings:
        +/^(?:serves )?(\d+)(?: (?:people|portions?|servings?))?$/i.exec(
          reader.text(recipe.recipeYield)
        )?.[1] || null,
      // Jumping to the first ingredient finds the recipe when its steps have
      // no anchor, and does nothing when the page doesn't show the text.
      steps:
        stepsAnchor(reader, recipe.recipeInstructions, page) ??
        reader.text(recipe.recipeIngredient),
    }),
    jump: "smart-actions-jump-recipe",
    smartPage: ({ minutes: time, servings }) => {
      if (time >= 60) {
        return [
          "smart-actions-smart-page-cook-along",
          { hours: time >= 90 ? Math.round(time / 30) / 2 : 0, minutes: time },
        ];
      }
      if (servings && (servings >= 8 || servings <= 2)) {
        return ["smart-actions-smart-page-scale", { servings }];
      }
      return ["smart-actions-smart-page-recipe"];
    },
  },
  "how-to": {
    types: ["HowTo"],
    facts: (reader, howTo, page) => ({
      stepCount: stepCount(reader, howTo.step),
      steps: stepsAnchor(reader, howTo.step, page),
    }),
    jump: "smart-actions-jump-steps",
    smartPage: ({ stepCount: count }) =>
      count >= 5 && ["smart-actions-smart-page-step-by-step", { count }],
  },
  trip: {
    compare: true,
    types: ["TouristTrip", "Trip"],
    facts: (reader, trip) => ({
      ...offerFacts(reader, trip),
      stops: stepCount(reader, trip.itinerary),
    }),
    // The model plans trips on its own, so this makes what it doesn't.
    smartPage: ({ stops }) =>
      stops >= 2
        ? ["smart-actions-smart-page-day-by-day", { count: stops }]
        : ["smart-actions-smart-page-packing-list"],
    watch: ({ price }) =>
      price && [
        "smart-actions-watch-trip-price",
        "smart-actions-watch-trip-price-condition",
        { price },
      ],
  },
  stay: {
    compare: true,
    types: STAY_TYPES,
    // Places to stay declare no price, since it depends on the dates.
    watch: () => [
      "smart-actions-watch-stay",
      "smart-actions-watch-stay-condition",
    ],
  },
  event: {
    types: EVENT_TYPES,
    facts: (reader, event) => {
      const start = reader.text(event.startDate);
      return {
        evening: +/T(\d\d)/.exec(start)?.[1] >= 17,
        upcoming: Date.parse(start) > Date.now(),
        venue: shortName(reader.text(reader.objects(event.location)[0]?.name)),
      };
    },
    smartPage: ({ evening, upcoming, venue }) =>
      upcoming &&
      venue && [
        evening
          ? "smart-actions-smart-page-night-out"
          : "smart-actions-smart-page-day-out",
        { venue },
      ],
    watch: ({ upcoming }) =>
      upcoming && [
        "smart-actions-watch-event",
        "smart-actions-watch-event-condition",
      ],
  },
  job: {
    types: ["JobPosting"],
    facts: (reader, job) => ({
      org: shortName(
        reader.text(reader.objects(job.hiringOrganization)[0]?.name)
      ),
    }),
    smartPage: ({ org }) =>
      org && ["smart-actions-smart-page-interview", { org }],
  },
  software: {
    types: SOFTWARE_TYPES,
    facts: (reader, app) => {
      const version = reader.text(app.softwareVersion);
      return {
        os: supportedPlatform(reader, app),
        version: /^[\w.-]{1,15}$/.test(version ?? "") ? version : null,
      };
    },
    smartPage: ({ os }) => os && ["smart-actions-smart-page-setup", { os }],
    watch: ({ version }) =>
      version && [
        "smart-actions-watch-release",
        "smart-actions-watch-release-condition",
        { version },
      ],
  },
  product: {
    compare: true,
    ogTypes: ["product"],
    types: ["Product", "ProductGroup"],
    facts: (reader, product) => ({
      ...offerFacts(reader, product),
      ...productNames(reader, product),
    }),
    smartPage: ({ brand }) =>
      brand
        ? ["smart-actions-smart-page-spec-sheet-brand", { brand }]
        : ["smart-actions-smart-page-spec-sheet"],
    watch: ({ price, soldOut }) => {
      if (soldOut) {
        return [
          "smart-actions-watch-restock",
          "smart-actions-watch-restock-condition",
        ];
      }
      return price
        ? [
            "smart-actions-watch-price",
            "smart-actions-watch-price-condition",
            { price },
          ]
        : [
            "smart-actions-watch-product",
            "smart-actions-watch-product-condition",
          ];
    },
  },
  live: {
    types: ["LiveBlogPosting"],
    watch: () => [
      "smart-actions-watch-live",
      "smart-actions-watch-live-condition",
    ],
  },
  // Someone's page, like a GitHub or social profile, which changes when they
  // post or publish something.
  profile: {
    ogTypes: ["profile"],
    types: ["ProfilePage"],
    watch: () => [
      "smart-actions-watch-profile",
      "smart-actions-watch-profile-condition",
    ],
  },
};

/**
 * @param {StructuredMetadata} metadata - From the page, so untrusted.
 * @param {string} page - The page's URL without its fragment, from the parent
 *   rather than from what the page says.
 * @returns {PageInfo} What the page declares it is about: the one item of a
 *   kind that isn't part of another item, so not a product's variants, a
 *   trip's days or a paywall's subscription. A page listing several items of
 *   a kind is about none of them.
 */
function declaredInfo(metadata, page) {
  const reader = new lazy.StructuredMetadataReader(metadata);
  for (const [kind, { types, facts }] of Object.entries(KINDS)) {
    const items = reader
      .findItems(...types)
      .filter(item => reader.depthOf(item) == 0);
    if (items.length == 1) {
      return { kind, ...facts?.(reader, items[0], page) };
    }
  }
  // Without its subtype, so product.item is a product.
  const ogType = reader.metaValues("og:type")[0]?.split(".")[0];
  const kind = Object.keys(KINDS).find(name =>
    KINDS[name].ogTypes?.includes(ogType)
  );
  return kind
    ? { kind, ...KINDS[kind].facts?.(reader, {}, page) }
    : { kind: null };
}

/**
 * What each browser's page declares, for the document and URL it was read
 * from, since a page like a bot check can be replaced at the same URL.
 *
 * @type {WeakMap<MozBrowser, {key: string, info: PageInfo}>}
 */
const declaredInfos = new WeakMap();

/**
 * @param {MozBrowser} browser
 * @returns {string} Which document and URL the browser shows.
 */
function declaredKey(browser) {
  return `${browser.innerWindowID} ${browser.currentURI.specIgnoringRef}`;
}

/**
 * @param {MozBrowser} browser
 * @param {(browser: MozBrowser) => void} onDeclared - See pageInfo.
 */
async function readDeclaredInfo(browser, onDeclared) {
  const key = declaredKey(browser);
  const page = browser.currentURI.specIgnoringRef;
  declaredInfos.set(browser, { key, info: { kind: null } });
  let info;
  try {
    info = declaredInfo(
      await browser.browsingContext.currentWindowGlobal
        .getActor("PageExtractor")
        .getStructuredMetadata(),
      page
    );
  } catch {
    // The page navigated or closed while it was read.
    return;
  }
  if (declaredInfos.get(browser).key == key && info.kind) {
    declaredInfos.set(browser, { key, info });
    onDeclared(browser);
  }
}

/**
 * @param {MozBrowser} browser
 * @param {(browser: MozBrowser) => void} onDeclared - Called once reading the
 *   page finds what it declares, which can change what this returns.
 * @returns {PageInfo} What the browser's page is: a page the browser knows
 *   from its URL is that, otherwise it is what the page declares once read.
 */
export function pageInfo(browser, onDeclared) {
  const uri = browser.currentURI;
  if (
    (!uri.schemeIs("http") && !uri.schemeIs("https")) ||
    !browser.browsingContext?.currentWindowGlobal
  ) {
    return { kind: null };
  }
  if (declaredInfos.get(browser)?.key != declaredKey(browser)) {
    readDeclaredInfo(browser, onDeclared);
  }
  const { info } = declaredInfos.get(browser);
  return lazy.AgentPageDetector.isProductURL(uri) && info.kind != "product"
    ? { kind: "product" }
    : info;
}
