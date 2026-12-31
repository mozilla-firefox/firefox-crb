/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  html,
  ifDefined,
  nothing,
  render,
  repeat,
} from "chrome://global/content/vendor/lit.all.mjs";
import { SidebarPage } from "chrome://browser/content/sidebar/sidebar-page.mjs";
import {
  COMPOSER_ERROR_L10N_IDS,
  SUBMIT_ICON,
} from "chrome://browser/content/widgets/widget-composer.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/widgets/moz-widget.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/widgets/widget-error-message.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/widgets/widget-placeholder.mjs";

const CUSTOM_WIDGETS_SUPPORT_PAGE = "firefox-custom-widgets";
const CUSTOM_WIDGETS_FEEDBACK_URL =
  "https://connect.mozilla.org/t5/discussions/build-your-own-widgets-in-firefox-labs/td-p/151178";

const DELETE_DIALOG_URL =
  "chrome://browser/content/widgets/delete-widget-dialog.xhtml";

const { GENERATION_ERRORS } = ChromeUtils.importESModule(
  "moz-src:///browser/components/widgets/WidgetGenerator.sys.mjs"
);

const FOOTER_ERRORS = new Set([
  GENERATION_ERRORS.AUTH,
  GENERATION_ERRORS.BLOCKED,
]);

const FOOTER_MESSAGES = new Set(["sign-in", "blocked"]);

const SIZE_L10N_IDS = {
  medium: "widget-studio-card-menu-size-medium",
  large: "widget-studio-card-menu-size-large",
};

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AuthenticationController:
    "moz-src:///browser/components/widgets/AuthenticationController.sys.mjs",
  E10SUtils: "resource://gre/modules/E10SUtils.sys.mjs",
  WidgetsController:
    "moz-src:///browser/components/widgets/WidgetsController.sys.mjs",
});

const weekdayFormat = new Services.intl.DateTimeFormat(undefined, {
  weekday: "narrow",
  timeZone: "UTC",
});
const numberFormat = new Services.intl.NumberFormat();

// 6 September 2026 is a Sunday, the first column of the calendar.
const CALENDAR_WEEKDAYS = Array.from({ length: 7 }, (_, i) =>
  weekdayFormat.format(Date.UTC(2026, 8, 6 + i))
);
const CALENDAR_DAYS = Array.from({ length: 30 }, (_, i) => i + 1);

function calendarDayState(day) {
  if (day >= 20 && day <= 23) {
    return "done";
  }
  if (day == 24) {
    return "today";
  }
  return day > 24 ? "upcoming" : "";
}

/**
 * The widgets sidebar panel.
 */
export class SidebarWidgetStudio extends SidebarPage {
  static properties = {
    composing: { type: Boolean, state: true },
    editing: { type: Object, state: true },
    focusedWidgetId: { type: String, state: true },
  };

  static shadowRootOptions = {
    ...SidebarPage.shadowRootOptions,
    delegatesFocus: true,
  };

  static queries = {
    blockedSettingsButton: "#blocked-settings-button",
    composeButton: "#compose-button",
    composer: "widget-composer",
    footerMessageButton: ".footer-message > .footer-message-button",
    footerMessageText: ".footer-message > .footer-message-text",
    homepageEmptyState: '.empty-state[data-group="homepage"]',
    placeholder: "widget-placeholder",
    sidebarEmptyState: '.empty-state[data-group="sidebar"]',
    signInButton: "#sign-in-button",
  };

  // The more button and its menu live in the shared sidebar header, not in
  // this page's shadow root, and are undefined while the page is disconnected.
  menuButton;
  menu;

  authentication = new lazy.AuthenticationController(this);
  widgets = new lazy.WidgetsController(this);

  #hadFocus = false;
  /**
   * @type {?Element} The focused composer, compose button or placeholder that
   *   a footer message is about to hide.
   */
  #focusLeavesForFooter = null;
  /**
   * @type {?string|undefined} The footer message that hid the composer at the
   *   last update, null for none, or undefined before the first update with a
   *   known sign-in status.
   */
  #shownFooterMessage = undefined;
  /** @type {?string} The footer message announced since it last appeared. */
  #announcedFooterMessage = null;
  #movingFocus = 0;
  #focusNewPlaceholder = false;
  #focusWhenStatusKnown = false;
  /** @type {?string} The group this window last opened for the placeholder. */
  #placeholderGroup = null;
  #placeholderFailed = false;
  /** @type {?Promise<?string>} */
  #creation = null;
  /** @type {?{prompt: string, error: string, widgetId: ?string}} */
  #seenFailure = null;
  /** @type {?{prompt: string, error: string, widgetId: ?string}} */
  #filledFailure = null;
  /** @type {?{prompt: string, widgetId: ?string}} */
  #pendingPrompt = null;
  /** @type {?boolean} The sign-in status of the last update. */
  #wasAuthenticated = null;

  constructor() {
    super();
    this.composing = true;
    this.editing = null;
    this.focusedWidgetId = null;
  }

  connectedCallback() {
    super.connectedCallback();
    this.composing = !this.widgets.generating && !this.#placeholderFailure;
    this.#mountHeaderMenu();
    this.addSidebarFocusedListeners();
    this.addEventListener("focusin", this.#onFocusIn);
    this.addEventListener("focusout", this.#onFocusOut);
  }

  firstUpdated(changes) {
    super.firstUpdated(changes);
    // Scrolling focused elements into view ignores the sticky footer, so
    // reserve its height, which changes with the composer.
    new ResizeObserver(([entry]) =>
      this.style.setProperty(
        "--footer-block-size",
        `${entry.borderBoxSize[0].blockSize}px`
      )
    ).observe(this.renderRoot.querySelector(".footer"));
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.#unmountHeaderMenu();
    this.removeSidebarFocusedListeners();
    this.removeEventListener("focusin", this.#onFocusIn);
    this.removeEventListener("focusout", this.#onFocusOut);
  }

  #onFocusIn = event => {
    this.focusedWidgetId =
      event.target.closest("[widget-id]")?.getAttribute("widget-id") ?? null;
  };

  #onFocusOut = event => {
    if (!event.relatedTarget) {
      this.focusedWidgetId = null;
    }
  };

  #cardFor(widget) {
    return this.querySelector(
      `moz-widget[widget-id="${CSS.escape(widget.id)}"]`
    );
  }

  #groupCard(group) {
    return this.renderRoot.querySelector(
      `.widget-group[data-group="${group}"]`
    );
  }

  async #openGroup(group) {
    let card = this.#groupCard(group);
    if (!card) {
      return;
    }
    card.expanded = true;
    await card.updateComplete;
  }

  #onGroupToggle(event) {
    let { group } = event.currentTarget.dataset;
    let { expanded } = event.currentTarget;
    let groups = this.widgets.expandedGroups;
    if (groups.includes(group) == expanded) {
      return;
    }
    this.widgets.expandedGroups = expanded
      ? [...groups, group]
      : groups.filter(other => other != group);
  }

  // Focus stays in the group the widget leaves, on the widget that takes its
  // place, so moving several widgets in a row doesn't jump between groups.
  async #moveWidget(widget, group) {
    this.#movingFocus++;
    try {
      let source = group == "homepage" ? "sidebar" : "homepage";
      let list = this.#groupWidgets(source);
      let index = list.findIndex(({ id }) => id == widget.id);
      let next = list[index + 1] ?? list[index - 1];
      widget.enabled = group == "homepage";
      if (widget.enabled) {
        Glean.customWidgets.moveToNewtab.record();
      } else {
        Glean.customWidgets.moveToSidebar.record();
      }
      await this.updateComplete;
      if (!next || !(await this.#focusWidget(next.id))) {
        let card = this.#groupCard(source);
        await card.updateComplete;
        card.summaryEl.focus();
      }
    } finally {
      this.#movingFocus--;
    }
  }

  async #deleteWidget(widget) {
    let params = { name: widget.name, accepted: false };
    await this.topWindow.gDialogBox.open(DELETE_DIALOG_URL, params);
    if (!params.accepted) {
      return;
    }
    if (this.widgets.widgetId == widget.id) {
      this.widgets.cancel();
    }
    await this.widgets.delete(widget.id);
    await this.updateComplete;
    this.handleSidebarFocusedEvent();
  }

  #changeSize(widget, size) {
    widget.size = size;
    Glean.customWidgets.changeSize.record({ size });
  }

  #moveMenuItemTemplate(widget) {
    if (widget.enabled) {
      return html`<panel-item
        no-icon
        data-l10n-id="widget-studio-card-menu-move-to-sidebar"
        @click=${() => this.#moveWidget(widget, "sidebar")}
      ></panel-item>`;
    }
    return html`<panel-item
      no-icon
      data-l10n-id="widget-studio-card-menu-move-to-homepage"
      @click=${() => this.#moveWidget(widget, "homepage")}
    ></panel-item>`;
  }

  #editMenuItemTemplate(widget) {
    if (!this.authentication.authenticated) {
      return nothing;
    }
    return html`<panel-item
      no-icon
      data-l10n-id="widget-studio-card-menu-edit"
      ?disabled=${this.#editBlocked}
      @click=${() => this.#editWidget(widget)}
    ></panel-item>`;
  }

  #sizeMenuTemplate(widget) {
    if (widget.sizes.length < 2) {
      return nothing;
    }
    // panel-item copies slotted text into its label, so leave no whitespace
    // around the span.
    return html`<panel-item submenu no-icon aria-haspopup="menu"
      ><span data-l10n-id="widget-studio-card-menu-change-size"></span
      ><panel-list slot="submenu">
        ${widget.sizes.map(
          size =>
            html`<panel-item
              type="checkbox"
              data-l10n-id=${SIZE_L10N_IDS[size]}
              .checked=${size == widget.size}
              @click=${() => this.#changeSize(widget, size)}
            ></panel-item>`
        )}
      </panel-list></panel-item
    >`;
  }

  #cardMenuTemplate(widget) {
    return html`<panel-list slot="menu">
      ${this.#editMenuItemTemplate(widget)}
      ${this.#moveMenuItemTemplate(widget)}
      <hr />
      ${this.#sizeMenuTemplate(widget)}
      <panel-item
        no-icon
        data-l10n-id="widget-studio-card-menu-delete"
        @click=${() => this.#deleteWidget(widget)}
      ></panel-item>
    </panel-list>`;
  }

  #showsActions(widget) {
    return widget.id == this.focusedWidgetId;
  }

  #cardActionsTemplate(widget) {
    if (!this.#showsActions(widget)) {
      return nothing;
    }
    // Clicks focus this wrapper which keeps the buttons shown.
    return html`<div
      class="card-actions"
      slot=${"widget-" + widget.id}
      tabindex="-1"
      widget-id=${widget.id}
    >
      ${widget.enabled
        ? html`<moz-button
            class="move-to-sidebar-button"
            data-l10n-id="widget-studio-move-to-sidebar-button"
            data-l10n-args=${JSON.stringify({ name: widget.name })}
            @click=${() => this.#moveWidget(widget, "sidebar")}
          ></moz-button>`
        : html`<moz-button
            class="add-to-homepage-button"
            type="primary"
            iconsrc="chrome://global/skin/icons/plus.svg"
            data-l10n-id="widget-studio-move-to-homepage-button"
            data-l10n-args=${JSON.stringify({ name: widget.name })}
            @click=${() => this.#moveWidget(widget, "homepage")}
          ></moz-button>`}
      ${this.#editButtonTemplate(widget)}
    </div>`;
  }

  #editButtonTemplate(widget) {
    if (!this.authentication.authenticated) {
      return nothing;
    }
    return html`<moz-button
      class="edit-widget-button"
      type="muted"
      iconsrc="chrome://global/skin/icons/edit-outline.svg"
      data-l10n-id="widget-studio-edit-widget-button"
      data-l10n-args=${JSON.stringify({ name: widget.name })}
      ?disabled=${this.#editBlocked}
      @click=${() => this.#editWidget(widget)}
    ></moz-button>`;
  }

  get #focusTarget() {
    let { placeholder } = this;
    if (placeholder && !placeholder.checkVisibility()) {
      placeholder = placeholder.closest(".widget-group")?.summaryEl;
    }
    let shown = element => (element?.checkVisibility() ? element : null);
    return (
      shown(this.composer) ??
      placeholder ??
      shown(this.composeButton) ??
      this.footerMessageButton ??
      this.signInButton
    );
  }

  async handleSidebarFocusedEvent() {
    if (this.authentication.isStatusPending) {
      this.#focusWhenStatusKnown = true;
      return;
    }
    let target = this.#focusTarget;
    // moz-button ignores focus() until it has rendered.
    await target?.updateComplete;
    target?.focus();
  }

  willUpdate(changes) {
    super.willUpdate(changes);
    this.#hadFocus = this.#focusIsInside();
    let active = this.ownerDocument.hasFocus() && this.renderRoot.activeElement;
    this.#focusLeavesForFooter =
      active &&
      this.authentication.authenticated &&
      FOOTER_MESSAGES.has(this.#footerState) &&
      !this.#shownFooterMessage &&
      [this.composer, this.composeButton, this.placeholder].includes(active)
        ? active
        : null;
    this.#showComposerFailure();
    let spot = this.#placeholderSpot;
    let failed = !!this.#placeholderFailure;
    if (!spot) {
      this.#placeholderGroup = null;
      this.#placeholderFailed = false;
    } else if (
      !spot.reinstalling &&
      (spot.group != this.#placeholderGroup ||
        failed != this.#placeholderFailed)
    ) {
      // A group folded during creation stays folded until the placeholder
      // moves to another group or fails.
      let groups = this.widgets.expandedGroups;
      if (!groups.includes(spot.group)) {
        this.widgets.expandedGroups = [...groups, spot.group];
      }
      this.#placeholderGroup = spot.group;
      this.#placeholderFailed = failed;
    }
    if (
      this.editing &&
      (this.authentication.authenticated === false ||
        !this.widgets.all.some(({ id }) => id == this.editing.id))
    ) {
      this.editing = null;
    }
    let { authenticated } = this.authentication;
    let failure = this.#footerFailure;
    if (
      failure &&
      authenticated === true &&
      (this.#wasAuthenticated === false ||
        (failure.error == GENERATION_ERRORS.AUTH &&
          lazy.WidgetsController.lastFailure.signedInSince))
    ) {
      this.#restoreFooterFailure(failure);
    }
    this.#wasAuthenticated = authenticated;
  }

  /**
   * Saves the failed prompt for the composer once per failure, unless it has a
   * draft.
   */
  #showComposerFailure() {
    let failure = this.widgets.failed;
    if (failure == this.#seenFailure) {
      return;
    }
    this.#seenFailure = failure;
    if ((!this.#composerFailure && !this.#footerFailure) || this.#hasDraft) {
      return;
    }
    this.#filledFailure = failure;
    this.#refillComposer(failure);
  }

  #refillComposer(failure) {
    let widget = this.widgets.all.find(({ id }) => id == failure.widgetId);
    this.editing = widget ? { id: widget.id, name: widget.name } : null;
    this.composing = true;
    this.#pendingPrompt = failure;
  }

  /**
   * After sign-in, restores a footer failure's prompt unless a draft exists,
   * and dismisses an AUTH failure. A BLOCKED failure is dismissed once
   * unblocked.
   *
   * @param {{prompt: string, error: string, widgetId: ?string}} failure
   */
  #restoreFooterFailure(failure) {
    if (!this.#hasDraft) {
      this.#filledFailure = failure;
      this.#refillComposer(failure);
    }
    if (failure.error == GENERATION_ERRORS.AUTH) {
      this.widgets.dismiss();
    }
  }

  async #signIn() {
    let failure = this.widgets.failed;
    if (
      (await this.authentication.signIn()) &&
      this.authentication.authenticated === true &&
      this.widgets.failed === failure &&
      failure?.error == GENERATION_ERRORS.AUTH
    ) {
      this.#restoreFooterFailure(failure);
    }
  }

  /**
   * Fills the reopened composer with the failed prompt and announces its
   * error when focus stays outside the composer. A focused text field reads
   * the error from its description.
   */
  #fillPendingPrompt() {
    let { composer } = this;
    if (!this.#pendingPrompt || !composer) {
      return;
    }
    let request = this.#pendingPrompt;
    this.#pendingPrompt = null;
    composer.value = request.prompt;
    composer.edited = true;
    if (!this.#hadFocus || this.#focusIsInside()) {
      composer.announceError();
    }
  }

  /**
   * Dismisses a footer failure after its message goes away and the composer
   * shows the prompt it filled, so a sidebar opened later doesn't fill it again.
   */
  #dismissRestoredFooterFailure() {
    let failure = this.#footerFailure;
    if (
      failure &&
      failure == this.#filledFailure &&
      this.#footerState == "composer"
    ) {
      this.widgets.dismiss();
    }
  }

  update(changes) {
    super.update(changes);
    // Browsers in the light DOM can open pickers and keep their content
    // when moved with moveBefore().
    let slotted = this.renderSlotted();
    render(slotted, this, { host: this });
  }

  #focusIsInside() {
    let { activeElement } = this.ownerDocument;
    return (
      this.ownerDocument.hasFocus() &&
      this.contains(activeElement) &&
      activeElement.checkVisibility()
    );
  }

  get #finishedCreation() {
    if (this.widgets.generating) {
      return null;
    }
    return this.#creation;
  }

  async updated() {
    this.#fillPendingPrompt();
    this.#dismissRestoredFooterFailure();
    this.#announceFooterChange();
    let leaving = this.#focusLeavesForFooter;
    if (leaving && !leaving.checkVisibility()) {
      await this.#focusFooterMessageButton();
      return;
    }
    if (this.#focusWhenStatusKnown && !this.authentication.isStatusPending) {
      this.#focusWhenStatusKnown = false;
      await this.handleSidebarFocusedEvent();
      return;
    }
    let creation = this.#finishedCreation;
    if (this.#focusNewPlaceholder) {
      this.#focusNewPlaceholder = false;
      let { placeholder } = this;
      if (!placeholder) {
        return;
      }
      await placeholder.closest(".widget-group").updateComplete;
      await placeholder.updateComplete;
      placeholder.focus();
    } else if (this.#hadFocus && !this.#movingFocus) {
      await Promise.all(
        [
          ...this.querySelectorAll("moz-widget"),
          ...this.renderRoot.querySelectorAll(".widget-group"),
        ].map(card => card.updateComplete)
      );
      if (this.#focusIsInside()) {
        return;
      }
      let widgetId = await creation;
      if (widgetId && (await this.#focusWidget(widgetId))) {
        return;
      }
      this.handleSidebarFocusedEvent();
    }
  }

  async #focusWidget(widgetId) {
    let card = this.#cardFor({ id: widgetId });
    await card?.updateComplete;
    if (!card?.frame || !card.checkVisibility()) {
      return false;
    }
    card.frame.focus();
    return true;
  }

  #mountHeaderMenu() {
    if (this.menuButton) {
      return;
    }

    let doc = this.topWindow.document;
    this.menu = doc.createElement("panel-list");
    this.menu.id = "widget-studio-menu";
    this.menu.slot = "actions";

    let shareFeedback = doc.createElement("panel-item");
    shareFeedback.setAttribute("no-icon", "");
    doc.l10n.setAttributes(shareFeedback, "widget-studio-menu-share-feedback");
    shareFeedback.addEventListener("click", () => {
      Glean.customWidgets.menuClick.record({ item: "share_feedback" });
      this.#openUrl(CUSTOM_WIDGETS_FEEDBACK_URL);
    });

    let about = doc.createElement("panel-item");
    about.setAttribute("no-icon", "");
    doc.l10n.setAttributes(about, "widget-studio-menu-about");
    about.addEventListener("click", () => {
      Glean.customWidgets.menuClick.record({ item: "about" });
      this.#openSupportPage();
    });
    this.menu.append(shareFeedback, about);

    this.menuButton = doc.createElement("moz-button");
    this.menuButton.slot = "actions";
    this.menuButton.setAttribute("type", "ghost icon");
    this.menuButton.setAttribute(
      "iconsrc",
      "chrome://global/skin/icons/more.svg"
    );
    this.menuButton.setAttribute("menuid", this.menu.id);
    doc.l10n.setAttributes(this.menuButton, "sidebar-options-menu-button");

    this.sidebarController.panelHeader.append(this.menuButton, this.menu);
  }

  #unmountHeaderMenu() {
    if (!this.menu) {
      return;
    }

    this.menu.hide(null, { force: true });
    this.menuButton.remove();
    this.menu.remove();
    this.menuButton = undefined;
    this.menu = undefined;
  }

  async #openComposer() {
    this.composing = true;
    await this.updateComplete;
    this.composer.focus();
  }

  #closeComposer() {
    this.#dismissComposerFailure();
    this.composing = false;
    this.editing = null;
  }

  #dismissComposerFailure() {
    if (this.#shownComposerFailure) {
      this.widgets.dismiss();
    }
  }

  #create(event) {
    this.composing = false;
    this.editing = null;
    return this.#startCreation(event.detail);
  }

  #retry() {
    return this.#startCreation(this.widgets.failed);
  }

  /**
   * Creates a widget, or updates one, from a request.
   *
   * @param {object} request
   * @param {string} request.prompt - The user's description of the widget.
   * @param {?string} request.widgetId - The id of the widget to update.
   */
  async #startCreation(request) {
    this.#focusNewPlaceholder = true;
    let creation = this.widgets.create(request.prompt, request.widgetId);
    if (request.widgetId == null) {
      creation = creation.then(async id => {
        if (id) {
          await this.#openGroup("sidebar");
        }
        return id;
      });
    }
    this.#creation = creation;
    await this.#creation;
    await this.updateComplete;
    this.#creation = null;
  }

  get #hasDraft() {
    return (
      this.composing && this.composer?.edited && !!this.composer.value.trim()
    );
  }

  async #editWidget(widget) {
    this.#dismissComposerFailure();
    this.editing = { id: widget.id, name: widget.name };
    this.composing = true;
    await this.updateComplete;
    await this.#focusComposerOrFooterMessage();
  }

  async #focusComposerOrFooterMessage() {
    let state = this.#footerState;
    if (state == "composer") {
      this.composer.focus();
    } else if (FOOTER_MESSAGES.has(state)) {
      await this.#focusFooterMessageButton();
    }
  }

  async #focusFooterMessageButton() {
    let button = this.footerMessageButton;
    // moz-button ignores focus() until it has rendered.
    await button.updateComplete;
    button.focus();
  }

  #removeEditedWidget() {
    this.editing = null;
  }

  async #editPrompt(event) {
    let placeholder = event.target;
    let widgetId = this.widgets.failed?.widgetId ?? this.widgets.widgetId;
    let widget = this.widgets.all.find(({ id }) => id == widgetId);
    if (placeholder.error) {
      this.widgets.dismiss();
    } else {
      this.widgets.cancel();
    }
    let draft = this.#hasDraft;
    if (!draft && widget) {
      this.editing = { id: widget.id, name: widget.name };
    }
    this.composing = true;
    await this.updateComplete;
    let { composer } = this;
    if (composer && !draft) {
      composer.value = placeholder.prompt;
      composer.edited = true;
    }
    await this.#focusComposerOrFooterMessage();
  }

  widgetCardTemplate(widget) {
    return html`<moz-widget
        slot=${"widget-" + widget.id}
        widget-id=${widget.id}
        .title=${widget.name}
        data-l10n-id="widget-studio-card-menu-button"
        data-l10n-args=${JSON.stringify({ name: widget.name })}
        remote-type=${lazy.E10SUtils.EXTENSION_REMOTE_TYPE}
        group-id=${ifDefined(
          WebExtensionPolicy.getByID(widget.id)?.browsingContextGroupId
        )}
        src=${widget.src}
        size=${widget.size}
        ?selected=${this.#showsActions(widget)}
        >${this.#cardMenuTemplate(widget)}</moz-widget
      >
      ${this.#cardActionsTemplate(widget)}`;
  }

  /** @type {?string} The id of the widget the placeholder stands in for. */
  get #placeholderWidgetId() {
    return this.#placeholderFailure?.widgetId ?? this.widgets.widgetId;
  }

  get #shownWidgets() {
    let updating = this.#placeholderWidgetId;
    return this.widgets.all.filter(widget => widget.id != updating);
  }

  /**
   * @type {?{group: string, widgetId?: string, reinstalling?: boolean}} The
   *   group the placeholder renders in and the widget it replaces there, or
   *   null when no placeholder shows. Without a widget it ends the group.
   */
  get #placeholderSpot() {
    if (!this.#showsPlaceholder) {
      return null;
    }
    let widgetId = this.#placeholderWidgetId;
    let widget = this.widgets.all.find(({ id }) => id == widgetId);
    // An update unregisters the widget before registering it again, so keep
    // the placeholder in its group until the widget is back.
    if (widgetId && !widget && this.widgets.generating) {
      return { group: this.#placeholderGroup ?? "sidebar", reinstalling: true };
    }
    return widget
      ? { group: widget.enabled ? "homepage" : "sidebar", widgetId: widget.id }
      : { group: "sidebar" };
  }

  #groupWidgets(group) {
    if (group == "sidebar") {
      return this.widgets.all.filter(widget => !widget.enabled);
    }
    let widgets = this.widgets.all.filter(widget => widget.enabled);
    let order = new Map(
      this.widgets.newtabOrder.map((id, index) => [id, index])
    );
    // New Tab adds widgets missing from its order at the start.
    return widgets.sort(
      (a, b) => (order.get(a.id) ?? -1) - (order.get(b.id) ?? -1)
    );
  }

  // Each group orders one slot per widget rather than the cards themselves,
  // because moving a card in the light DOM reloads its frame.
  groupTemplate(group, l10nId) {
    let list = this.#groupWidgets(group);
    let count = list.length;
    let spot = this.#placeholderSpot;
    let here = spot?.group == group;
    return html`<moz-card
      class="widget-group"
      data-group=${group}
      type="accordion"
      .expanded=${this.widgets.expandedGroups.includes(group)}
      @toggle=${this.#onGroupToggle}
      data-l10n-id=${l10nId}
      data-l10n-args=${JSON.stringify({ count })}
    >
      <div class="widget-list">
        ${repeat(
          list,
          w => w.id,
          w =>
            here && w.id == spot.widgetId
              ? this.placeholderTemplate()
              : html`<slot name=${"widget-" + w.id}></slot>`
        )}
        ${here && !spot.widgetId ? this.placeholderTemplate() : nothing}
      </div>
      ${count || (here && this.widgets.generating)
        ? nothing
        : this.emptyStateTemplate(group)}
    </moz-card>`;
  }

  emptyStateTemplate(group) {
    return html`<section class="empty-state" data-group=${group}>
      <img
        src="chrome://browser/content/widgets/kit-sleep-inactive.svg"
        alt=""
      />
      <h2
        data-l10n-id=${group == "homepage"
          ? "widget-studio-empty-title"
          : "widget-studio-sidebar-empty-title"}
      ></h2>
      <p
        data-l10n-id=${group == "homepage"
          ? "widget-studio-empty-description"
          : "widget-studio-sidebar-empty-description"}
      ></p>
    </section>`;
  }

  cardsTemplate() {
    return repeat(
      this.#shownWidgets,
      widget => widget.id,
      widget => this.widgetCardTemplate(widget)
    );
  }

  placeholderTemplate() {
    let widget = { prompt: this.widgets.prompt, error: null };
    if (!this.widgets.generating) {
      widget = this.#placeholderFailure;
    }
    if (!widget) {
      return nothing;
    }
    return html`<widget-placeholder
      .prompt=${widget.prompt}
      .error=${widget.error}
      @WidgetPlaceholder:Edit=${this.#editPrompt}
      @WidgetPlaceholder:Retry=${this.#retry}
    ></widget-placeholder>`;
  }

  #openLearnMore(e) {
    e.preventDefault();
    this.#openUrl(e.currentTarget.href);
  }

  #openUrl(url) {
    this.topWindow.openTrustedLinkIn(url, "tab");
  }

  #openSupportPage() {
    this.#openUrl(
      Services.urlFormatter.formatURLPref("app.support.baseURL") +
        CUSTOM_WIDGETS_SUPPORT_PAGE
    );
  }

  #signInButtonTemplate(className = "") {
    return html`<moz-button
      id="sign-in-button"
      class=${className}
      type="primary"
      data-l10n-id="widget-studio-sign-in-button"
      ?disabled=${this.authentication.pending}
      @click=${this.#signIn}
    ></moz-button>`;
  }

  get #signedOut() {
    return (
      !this.authentication.isStatusPending && !this.authentication.authenticated
    );
  }

  signInTemplate() {
    if (!this.#signedOut || this.widgets.all.length) {
      return nothing;
    }
    return html`<section id="sign-in-prompt">
      <h1 id="sign-in-title" data-l10n-id="widget-studio-sign-in-title"></h1>
      <p
        id="sign-in-description"
        data-l10n-id="widget-studio-sign-in-description"
      ></p>
      <div id="sign-in-actions">
        <a
          id="sign-in-learn-more"
          is="moz-support-link"
          support-page=${CUSTOM_WIDGETS_SUPPORT_PAGE}
          @click=${this.#openLearnMore}
        ></a>
        ${this.#signInButtonTemplate()}
      </div>
      <div id="sign-in-example-prompt" aria-hidden="true">
        <img
          src="chrome://browser/content/aiwindow/assets/new-chat.svg"
          alt=""
        />
        <span data-l10n-id="widget-studio-sign-in-example-prompt"></span>
      </div>
      <div id="sign-in-illustration" aria-hidden="true">
        <svg id="sign-in-frame"><rect /></svg>
        <div id="sign-in-calendar">
          <strong
            data-l10n-id="widget-studio-sign-in-calendar-title"
            data-l10n-args='{"days": 4}'
          ></strong>
          <span data-l10n-id="widget-studio-sign-in-calendar-period"></span>
          <div id="sign-in-calendar-weekdays">
            ${CALENDAR_WEEKDAYS.map(letter => html`<span>${letter}</span>`)}
          </div>
          <div id="sign-in-calendar-days">
            ${CALENDAR_DAYS.map(
              day =>
                html`<span data-state=${calendarDayState(day)}
                  >${numberFormat.format(day)}</span
                >`
            )}
          </div>
        </div>
      </div>
      <img
        id="sign-in-kit"
        src="chrome://browser/content/widgets/kit-sparkle-ai.svg"
        alt=""
      />
    </section>`;
  }

  signInMessageTemplate() {
    return html`<div
      id="sign-in-message"
      class="footer-message"
      role="group"
      aria-labelledby="sign-in-message-text"
    >
      <p
        id="sign-in-message-text"
        class="footer-message-text"
        data-l10n-id="widget-studio-signed-out-message"
      ></p>
      ${this.#signInButtonTemplate("footer-message-button")}
    </div>`;
  }

  /**
   * @type {?{prompt: string, error: string, widgetId: ?string}} The last
   *   failure whose error the composer shows, or null.
   */
  get #composerFailure() {
    let failure = this.widgets.failed;
    return COMPOSER_ERROR_L10N_IDS.has(failure?.error) ? failure : null;
  }

  /**
   * @type {?{prompt: string, error: string, widgetId: ?string}} The last
   *   failure when the placeholder shows its error, or null.
   */
  get #placeholderFailure() {
    let failure = this.widgets.failed;
    if (!failure || this.#composerFailure || this.#footerFailure) {
      return null;
    }
    return failure;
  }

  /**
   * @type {?{prompt: string, error: string, widgetId: ?string}} The last
   *   failure handled by the footer, or null.
   */
  get #footerFailure() {
    let failure = this.widgets.failed;
    return FOOTER_ERRORS.has(failure?.error) ? failure : null;
  }

  /**
   * @type {?{prompt: string, error: string, widgetId: ?string}} The last
   *   failure whose error this sidebar's composer shows with the failed
   *   prompt, or null.
   */
  get #shownComposerFailure() {
    let failure = this.#composerFailure;
    return failure && failure == this.#filledFailure ? failure : null;
  }

  get #showsPlaceholder() {
    return this.widgets.generating || !!this.#placeholderFailure;
  }

  get #showsGroups() {
    return !!this.widgets.all.length || this.authentication.authenticated;
  }

  get #editBlocked() {
    return this.#showsPlaceholder || !!this.editing;
  }

  /**
   * @type {?string} What the footer shows: "composer", "compose-button",
   *   "sign-in", "blocked", or null for nothing. Signed in, the composer or
   *   compose button still renders, hidden, under a message.
   */
  get #footerState() {
    let { authentication, widgets } = this;
    if (authentication.isStatusPending) {
      return null;
    }
    if (!authentication.authenticated) {
      return widgets.all.length ? "sign-in" : null;
    }
    if (widgets.failed?.error == GENERATION_ERRORS.AUTH) {
      return "sign-in";
    }
    if (widgets.blocked) {
      return "blocked";
    }
    if (this.composing) {
      return "composer";
    }
    return this.#placeholderFailure ? null : "compose-button";
  }

  /**
   * Announces a footer message once each time it appears in place of the
   * composer or the placeholder, except on the first update with a known
   * sign-in status. A blocked message is announced only while the sidebar has
   * focus, unless a request from this sidebar failed.
   */
  #announceFooterChange() {
    if (this.authentication.isStatusPending) {
      return;
    }
    let state = this.#footerState;
    let message =
      this.authentication.authenticated && FOOTER_MESSAGES.has(state)
        ? state
        : null;
    let previous = this.#shownFooterMessage;
    this.#shownFooterMessage = message;
    if (!message) {
      this.#announcedFooterMessage = null;
      return;
    }
    if (previous === undefined || message == this.#announcedFooterMessage) {
      return;
    }
    let failedHere = !!this.#creation && !!this.#footerFailure;
    if (
      !failedHere &&
      (message == previous ||
        (message == "blocked" && !this.ownerDocument.hasFocus()))
    ) {
      return;
    }
    this.#announcedFooterMessage = message;
    this.#announceFooter(this.footerMessageText, state);
  }

  async #announceFooter(element, state) {
    await document.l10n.translateElements([element]);
    if (!element.isConnected || state != this.#footerState) {
      return;
    }
    let text = element.text ?? element.textContent;
    if (text) {
      this.ariaNotify(text, { priority: "high" });
    }
  }

  composerTemplate(state) {
    if (!this.authentication.authenticated) {
      return nothing;
    }
    if (this.composing) {
      return html`<widget-composer
        autofocus
        ?hidden=${state != "composer"}
        .widget=${this.editing}
        .error=${this.#shownComposerFailure?.error ?? null}
        .submitDisabled=${this.#showsPlaceholder}
        .hideExamples=${!!this.widgets.all.length}
        @WidgetComposer:ClearError=${this.#dismissComposerFailure}
        @WidgetComposer:Dismiss=${this.#closeComposer}
        @WidgetComposer:RemoveWidget=${this.#removeEditedWidget}
        @WidgetComposer:Submit=${this.#create}
      ></widget-composer>`;
    }
    if (this.#placeholderFailure) {
      return nothing;
    }
    return html`<moz-button
      id="compose-button"
      iconsrc=${SUBMIT_ICON}
      data-l10n-id="widget-studio-compose-button"
      ?hidden=${state != "compose-button"}
      ?disabled=${this.widgets.generating}
      @click=${this.#openComposer}
    ></moz-button>`;
  }

  blockedMessageTemplate() {
    return html`<div
      id="blocked-message"
      class="footer-message"
      role="group"
      aria-labelledby="blocked-message-text"
    >
      <widget-error-message
        id="blocked-message-text"
        class="footer-message-text"
        data-l10n-id="custom-widgets-blocked-message"
      ></widget-error-message>
      <moz-button
        id="blocked-settings-button"
        class="footer-message-button"
        type="primary"
        data-l10n-id="custom-widgets-blocked-settings-button"
        @click=${() => this.topWindow.openPreferences("ai-custom-widgets")}
      ></moz-button>
    </div>`;
  }

  renderSlotted() {
    return html`${this.cardsTemplate()}`;
  }

  render() {
    let state = this.#footerState;
    let message = nothing;
    switch (state) {
      case "sign-in":
        message = this.signInMessageTemplate();
        break;
      case "blocked":
        message = this.blockedMessageTemplate();
        break;
    }
    return html`<link
        rel="stylesheet"
        href="chrome://browser/content/widgets/sidebar-widget-studio.css"
      />
      ${this.signInTemplate()}
      <div class="widgets" ?hidden=${!this.#showsGroups}>
        ${this.#showsGroups
          ? html`${this.groupTemplate("sidebar", "widget-studio-group-sidebar")}
            ${this.groupTemplate("homepage", "widget-studio-group-homepage")}`
          : nothing}
      </div>
      <div class="footer">${this.composerTemplate(state)} ${message}</div>`;
  }
}

customElements.define("sidebar-widget-studio", SidebarWidgetStudio);
