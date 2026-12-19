/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { AppConstants } from "resource://gre/modules/AppConstants.sys.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  TelemetryReportingPolicy:
    "resource://gre/modules/TelemetryReportingPolicy.sys.mjs",
});

/**
 * Possible values of the `quickSuggestSettingsUi` Nimbus variable and its
 * fallback pref `browser.urlbar.quicksuggest.settingsUi`.
 *
 * @type {Record<string, number>}
 */
const SETTINGS_UI = Object.freeze({
  // Settings relevant to both offline and online will be shown.
  FULL: 0,
  // Settings relevant to both offline and online will be hidden.
  NONE: 1,
  // Only settings relevant to offline will be shown. Settings that pertain to
  // online will be hidden.
  OFFLINE_ONLY: 2,
});

/**
 * Privacy Notification ("ToU" or "Terms of Use") publish dates in ms since
 * epoch, per region/rollout.
 *
 * @type {Record<string, number>}
 */
const TOU_TIMESTAMP = Object.freeze({
  US: 1765800000000, // 2025-12-15 12:00:00 PM UTC
  EU_164: 1797249600000, // 2026-12-14 12:00:00 PM UTC
});

const EN_LOCALES = Object.freeze(["en-CA", "en-GB", "en-US", "en-ZA"]);

/**
 * EU offline expansion countries in 157 (bug 2066294). `PL` was originally in
 * this list, but in 164 it was removed and added individually to `TARGETING`
 * due to the EU online expansion in that release.
 *
 * @type {Readonly<string[]>}
 */
const EU_157_COUNTRIES = Object.freeze([
  "AT",
  "BE",
  "CH",
  "CZ",
  "DK",
  "ES",
  "FI",
  "HU",
  "IE",
  "LU",
  "NL",
  "NO",
  "PT",
  "SE",
  "SK",
]);

/**
 * This defines the countries (home regions) and locales where Suggest and its
 * individual features will be enabled. Suggest is disabled by default, so it
 * will remain disabled for countries and locales not listed here.
 *
 * This is a list of `TargetRecord`s. Each record can have either a list of
 * locales or null locales. Records with null locales apply to all locales for
 * the record's country except the locales defined in other records for the
 * country. A specific country-locale pair should not be represented in more
 * than one record.
 *
 * @type {Readonly<TargetRecord[]>}
 *
 * @typedef {object} TargetRecord
 * @property {string} country
 *   The country the record applies to. Same format as `Region.home`.
 * @property {Readonly<string[]>|null} locales
 *   The locales the record applies to. If null, the record applies to all
 *   locales except the ones defined in other records for the country.
 * @property {PrefsRecord} prefs
 *   Default prefs for the country and locales.
 * @property {number} [touTimestamp]
 *   If online Suggest should be available for the country and locales, this is
 *   the appropriate Privacy Notification ("ToU" or "Terms of Use") publish date
 *   in ms since epoch. See `TOU_TIMESTAMP`.
 *
 * @typedef {Record<string, boolean|number>} PrefsRecord
 *   Pref names are relative to `browser.urlbar.`.
 */
const TARGETING = Object.freeze([
  // Please update `test_quicksuggest_defaultPrefs.js` when you change anything.

  {
    country: "CA",
    locales: EN_LOCALES,
    prefs: {
      "quicksuggest.enabled": true,
      "quicksuggest.settingsUi": SETTINGS_UI.OFFLINE_ONLY,
      "suggest.quicksuggest.all": true,
      "suggest.quicksuggest.sponsored": true,
      "amp.featureGate": true,
      "temporal.featureGate": AppConstants.NIGHTLY_BUILD,
      "wikipedia.featureGate": true,
    },
  },
  {
    country: "CA",
    locales: null,
    prefs: {
      "quicksuggest.enabled": true,
      "quicksuggest.settingsUi": SETTINGS_UI.OFFLINE_ONLY,
      "suggest.quicksuggest.all": true,
      "wikipedia.featureGate": true,
    },
  },

  {
    country: "DE",
    locales: ["de"],
    touTimestamp: TOU_TIMESTAMP.EU_164,
    prefs: {
      "quicksuggest.enabled": true,
      "quicksuggest.settingsUi": SETTINGS_UI.OFFLINE_ONLY,
      "suggest.quicksuggest.all": true,
      "suggest.quicksuggest.sponsored": true,
      "amp.featureGate": true,
      "flightStatus.featureGate": true,
      "importantDates.featureGate": true,
      "market.featureGate": true,
      "sports.featureGate": true,
      "weather.featureGate": true,
      "wikipedia.featureGate": true,
    },
  },
  {
    country: "DE",
    locales: EN_LOCALES,
    prefs: {
      "quicksuggest.enabled": true,
      "importantDates.featureGate": true,
    },
  },

  {
    country: "FR",
    locales: ["fr"],
    prefs: {
      "quicksuggest.enabled": true,
      "quicksuggest.settingsUi": SETTINGS_UI.OFFLINE_ONLY,
      "suggest.quicksuggest.all": true,
      "suggest.quicksuggest.sponsored": true,
      "amp.featureGate": true,
      "importantDates.featureGate": true,
      "weather.featureGate": true,
      "wikipedia.featureGate": true,
    },
  },
  {
    country: "FR",
    locales: EN_LOCALES,
    prefs: {
      "quicksuggest.enabled": true,
      "importantDates.featureGate": true,
    },
  },

  {
    country: "GB",
    locales: EN_LOCALES,
    touTimestamp: TOU_TIMESTAMP.EU_164,
    prefs: {
      "quicksuggest.enabled": true,
      "quicksuggest.settingsUi": SETTINGS_UI.OFFLINE_ONLY,
      "suggest.quicksuggest.all": true,
      "suggest.quicksuggest.sponsored": true,
      "amp.featureGate": true,
      "flightStatus.featureGate": true,
      "importantDates.featureGate": true,
      "market.featureGate": true,
      "sports.featureGate": true,
      "weather.featureGate": true,
      "wikipedia.featureGate": true,
    },
  },

  {
    country: "IT",
    locales: ["it"],
    prefs: {
      "quicksuggest.enabled": true,
      "quicksuggest.settingsUi": SETTINGS_UI.OFFLINE_ONLY,
      "suggest.quicksuggest.all": true,
      "suggest.quicksuggest.sponsored": true,
      "amp.featureGate": true,
      "importantDates.featureGate": true,
      "weather.featureGate": true,
      "wikipedia.featureGate": true,
    },
  },
  {
    country: "IT",
    locales: EN_LOCALES,
    prefs: {
      "quicksuggest.enabled": true,
      "importantDates.featureGate": true,
    },
  },

  {
    country: "PL",
    locales: ["pl"],
    touTimestamp: TOU_TIMESTAMP.EU_164,
    prefs: {
      "quicksuggest.enabled": true,
      "quicksuggest.settingsUi": SETTINGS_UI.OFFLINE_ONLY,
      "suggest.quicksuggest.all": true,
      "suggest.quicksuggest.sponsored": true,
      "amp.featureGate": true,
      "flightStatus.featureGate": true,
      "market.featureGate": true,
      "sports.featureGate": true,
      "wikipedia.featureGate": true,
    },
  },
  {
    country: "PL",
    locales: null,
    prefs: {
      "quicksuggest.enabled": true,
      "quicksuggest.settingsUi": SETTINGS_UI.OFFLINE_ONLY,
      "suggest.quicksuggest.all": true,
      "suggest.quicksuggest.sponsored": true,
      "amp.featureGate": true,
      "wikipedia.featureGate": true,
    },
  },

  {
    country: "US",
    locales: EN_LOCALES,
    touTimestamp: TOU_TIMESTAMP.US,
    prefs: {
      "quicksuggest.enabled": true,
      "quicksuggest.settingsUi": SETTINGS_UI.OFFLINE_ONLY,
      "suggest.quicksuggest.all": true,
      "suggest.quicksuggest.sponsored": true,
      "addons.featureGate": true,
      "amp.featureGate": true,
      "flightStatus.featureGate": true,
      "importantDates.featureGate": true,
      "market.featureGate": true,
      "mdn.featureGate": true,
      "sports.featureGate": true,
      "temporal.featureGate": AppConstants.NIGHTLY_BUILD,
      "weather.featureGate": true,
      "wikipedia.featureGate": true,
      "yelp.featureGate": true,
    },
  },

  ...EU_157_COUNTRIES.map(country => ({
    country,
    locales: null,
    prefs: {
      "quicksuggest.enabled": true,
      "quicksuggest.settingsUi": SETTINGS_UI.OFFLINE_ONLY,
      "suggest.quicksuggest.all": true,
      "suggest.quicksuggest.sponsored": true,
      "amp.featureGate": true,
      "wikipedia.featureGate": true,
    },
  })),
]);

/**
 * This class provides a way to get the intended default Suggest prefs for a
 * country (home region) and locale.
 */
class _SuggestTargeting {
  /**
   * Possible values of the `quickSuggestSettingsUi` Nimbus variable and its
   * fallback pref `browser.urlbar.quicksuggest.settingsUi`.
   *
   * @type {Record<string, number>}
   */
  get SETTINGS_UI() {
    return SETTINGS_UI;
  }

  /**
   * Privacy Notification ("ToU" or "Terms of Use") publish dates in ms since
   * epoch, per region/rollout.
   *
   * @type {Record<string, number>}
   */
  get TOU_TIMESTAMP() {
    return TOU_TIMESTAMP;
  }

  /**
   * All English locales.
   *
   * @type {Readonly<string[]>}
   */
  get EN_LOCALES() {
    return EN_LOCALES;
  }

  /**
   * See the `TARGETING` const.
   *
   * @type {Readonly<TargetRecord[]>}
   */
  get TARGETING() {
    return TARGETING;
  }

  /**
   * Gets the intended default prefs for a country (home region) and locale.
   *
   * @param {string} country
   *   A country in the same format as `Region.home`.
   * @param {string} locale
   *   A locale in the same format as `Services.locale.appLocale`.
   * @returns {PrefsRecord|null}
   *   Default prefs for the country and locale or null if Suggest should not be
   *   enabled.
   */
  getDefaultPrefs(country, locale) {
    let record = this.#getRecord(country, locale);
    if (!record) {
      return null;
    }

    let prefs = { ...record.prefs };

    if (record.touTimestamp) {
      let date = lazy.TelemetryReportingPolicy.termsOfUseAcceptedDate;
      if (!!date && record.touTimestamp <= date.getTime()) {
        prefs = {
          ...prefs,
          "quicksuggest.online.available": true,
          "quicksuggest.settingsUi": SETTINGS_UI.FULL,
        };
      }
    }

    return prefs;
  }

  #getRecord(country, locale) {
    let localeRecord;
    let allLocalesRecord;
    for (let record of TARGETING) {
      if (record.country == country) {
        if (!record.locales) {
          allLocalesRecord = record;
        } else if (record.locales.includes(locale)) {
          localeRecord = record;
        }
      }
    }
    return localeRecord ?? allLocalesRecord ?? null;
  }
}

export const SuggestTargeting = new _SuggestTargeting();
