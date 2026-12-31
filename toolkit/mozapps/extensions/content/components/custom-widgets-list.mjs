/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { html, repeat } from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
import { GENERATED_WIDGET_TYPE } from "../aboutaddons-utils.mjs";

const { AddonManager } = ChromeUtils.importESModule(
  "resource://gre/modules/AddonManager.sys.mjs"
);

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

class CustomWidgetsList extends MozLitElement {
  static properties = {
    addons: { state: true },
  };

  constructor() {
    super();
    this.addons = [];
  }

  createRenderRoot() {
    return this;
  }

  /**
   * Fetches the custom widgets and sorts them for rendering.
   *
   * @returns {Promise<void>}
   */
  async load() {
    const addons = await AddonManager.getAddonsByTypes([GENERATED_WIDGET_TYPE]);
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
        addon =>
          html`<li class="custom-widget-row" data-addon-id=${addon.id}>
            <span class="custom-widget-name" dir="auto">${addon.name}</span>
          </li>`
      )}
    </ul>`;
  }
}
customElements.define("custom-widgets-list", CustomWidgetsList);
