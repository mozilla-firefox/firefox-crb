/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import {
  classMap,
  html,
  styleMap,
} from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
import tokensSharedStyles from "chrome://global/skin/design-system/tokens-shared.css" with { type: "css" };
import tokensPlatformStyles from "chrome://global/skin/design-system/tokens-platform.css" with { type: "css" };
import urlbarTokensStyles from "chrome://browser/skin/urlbar/urlbar.tokens.css" with { type: "css" };
import urlbarStyles from "chrome://browser/skin/urlbar.css" with { type: "css" };
import identityBlockStyles from "chrome://browser/skin/identity-block/identity-block.css" with { type: "css" };
// Storybook-only: loaded through the css-module plugin in .storybook.
// eslint-disable-next-line import-x/no-unresolved
import styles from "./tracker-count-pill.css?css-module";

// How long a simulated page load takes before its trackers are known. In the
// browser, the scanning shield lasts until a tracker is blocked or the page
// finishes loading, so this only needs to be long enough to see it.
const SIMULATED_LOAD_DELAY_MS = 150;

/**
 * Storybook-only harness for the Show Trackers pill in the address bar. It
 * renders the #trust-icon-container markup from navigator-toolbox.inc.xhtml
 * styled by the real identity-block.css, and sets its classes the way
 * browser-trustPanel.js does, so the pill animates as in the address bar.
 *
 * @property {number} count - Number of blocked trackers.
 * @property {string} host - Host shown next to the pill.
 * @property {boolean} entryPage - Whether this is the first page of the site
 *   in the tab, which plays the longform "N trackers blocked" intro.
 * @property {number} duration - Overrides the expand/collapse duration in ms.
 * @property {string} easing - Overrides the expand/collapse timing function.
 * @property {number} initialDelay - Overrides the delay in ms before the entry
 *   page intro.
 * @property {number} longformPresence - Overrides how long in ms the longform
 *   label stays visible before collapsing.
 */
export default class TrackerCountPill extends MozLitElement {
  static styles = [
    tokensSharedStyles,
    tokensPlatformStyles,
    urlbarTokensStyles,
    urlbarStyles,
    identityBlockStyles,
    styles,
  ];

  static properties = {
    count: { type: Number },
    host: { type: String },
    entryPage: { type: Boolean },
    duration: { type: Number },
    easing: { type: String },
    initialDelay: { type: Number },
    longformPresence: { type: Number },
    _scanning: { state: true },
  };

  constructor() {
    super();
    this.count = 0;
    this.host = "example.com";
    this.entryPage = false;
    this._scanning = false;
  }

  #previousRootFont = null;
  #tabSwitchAnimation = null;
  // Incremented by navigate() and switchTab(), so that a pending navigation
  // doesn't apply its count to a tab selected in the meantime.
  #navigationId = 0;

  connectedCallback() {
    super.connectedCallback();
    // The design system tokens only apply to shadow roots of this class.
    this.classList.add("anonymous-content-host");
    // The address bar's rem-based tokens are relative to the browser window's
    // root font (global-shared.css), not Storybook's.
    let root = document.documentElement;
    this.#previousRootFont = root.style.font;
    root.style.font = "message-box";
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    document.documentElement.style.font = this.#previousRootFont;
  }

  /**
   * Show a new page in the pill, the way browser-trustPanel.js does. A new
   * site shows the scanning shield until its trackers are known. On the same
   * site, the new page starts without blocked trackers until the first one
   * is blocked.
   *
   * @param {object} page
   * @param {number} page.count
   * @param {string} page.host
   * @param {boolean} page.entryPage
   */
  async navigate({ count, host, entryPage }) {
    let navigationId = ++this.#navigationId;
    this.host = host;
    if (entryPage) {
      this._scanning = true;
    } else {
      this.count = 0;
    }
    await this.updateComplete;
    await new Promise(resolve => setTimeout(resolve, SIMULATED_LOAD_DELAY_MS));
    if (navigationId != this.#navigationId) {
      return;
    }
    this.count = count;
    this.entryPage = entryPage;
    this._scanning = false;
  }

  /**
   * Show another tab's state in the pill, as when the selected tab changes.
   * The classes change in place without passing through the scanning state,
   * and a tab switch never counts as an entry page.
   *
   * @param {object} tab
   * @param {number} tab.count
   * @param {string} tab.host
   */
  async switchTab({ count, host }) {
    // Mirrors #shownTrackerCountWidth and #animateTrackerCountTabSwitch in
    // browser-trustPanel.js.
    let icon = this.renderRoot.querySelector("#trust-icon-container");
    let previousWidth =
      (icon.matches(".has-blocked-trackers:not(.breached, .insecure)") &&
        icon.getBoundingClientRect().width) ||
      null;
    this.#navigationId++;
    this._scanning = false;
    this.count = count;
    this.host = host;
    this.entryPage = false;
    await this.updateComplete;

    let hasCount = icon.matches(
      ".has-blocked-trackers:not(.breached, .insecure)"
    );
    let shrinksToShield =
      previousWidth &&
      !icon.matches(".has-blocked-trackers, .breached, .insecure");
    if (
      !(hasCount || shrinksToShield) ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    icon.toggleAttribute("tracker-count-tab-switch", false);
    // The pill's resize replaces the count's expand, which would otherwise make
    // the pill measure narrower than it ends up.
    this.renderRoot
      .querySelector("#trust-icon-tracker-count-shortform-wrapper")
      .getAnimations()
      .find(a => a.animationName == "show-shortform-tracker-count")
      ?.finish();
    let width = icon.getBoundingClientRect().width;
    if (!width) {
      return;
    }
    previousWidth ??=
      this.renderRoot.querySelector("#trust-icon").getBoundingClientRect()
        .width +
      2 * parseFloat(window.getComputedStyle(icon).paddingInlineStart);
    icon.style.setProperty("--tracker-count-from-width", `${previousWidth}px`);
    icon.style.setProperty("--tracker-count-to-width", `${width}px`);
    icon.toggleAttribute("tracker-count-tab-switch", true);

    let animation = icon
      .getAnimations()
      .find(a =>
        [
          "tracker-count-tab-switch-resize",
          "tracker-count-tab-switch-shrink",
        ].includes(a.animationName)
      );
    this.#tabSwitchAnimation = animation;
    let cleanUp = () => {
      if (this.#tabSwitchAnimation != animation) {
        return;
      }
      this.#tabSwitchAnimation = null;
      icon.toggleAttribute("tracker-count-tab-switch", false);
    };
    if (animation) {
      animation.finished.then(cleanUp, cleanUp);
    } else {
      cleanUp();
    }
  }

  /**
   * Collapse the entry page's longform label to the shortform count now,
   * instead of waiting for it to time out, by moving the real CSS collapse
   * animations so the first of them starts at the current time.
   */
  collapseToShortform() {
    let animations = new Map(
      this.renderRoot.getAnimations().map(a => [a.animationName, a])
    );
    let hide = animations.get("hide-longform-tracker-count");
    let show = animations.get("show-shortform-tracker-count");
    if (!hide || !show || hide.playState == "finished") {
      return;
    }
    for (let animationName of [
      "show-longform-tracker-count",
      "scale-secure-shield-down",
      "scale-secure-shield-up",
    ]) {
      animations.get(animationName)?.finish();
    }
    let delays = [hide, show].map(
      a => a.startTime + a.effect.getComputedTiming().delay
    );
    let shift = document.timeline.currentTime - Math.min(...delays);
    hide.startTime += shift;
    show.startTime += shift;
  }

  get #iconClasses() {
    if (this._scanning) {
      return { scanning: true };
    }
    return {
      secure: true,
      "entry-page": this.entryPage,
      "has-blocked-trackers": this.count > 0,
    };
  }

  get #overrides() {
    let classes = {};
    let properties = {};
    if (this.duration != null) {
      classes["override-duration"] = true;
      properties["--tracker-pill-duration"] = `${this.duration}ms`;
    }
    if (this.easing) {
      classes["override-easing"] = true;
      properties["--tracker-pill-easing"] = this.easing;
    }
    if (this.initialDelay != null) {
      classes["override-initial-delay"] = true;
      properties["--tracker-pill-initial-delay"] = `${this.initialDelay}ms`;
    }
    if (this.longformPresence != null) {
      classes["override-longform-presence"] = true;
      properties["--tracker-pill-longform-presence"] =
        `${this.longformPresence}ms`;
    }
    return { classes, properties };
  }

  render() {
    let overrides = this.#overrides;
    let l10nArgs = JSON.stringify({ count: this.count });
    return html`
      <div
        id="urlbar"
        class=${classMap(overrides.classes)}
        style=${styleMap(overrides.properties)}
      >
        <div class="urlbar-input-container" pageproxystate="valid">
          <div id="trust-icon-container" class=${classMap(this.#iconClasses)}>
            <span id="trust-icon"></span>
            <span
              id="trust-label"
              data-l10n-id="urlbar-trust-icon-notsecure-label"
            ></span>
            <span id="trust-icon-tracker-count-longform-wrapper">
              <span
                id="trust-icon-tracker-count-longform"
                data-l10n-id="urlbar-trust-icon-trackers-blocked-longform-label"
                data-l10n-args=${l10nArgs}
              ></span>
            </span>
            <span id="trust-icon-tracker-count-shortform-wrapper">
              <span id="trust-icon-tracker-count-shortform">${this.count}</span>
            </span>
          </div>
          <span class="urlbar-input">${this.host}</span>
        </div>
      </div>
    `;
  }
}
customElements.define("tracker-count-pill", TrackerCountPill);
