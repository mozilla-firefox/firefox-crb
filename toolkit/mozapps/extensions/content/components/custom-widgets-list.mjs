/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { html, repeat } from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
import {
  AddonManagerListenerHandler,
  GENERATED_WIDGET_TYPE,
} from "../aboutaddons-utils.mjs";
import { gViewController } from "../view-controller.mjs";

const { AddonManager } = ChromeUtils.importESModule(
  "resource://gre/modules/AddonManager.sys.mjs"
);

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  ExtensionCommon: "resource://gre/modules/ExtensionCommon.sys.mjs",
  WidgetManager: "moz-src:///toolkit/components/widgets/WidgetManager.sys.mjs",
});

/**
 * Finds where a custom widget is shown.
 *
 * @param {string} widgetId The widget's id in WidgetManager, which is also
 *   the add-on id.
 * @returns {"homepage"|"sidebar"|null} Null when no widget is registered.
 */
export function getWidgetLocation(widgetId) {
  const widget = lazy.WidgetManager.getWidgetByID(widgetId);
  if (!widget) {
    return null;
  }
  return widget.enabled ? "homepage" : "sidebar";
}

const STATUS_L10N_IDS = {
  homepage: "custom-widgets-row-homepage",
  sidebar: "custom-widgets-row-sidebar",
  none: "custom-widgets-row-updated",
};

/**
 * Orders custom widgets by name, then by id so widgets with the same name
 * keep a stable order.
 *
 * @param {AddonWrapper} a
 * @param {AddonWrapper} b
 * @returns {number}
 */
function compareWidgets(a, b) {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/**
 * Asks to delete a custom widget and uninstalls it when confirmed. Generated
 * widgets ignore uninstall()'s allowUndo, so the widget is removed at once
 * rather than left pending.
 *
 * @param {AddonWrapper} addon
 * @returns {Promise<boolean>} Whether the user confirmed.
 * @throws {Error} When the widget can't be uninstalled.
 */
export async function deleteCustomWidget(addon) {
  let { BrowserAddonUI } = window.windowRoot.window;
  const { remove } = await BrowserAddonUI.promptRemoveExtension(addon);
  if (remove) {
    await addon.uninstall();
  }
  return remove;
}

class CustomWidgetsList extends MozLitElement {
  static properties = {
    addons: { state: true },
  };

  // Set when a widget is installed or removed while load() is fetching.
  #changed = false;

  constructor() {
    super();
    this.addons = [];
  }

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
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
    if (this.addons.some(addon => addon.id == widgetId)) {
      this.requestUpdate();
    }
  };

  // Called for updates too, which replace the add-on with the same id.
  onInstalled(addon) {
    if (addon.type == GENERATED_WIDGET_TYPE) {
      this.#changed = true;
      this.addons = [...this.addons.filter(a => a.id != addon.id), addon].sort(
        compareWidgets
      );
    }
  }

  onUninstalled(addon) {
    if (addon.type == GENERATED_WIDGET_TYPE) {
      this.#changed = true;
    }
    this.addons = this.addons.filter(a => a.id != addon.id);
  }

  /**
   * Moves focus after a widget is removed: to the name of the widget that
   * followed it, else to the name of the last widget, else to "Create a
   * widget" when the list is empty.
   *
   * @param {{id: string, name: string}} removed
   * @returns {Promise<void>}
   */
  async focusAfterRemoval(removed) {
    await this.updateComplete;
    const names = this.querySelectorAll(".custom-widget-name");
    const next = this.addons.findIndex(w => compareWidgets(removed, w) < 0);
    (
      names[next] ??
      names[names.length - 1] ??
      this.querySelector("#custom-widgets-create")
    )?.focus();
  }

  #onRowClick(e) {
    if (e.target.closest("moz-button, panel-list")) {
      return;
    }
    e.preventDefault();
    gViewController.loadView(`detail/${e.currentTarget.dataset.addonId}`);
  }

  async #onMenuClick(e, addon) {
    const action = e.target.getAttribute("action");
    if (action == "manage") {
      // The menu refocuses its button as it hides, so open the sidebar
      // after that.
      e.currentTarget.addEventListener(
        "hidden",
        () =>
          window.windowRoot.window.BrowserAddonUI.showCustomWidget(addon.id),
        { once: true }
      );
    } else if (action == "delete") {
      const button = e.currentTarget
        .closest(".custom-widget-row")
        .querySelector(".custom-widget-menu-button");
      if (!(await deleteCustomWidget(addon)) && button.isConnected) {
        // The window-modal dialog doesn't return focus to its opener.
        button.focus();
      } else {
        await this.focusAfterRemoval(addon);
      }
    }
  }

  /**
   * Fetches the custom widgets and sorts them for rendering.
   *
   * @returns {Promise<void>}
   */
  async load() {
    // The view connects this element only after the fetch, and the fetch can
    // outlast a change made meanwhile, so listen first and fetch again if a
    // widget was installed or removed before the fetch ended.
    AddonManagerListenerHandler.addListener(this);
    let addons;
    do {
      this.#changed = false;
      addons = await AddonManager.getAddonsByTypes([GENERATED_WIDGET_TYPE]);
    } while (this.#changed);
    this.addons = addons.sort(compareWidgets);
  }

  render() {
    if (!this.addons.length) {
      return html`<addons-promo
        id="custom-widgets-promo"
        data-l10n-id="custom-widgets-empty-promo"
        imageAlignment="end"
        .imageSrc=${
          // eslint-disable-next-line mozilla/no-browser-refs-in-toolkit
          "chrome://browser/content/widgets/kit-sparkle-ai.svg"
        }
      >
        <moz-button
          id="custom-widgets-create"
          slot="actions"
          type="primary"
          size="large"
          data-l10n-id="custom-widgets-create-button"
          iconsrc="chrome://mozapps/skin/extensions/sparkles-16.svg"
          @click=${() =>
            window.windowRoot.window.SidebarController.show(
              "viewWidgetsSidebar"
            )}
        ></moz-button>
      </addons-promo>`;
    }
    return html`<ul class="custom-widgets-list">
      ${repeat(
        this.addons,
        addon => addon.id,
        addon => {
          const domId = lazy.ExtensionCommon.makeWidgetId(addon.id);
          const menuId = `custom-widget-menu-${domId}`;
          const statusId = `custom-widget-status-${domId}`;
          return html`<li
            class="custom-widget-row"
            data-addon-id=${addon.id}
            @click=${this.#onRowClick}
          >
            <a
              class="custom-widget-name addon-name-link"
              dir="auto"
              href=${`addons://detail/${addon.id}`}
              aria-describedby=${statusId}
              >${addon.name}</a
            >
            <span
              id=${statusId}
              class="custom-widget-status"
              data-l10n-id=${STATUS_L10N_IDS[
                getWidgetLocation(addon.id) ?? "none"
              ]}
              data-l10n-args=${JSON.stringify({
                date: addon.updateDate.getTime(),
              })}
            ></span>
            <moz-button
              class="custom-widget-menu-button"
              type="ghost"
              iconsrc="chrome://global/skin/icons/more.svg"
              .menuId=${menuId}
              data-l10n-id="custom-widgets-menu-button"
              data-l10n-args=${JSON.stringify({ name: addon.name })}
            ></moz-button>
            <panel-list id=${menuId} @click=${e => this.#onMenuClick(e, addon)}>
              <panel-item
                action="manage"
                data-l10n-id="manage-addon-button"
              ></panel-item>
              <panel-item
                action="delete"
                data-l10n-id="custom-widgets-menu-delete"
              ></panel-item>
            </panel-list>
          </li>`;
        }
      )}
    </ul>`;
  }
}
customElements.define("custom-widgets-list", CustomWidgetsList);
