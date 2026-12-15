/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { Preferences } from "chrome://global/content/preferences/Preferences.mjs";
import { SettingGroupManager } from "chrome://browser/content/preferences/config/SettingGroupManager.mjs";
import {
  CLOSED_DELIVERY_AVAILABLE_PREF,
  WHEN_OPEN_PREF,
  getNotificationSites,
  isClosedDeliveryAvailable,
  isWhenOpenOffered,
  isNotificationChange,
  removeNotificationSite,
  setNotificationState,
} from "chrome://browser/content/preferences/config/notification-permissions.mjs";

/** @import { NotificationSite, NotificationState } from "chrome://browser/content/preferences/config/notification-permissions.mjs" */

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
});

const FILTER_ID = "notificationsFilter";
const LIST_ID = "notification-sites-list";
const CLOSED_DELIVERY_ID = "closedBrowserNotifications";
const CLOSED_DELIVERY_ENABLED_PREF =
  "app.backgroundNotifications.helper.enabled";

/**
 * Case- and diacritic-insensitive, so searching "uber" matches "über.example".
 *
 * @param {string} value
 * @returns {string}
 */
function normalize(value) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

// Firefox for Android's letter icon palette
const PALETTE = [
  "#9A4C00",
  "#AB008D",
  "#4C009C",
  "#002E9C",
  "#007F9C",
  "#008602",
  "#3E8200",
  "#36385A",
];

/**
 * Picks the same colour as Android's DefaultIconGenerator, which uses Kotlin's
 * String.hashCode().
 *
 * @param {string} host
 * @returns {string}
 */
function colorFor(host) {
  let hash = 0;
  for (let i = 0; i < host.length; i++) {
    hash = (hash * 31 + host.charCodeAt(i)) | 0;
  }
  return PALETTE[Math.abs(hash % PALETTE.length)];
}

/**
 * @param {string} host
 * @returns {string}
 */
function letterFor(host) {
  let firstCharacter = Array.from(host)[0];
  return firstCharacter.toUpperCase();
}

/**
 * Drawn on a canvas rather than built as SVG
 *
 * @param {string} host
 * @param {number} size In device pixels.
 * @returns {string} A PNG data URL.
 */
function letterMarkSrc(host, size) {
  let canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  let context = canvas.getContext("2d");

  context.fillStyle = colorFor(host);
  context.beginPath();
  context.roundRect(0, 0, size, size, size / 6);
  context.fill();

  context.fillStyle = "white";
  let rootStyle = getComputedStyle(document.documentElement);
  let fontWeight = rootStyle.getPropertyValue("--font-weight-semibold");
  let fontSize = parseFloat(rootStyle.fontSize) * window.devicePixelRatio;
  context.font = `${fontWeight} ${fontSize}px ${rootStyle.fontFamily}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(letterFor(host), size / 2, size / 2);

  return canvas.toDataURL("image/png");
}

/**
 * @param {boolean} withState Whether to label the state column. The empty and
 *   no-results states have no rows to put under it.
 * @returns {object} The list's header row.
 */
function listHeader(withState) {
  return {
    key: "list-header",
    control: "moz-box-item",
    slot: "header",
    l10nId: withState
      ? "notifications-list-header"
      : "notifications-list-header-empty",
    controlAttrs: {
      class: "box-header-bold",
    },
    options: withState
      ? [
          {
            key: "list-header-state",
            control: "span",
            slot: "actions",
            l10nId: "notifications-list-header-state",
          },
        ]
      : [],
  };
}

/**
 * @param {string} id
 * @param {string} l10nId
 * @returns {object} A row standing in for the list, under its header.
 */
function messageRow(id, l10nId) {
  return { id, key: id, control: "moz-box-item", l10nId };
}

Preferences.addAll([
  { id: CLOSED_DELIVERY_AVAILABLE_PREF, type: "bool" },
  { id: CLOSED_DELIVERY_ENABLED_PREF, type: "bool" },
]);

Preferences.addSetting({
  id: "closedDeliveryAvailable",
  pref: CLOSED_DELIVERY_AVAILABLE_PREF,
});

Preferences.addSetting({
  id: CLOSED_DELIVERY_ID,
  pref: CLOSED_DELIVERY_ENABLED_PREF,
  deps: ["closedDeliveryAvailable"],
  visible: isClosedDeliveryAvailable,
});

/**
 * Changes commit without a confirmation, so each is announced for screen
 * reader users, who would otherwise get no feedback.
 *
 * @param {string} l10nId
 * @param {string} site The displayed host.
 */
async function announce(l10nId, site) {
  let message = await document.l10n.formatValue(l10nId, { site });
  document.ariaNotify(message);
}

/**
 * The allowed state reads "Always" only where sites can notify while Firefox
 * is closed, and "Allow" elsewhere.
 *
 * @param {NotificationState} state
 * @returns {string}
 */
function optionL10nId(state) {
  if (state === "never") {
    return "notifications-option-never";
  }
  if (state === "when_open") {
    return "notifications-option-when-open";
  }
  if (isClosedDeliveryAvailable()) {
    return "notifications-option-always";
  }
  return "notifications-option-allow";
}

/**
 * @param {NotificationState} state
 * @returns {string}
 */
function announcementL10nId(state) {
  if (state === "never") {
    return "notifications-announce-never";
  }
  if (state === "when_open") {
    return "notifications-announce-when-open";
  }
  if (isClosedDeliveryAvailable()) {
    return "notifications-announce-always";
  }
  return "notifications-announce-allow";
}

/**
 * @param {NotificationSite} site
 * @returns {object[]} The dropdown and Remove button for a row.
 */
function rowActions(site) {
  let states = ["always", "never"];
  if (isWhenOpenOffered()) {
    states = ["always", "when_open", "never"];
  }
  let options = [];
  for (let state of states) {
    options.push({
      key: `${site.origin}-state-${state}`,
      control: "moz-option",
      value: state,
      l10nId: optionL10nId(state),
    });
  }
  let l10nArgs = { site: site.displayHost };
  return [
    {
      key: `${site.origin}-state`,
      control: "moz-select",
      value: site.state,
      l10nId: "notifications-site-select",
      l10nArgs,
      controlAttrs: {
        slot: "actions",
        size: "small",
        "data-origin": site.origin,
        "data-site": site.displayHost,
      },
      options,
    },
    {
      key: `${site.origin}-remove`,
      control: "moz-button",
      iconSrc: "chrome://global/skin/icons/delete.svg",
      l10nId: "notifications-site-remove-button",
      l10nArgs,
      controlAttrs: {
        slot: "actions",
        action: "remove",
        value: site.origin,
        "data-site": site.displayHost,
      },
    },
  ];
}

Preferences.addSetting({
  id: FILTER_ID,
  get(val) {
    return val || "";
  },
});

Preferences.addSetting(
  class extends Preferences.AsyncSetting {
    static id = LIST_ID;

    sites = [];
    query = "";
    hasIconByOrigin = new Map();

    beforeRefresh() {
      this.sites = getNotificationSites();
    }

    // Always return `options`, never `items`: each config is merged into the
    // previous one, and setting-control renders `items` whenever that key is
    // present, so returning it once would hide `options` from then on.
    async getControlConfig() {
      if (!this.sites.length) {
        return {
          options: [
            listHeader(false),
            messageRow("notifications-empty", "notifications-empty-message"),
          ],
        };
      }

      let matches = this.#matchingSites();
      if (!matches.length) {
        return {
          options: [
            listHeader(false),
            messageRow(
              "notifications-no-results",
              "notifications-no-results-message"
            ),
          ],
        };
      }

      await this.#lookUpMissingIcons(matches);

      // Rows draw icons at 24px; ask for that many device pixels so they stay sharp.
      let iconSize = Math.ceil(24 * window.devicePixelRatio);
      let rows = [];
      for (let site of matches) {
        rows.push(this.#siteRow(site, iconSize));
      }
      return { options: [listHeader(true), ...rows] };
    }

    #matchingSites() {
      let query = normalize(this.query);
      if (!query) {
        return this.sites;
      }
      return this.sites.filter(site =>
        normalize(site.displayHost).includes(query)
      );
    }

    async #lookUpMissingIcons(sites) {
      let lookups = [];
      for (let site of sites) {
        if (!this.hasIconByOrigin.has(site.origin)) {
          lookups.push(this.#lookUpIcon(site.origin));
        }
      }
      await Promise.all(lookups);
    }

    #siteRow(site, iconSize) {
      let iconSrc = `page-icon:${site.origin}/#size=${iconSize}`;
      if (!this.hasIconByOrigin.get(site.origin)) {
        iconSrc = letterMarkSrc(site.displayHost, iconSize);
      }
      return {
        key: site.origin,
        control: "moz-box-item",
        iconSrc,
        controlAttrs: {
          label: site.displayHost,
          value: site.origin,
          layout: "medium-icon",
        },
        options: rowActions(site),
      };
    }

    async #lookUpIcon(siteOrigin) {
      let uri = Services.io.newURI(`${siteOrigin}/`);
      let favicon = await lazy.PlacesUtils.favicons
        .getFaviconForPage(uri)
        .catch(() => null);
      this.hasIconByOrigin.set(siteOrigin, !!favicon);
    }

    onUserClick(event) {
      let button = event.target;
      if (button.getAttribute("action") !== "remove") {
        return;
      }
      // The row is about to be re-rendered away, so move focus to a row that
      // stays. Rows are keyed by origin, so their elements survive the render.
      let row = button.closest("moz-box-item");
      let nextButton = row.nextElementSibling?.querySelector(
        "moz-button[action='remove']"
      );
      let previousButton = row.previousElementSibling?.querySelector(
        "moz-button[action='remove']"
      );
      if (nextButton) {
        nextButton.focus();
      } else if (previousButton) {
        previousButton.focus();
      } else {
        document.getElementById(FILTER_ID).focus();
      }

      removeNotificationSite(button.getAttribute("value"));
      announce("notifications-announce-removed", button.dataset.site);
    }

    setup() {
      Services.obs.addObserver(this.#onPermissionChanged, "perm-changed");
      // Nimbus can turn closed delivery off mid-session, which changes the
      // options every row offers.
      Services.prefs.addObserver(
        CLOSED_DELIVERY_AVAILABLE_PREF,
        this.emitChange
      );
      Services.prefs.addObserver(WHEN_OPEN_PREF, this.emitChange);
      document.addEventListener("MozInputSearch:search", this.#onSearch);
      document.addEventListener("change", this.#onStateChange);

      return () => {
        Services.obs.removeObserver(this.#onPermissionChanged, "perm-changed");
        Services.prefs.removeObserver(
          CLOSED_DELIVERY_AVAILABLE_PREF,
          this.emitChange
        );
        Services.prefs.removeObserver(WHEN_OPEN_PREF, this.emitChange);
        document.removeEventListener("MozInputSearch:search", this.#onSearch);
        document.removeEventListener("change", this.#onStateChange);
      };
    }

    #onPermissionChanged = subject => {
      if (isNotificationChange(subject)) {
        this.emitChange();
      }
    };

    // The event is composed, so it reaches the document from the input.
    #onSearch = event => {
      if (event.target.id !== FILTER_ID) {
        return;
      }
      this.query = event.detail.query;
      this.emitChange();
    };

    // Handled here rather than in onUserChange, which receives only the value
    // and not the row it came from.
    #onStateChange = event => {
      let select = event.target;
      if (select.localName !== "moz-select") {
        return;
      }
      if (!select.closest(`#${LIST_ID}`)) {
        return;
      }
      let state = select.value;
      setNotificationState(select.dataset.origin, state);
      announce(announcementL10nId(state), select.dataset.site);
    };
  }
);

SettingGroupManager.registerGroups({
  websiteNotifications: {
    l10nId: "notifications-website-card-header",
    headingLevel: 2,
    items: [
      {
        id: FILTER_ID,
        control: "moz-input-search",
        l10nId: "notifications-filter",
        controlAttrs: {
          "aria-controls": LIST_ID,
          "data-l10n-attrs": "placeholder",
        },
      },
      {
        id: LIST_ID,
        control: "moz-box-group",
        controlAttrs: {
          type: "list",
        },
      },
      {
        id: CLOSED_DELIVERY_ID,
        l10nId: "permissions-site-notification-closed-delivery-label",
        options: [
          {
            control: "span",
            slot: "description",
            l10nId: "permissions-site-notification-closed-delivery-desc",
          },
        ],
      },
    ],
  },
});
