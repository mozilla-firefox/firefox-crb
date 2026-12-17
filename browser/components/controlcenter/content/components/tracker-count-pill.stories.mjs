/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// eslint-disable-next-line import-x/no-unresolved
import { html, LitElement } from "lit.all.mjs";
import "./tracker-count-pill.mjs";

export default {
  title: "Domain-specific UI Widgets/Trust Panel/Tracker Count Pill",
  component: "tracker-count-pill",
  argTypes: {
    duration: {
      control: { type: "number" },
      description: "Overrides the expand/collapse duration (ms).",
    },
    easing: {
      control: { type: "text" },
      description: "Overrides the expand/collapse timing function.",
    },
    initialDelay: {
      control: { type: "number" },
      description: "Overrides the delay before the entry page intro (ms).",
    },
    longformPresence: {
      control: { type: "number" },
      description: "Overrides how long the longform label stays (ms).",
    },
  },
};

window.MozXULElement.insertFTLIfNeeded("browser/browser.ftl");

/**
 * Mock tab strip and navigation controls around a tracker-count-pill, to
 * trigger each of its animations.
 */
class TrackerCountPillPlayground extends LitElement {
  static properties = {
    pillOptions: { type: Object },
    _selected: { state: true },
  };

  constructor() {
    super();
    this._tabs = [
      { host: "news.example.com", count: 12, entryPage: true },
      { host: "shop.example.org", count: 4, entryPage: true },
      { host: "blog.example.net", count: 208, entryPage: false },
      { host: "docs.example.com", count: 0, entryPage: false },
    ];
    this._selected = 0;
  }

  get pill() {
    return this.renderRoot.querySelector("tracker-count-pill");
  }

  firstUpdated() {
    this.pill.navigate(this._tabs[0]);
  }

  selectTab(index) {
    this._selected = index;
    this.pill.switchTab(this._tabs[index]);
  }

  navigate({ sameSite }) {
    let tab = this._tabs[this._selected];
    tab.entryPage = !sameSite;
    tab.count += Math.ceil(Math.random() * 5);
    this.pill.navigate(tab);
  }

  render() {
    return html`
      <div class="tabs">
        ${this._tabs.map(
          (tab, i) => html`
            <moz-button
              type=${i == this._selected ? "primary" : "default"}
              .ariaPressed=${String(i == this._selected)}
              @click=${() => this.selectTab(i)}
              >${tab.host}</moz-button
            >
          `
        )}
      </div>
      <tracker-count-pill
        .duration=${this.pillOptions.duration}
        .easing=${this.pillOptions.easing}
        .initialDelay=${this.pillOptions.initialDelay}
        .longformPresence=${this.pillOptions.longformPresence}
      ></tracker-count-pill>
      <div class="actions">
        <moz-button @click=${() => this.navigate({ sameSite: true })}
          >Navigate same site</moz-button
        >
        <moz-button @click=${() => this.navigate({ sameSite: false })}
          >Navigate to new site</moz-button
        >
        <moz-button @click=${() => this.pill.collapseToShortform()}
          >Collapse to shortform</moz-button
        >
      </div>
      <style>
        :host {
          display: flex;
          flex-direction: column;
          gap: var(--space-medium);
        }
        .tabs,
        .actions {
          display: flex;
          gap: var(--space-small);
        }
      </style>
    `;
  }
}
customElements.define(
  "tracker-count-pill-playground",
  TrackerCountPillPlayground
);

export const TrackerCountPill = options => html`
  <tracker-count-pill-playground
    .pillOptions=${options}
  ></tracker-count-pill-playground>
`;
