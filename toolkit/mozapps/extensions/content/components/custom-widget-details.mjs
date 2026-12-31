/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  classMap,
  html,
  nothing,
} from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
import {
  AddonManagerListenerHandler,
  GENERATED_WIDGET_TYPE,
  isTallerThanCollapsedDescription,
} from "../aboutaddons-utils.mjs";
import { gViewController } from "../view-controller.mjs";
import {
  deleteCustomWidget,
  getWidgetLocation,
} from "./custom-widgets-list.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  WidgetManager: "moz-src:///toolkit/components/widgets/WidgetManager.sys.mjs",
});

const LOCATION_L10N_IDS = {
  homepage: "custom-widgets-details-location-homepage",
  sidebar: "custom-widgets-details-location-sidebar",
};

class CustomWidgetDetails extends MozLitElement {
  static properties = {
    addon: { type: Object },
    // Undefined while the prompt fits and needs no Show more button.
    promptCollapsed: { state: true },
  };

  /**
   * Resolves once the list has loaded after this widget was removed.
   *
   * @type {Promise<void>|undefined}
   */
  listLoaded;

  #viewId;

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    this.#viewId = gViewController.currentViewId;
    document.querySelector("categories-box").selectType(GENERATED_WIDGET_TYPE);
    AddonManagerListenerHandler.addListener(this);
    lazy.WidgetManager.on("change", this.#onWidgetChange);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    AddonManagerListenerHandler.removeListener(this);
    lazy.WidgetManager.off("change", this.#onWidgetChange);
  }

  /**
   * @param {string} eventName
   * @param {string} widgetId The widget's id in WidgetManager, which is also
   *   the add-on id.
   */
  #onWidgetChange = (eventName, widgetId) => {
    if (widgetId == this.addon.id) {
      this.requestUpdate();
    }
  };

  // Called for updates too, which replace the add-on with the same id.
  onInstalled(addon) {
    if (addon.id == this.addon.id) {
      this.addon = addon;
    }
  }

  onUninstalled(addon) {
    if (
      addon.id == this.addon.id &&
      gViewController.currentViewId == this.#viewId
    ) {
      this.listLoaded = gViewController.loadView("list/generatedwidget");
    }
  }

  willUpdate(changed) {
    if (changed.has("addon")) {
      this.promptCollapsed = undefined;
    }
  }

  updated(changed) {
    if (changed.has("addon")) {
      requestAnimationFrame(() => {
        if (
          isTallerThanCollapsedDescription(
            this.querySelector(".addon-detail-description")
          )
        ) {
          this.promptCollapsed = true;
        }
      });
    }
  }

  #togglePrompt() {
    this.promptCollapsed = !this.promptCollapsed;
  }

  async #delete() {
    const { addon } = this;
    if (!(await deleteCustomWidget(addon)) && this.isConnected) {
      // The window-modal dialog doesn't return focus to its opener.
      this.querySelector(".custom-widget-delete").focus();
    } else {
      await this.listLoaded;
      await document
        .querySelector("custom-widgets-list")
        ?.focusAfterRemoval(addon);
    }
  }

  render() {
    const { addon } = this;
    const location = getWidgetLocation(addon.id);
    return html`<moz-card>
      <h1
        class="custom-widget-details-name heading-medium"
        dir="auto"
        .textContent=${addon.name}
      ></h1>
      <p data-l10n-id="custom-widgets-details-prompt-label"></p>
      <div
        class=${classMap({
          "addon-detail-description-wrapper": true,
          "addon-detail-description-collapse": !!this.promptCollapsed,
        })}
      >
        <div
          class="addon-detail-description"
          dir="auto"
          .textContent=${addon.description}
        ></div>
        ${this.promptCollapsed === undefined
          ? nothing
          : html`<moz-button
              type="ghost"
              data-l10n-id=${this.promptCollapsed
                ? "addon-detail-description-expand"
                : "addon-detail-description-collapse"}
              .ariaExpanded=${String(!this.promptCollapsed)}
              @click=${this.#togglePrompt}
            ></moz-button>`}
      </div>
      <moz-box-group>
        <moz-box-item data-l10n-id="custom-widgets-details-created">
          <span
            slot="actions"
            data-l10n-id="custom-widgets-details-date"
            data-l10n-args=${JSON.stringify({
              date: addon.installDate.getTime(),
            })}
          ></span>
        </moz-box-item>
        <moz-box-item data-l10n-id="custom-widgets-details-updated">
          <span
            slot="actions"
            data-l10n-id="custom-widgets-details-date"
            data-l10n-args=${JSON.stringify({
              date: addon.updateDate.getTime(),
            })}
          ></span>
        </moz-box-item>
        ${location
          ? html`<moz-box-item data-l10n-id="custom-widgets-details-location">
              <span
                slot="actions"
                data-l10n-id=${LOCATION_L10N_IDS[location]}
              ></span>
            </moz-box-item>`
          : nothing}
      </moz-box-group>
      <moz-button
        class="custom-widget-delete"
        type="destructive"
        iconsrc="chrome://global/skin/icons/delete.svg"
        data-l10n-id="custom-widgets-details-delete"
        @click=${this.#delete}
      ></moz-button>
    </moz-card>`;
  }
}
customElements.define("custom-widget-details", CustomWidgetDetails);
