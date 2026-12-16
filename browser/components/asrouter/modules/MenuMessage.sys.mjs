/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  AppMenuNotifications: "resource://gre/modules/AppMenuNotifications.sys.mjs",
  ASRouter: "resource:///modules/asrouter/ASRouter.sys.mjs",
  ASRouterTargeting: "resource:///modules/asrouter/ASRouterTargeting.sys.mjs",
  IPProtection:
    "moz-src:///browser/components/ipprotection/IPProtection.sys.mjs",
  PanelMultiView:
    "moz-src:///browser/components/customizableui/PanelMultiView.sys.mjs",
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
  RemoteL10n: "resource:///modules/asrouter/RemoteL10n.sys.mjs",
  SpecialMessageActions:
    "resource://messaging-system/lib/SpecialMessageActions.sys.mjs",
  UIState: "resource://services-sync/UIState.sys.mjs",
  clearTimeout: "resource://gre/modules/Timer.sys.mjs",
  setTimeout: "resource://gre/modules/Timer.sys.mjs",
});

// JSON map of message id to the time, in ms, it was first shown. Used to
// expire messages that set content.expiresAfterSeconds.
const FIRST_SHOWN_PREF =
  "browser.newtabpage.activity-stream.asrouter.menuMessageFirstShown";
// JSON map of source to the id of the message to show again when that menu
// opens, for messages that set content.reshowUntilDismissed.
const ACTIVE_MESSAGES_PREF =
  "browser.newtabpage.activity-stream.asrouter.menuMessageActive";

export const MenuMessage = {
  SOURCES: Object.freeze({
    APP_MENU: "app_menu",
    PXI_MENU: "pxi_menu",
    IPPROTECTION_PANEL: "ipprotection_panel",
  }),

  MESSAGE_TYPES: Object.freeze({
    FXA_CTA: "fxa_cta",
    DEFAULT_CTA: "default_cta",
    IPPROTECTION_PANEL: "ipprotection_panel",
  }),

  MESSAGE_TYPE_ALLOWED_BY_SOURCE: Object.freeze({
    app_menu: new Set(["fxa_cta", "default_cta"]),
    pxi_menu: new Set(["fxa_cta"]),
    ipprotection_panel: new Set(["ipprotection_panel"]),
  }),

  // Names of the <slot>s that ipprotection-content renders messages into.
  IPPROTECTION_PANEL_SLOTS: Object.freeze({
    TOP: "top",
    ABOVE_BANDWIDTH: "above-bandwidth",
    BELOW_BANDWIDTH: "below-bandwidth",
  }),

  // Maps each menu-message element to its message.
  _messages: new WeakMap(),
  // menu-message elements that have already recorded an ASRouter impression.
  _countedImpressions: new WeakSet(),
  // Maps documents to the Set of sources whose menu showed before its message
  // element was added, so the impression is recorded once it's added.
  _awaitingImpressions: new WeakMap(),
  // Maps message ids to their pending expiry timers.
  _expiryTimers: new Map(),
  SHOWING_FXA_MENU_MESSAGE_ATTR: "showing-fxa-menu-message",
  SHOWING_SET_TO_DEFAULT_MENU_MESSAGE_ATTR: "showing-default-cta-menu-message",

  /**
   * @param {MozBrowser} browser
   * @param {object} message
   * @param {object} trigger
   * @param {boolean} force Whether the message was forced from devtools, which
   *   skips the expiry and replacement checks.
   * @param {object} [options]
   * @param {boolean} [options.isRestore] Whether this is the active message
   *   being shown again by restoreMenuMessage.
   */
  async showMenuMessage(
    browser,
    message,
    trigger,
    force,
    { isRestore = false } = {}
  ) {
    if (!browser) {
      return;
    }

    let win = browser.documentGlobal;

    if (!win || lazy.PrivateBrowsingUtils.isWindowPrivate(win)) {
      return;
    }

    let source =
      trigger?.context?.source ||
      this.getOpenSourceForMessageType(win, message.content.messageType) ||
      message.testingTriggerContext;

    // Restrict message types to their allowed sources
    if (
      !this.MESSAGE_TYPE_ALLOWED_BY_SOURCE[source]?.has(
        message.content.messageType
      )
    ) {
      return;
    }

    // The simple layout has no close button, so it needs a primary button.
    if (
      message.content.layout === "simple" &&
      !message.content.primaryActionText
    ) {
      return;
    }

    if (
      !force &&
      (this.expireIfNeeded(message) ||
        !this.canReplaceCurrentMessage(win.document, source, message))
    ) {
      return;
    }

    const options = { force, isRestore };
    switch (source) {
      case this.SOURCES.APP_MENU: {
        await this.showAppMenuMessage(browser, message, force, options);
        break;
      }

      case this.SOURCES.PXI_MENU: {
        await this.showPxiMenuMessage(browser, message, force, options);
        break;
      }

      case this.SOURCES.IPPROTECTION_PANEL: {
        await this.showIPProtectionPanelMessage(browser, message, options);
        break;
      }
    }
  },

  /**
   * @param {Window} win
   * @param {string} messageType
   * @returns {string|undefined} The only source that allows messageType, if
   *   its menu is open in win, else undefined.
   */
  getOpenSourceForMessageType(win, messageType) {
    const sources = Object.entries(this.MESSAGE_TYPE_ALLOWED_BY_SOURCE)
      .filter(([, types]) => types.has(messageType))
      .map(([source]) => source);
    if (sources.length !== 1) {
      return undefined;
    }
    const [source] = sources;
    const isOpen =
      source === this.SOURCES.IPPROTECTION_PANEL
        ? !!lazy.IPProtection.getPanel(win)?.active
        : this.isMenuViewOpen(win.document, source);
    return isOpen ? source : undefined;
  },

  /**
   * Shows the source's active message again, if there is one, then sends the
   * menuOpened trigger. Menus should call this when they open.
   *
   * @param {MozBrowser} browser
   * @param {string} source One of MenuMessage.SOURCES.
   */
  async sendMenuOpenedTrigger(browser, source) {
    if (!lazy.ASRouter.initialized) {
      return;
    }
    await this.restoreMenuMessage(browser, source);
    await lazy.ASRouter.sendTriggerMessage({
      browser,
      id: "menuOpened",
      context: { source },
    });
  },

  /**
   * Whether a message can replace the one currently shown for a source. By
   * default it always can. If the current message sets
   * content.keepUntilHigherPriority, only a message with a higher priority can
   * replace it. A current message that sets keepUntilHigherPriority or
   * reshowUntilDismissed isn't rebuilt when it's triggered again.
   *
   * @param {Document} document
   * @param {string} source
   * @param {object} message
   * @returns {boolean}
   */
  canReplaceCurrentMessage(document, source, message) {
    const current = this._messages.get(
      this.getCurrentMessageElement(document, source)
    );
    if (!current) {
      return true;
    }
    const { keepUntilHigherPriority, reshowUntilDismissed } = current.content;
    if (current.id === message.id) {
      return !keepUntilHigherPriority && !reshowUntilDismissed;
    }
    if (!keepUntilHigherPriority) {
      return true;
    }
    const priority = msg => msg.priority ?? -Infinity;
    return priority(message) > priority(current);
  },

  /**
   * Called once a message element is added to a menu.
   *
   * @param {Element} msgElement
   * @param {object} message
   * @param {string} source
   * @param {object} options
   * @param {boolean} options.force
   * @param {boolean} options.isRestore
   */
  onMessageShown(msgElement, message, source, { force, isRestore }) {
    if (!force) {
      this.trackShownMessage(msgElement, message, source, isRestore);
    }

    const document = msgElement.ownerDocument;
    if (
      this._awaitingImpressions.get(document)?.delete(source) &&
      this.isMenuViewOpen(document, source)
    ) {
      this.recordImpression(document, source);
    }
  },

  trackShownMessage(msgElement, message, source, isRestore) {
    msgElement.addEventListener("MenuMessage:Close", () => {
      this.clearActiveMessage(source, message.id);
    });

    if (isRestore) {
      this._countedImpressions.add(msgElement);
    } else {
      this.setActiveMessage(
        source,
        message.content.reshowUntilDismissed ? message.id : undefined
      );
    }

    const { expiresAfterSeconds } = message.content;
    if (expiresAfterSeconds !== undefined) {
      let firstShown = this.getFirstShown(message.id);
      if (firstShown === undefined) {
        firstShown = Date.now();
        this.setFirstShown(message.id, firstShown);
      }
      this.scheduleExpiry(
        message.id,
        firstShown + expiresAfterSeconds * 1000 - Date.now()
      );
    }
  },

  /**
   * Records an impression for the message shown for a source. Menus call this
   * each time they show a message. If the message element hasn't been added
   * yet, the impression is recorded once it is, if the menu is still open.
   * Messages that set content.countFirstImpressionOnly only record an ASRouter
   * impression the first time they're shown, and not when they're shown again
   * by restoreMenuMessage.
   *
   * @param {Document} document
   * @param {string} source
   */
  recordImpression(document, source) {
    const msgElement = this.getCurrentMessageElement(document, source);
    const message = this._messages.get(msgElement);
    if (!message) {
      let awaiting = this._awaitingImpressions.get(document);
      if (!awaiting) {
        awaiting = new Set();
        this._awaitingImpressions.set(document, awaiting);
      }
      awaiting.add(source);
      return;
    }
    this.recordMenuMessageTelemetry("IMPRESSION", source, message.id);
    if (
      message.content.countFirstImpressionOnly &&
      this._countedImpressions.has(msgElement)
    ) {
      return;
    }
    this._countedImpressions.add(msgElement);
    lazy.ASRouter.addImpression(message);
  },

  /**
   * @param {Document} document
   * @param {string} source
   * @returns {boolean} Whether the App Menu or PXI Menu view is open.
   */
  isMenuViewOpen(document, source) {
    switch (source) {
      case this.SOURCES.APP_MENU:
        return !!document.defaultView.PanelUI?.mainView?.panelMultiView;
      case this.SOURCES.PXI_MENU:
        return !!lazy.PanelMultiView.getViewNode(document, "PanelUI-fxa")
          ?.panelMultiView;
    }
    return false;
  },

  /**
   * @param {Document} document
   * @param {string} source
   * @returns {Element|null} The element menu messages are added to for the
   *   source.
   */
  getMessageContainer(document, source) {
    switch (source) {
      case this.SOURCES.APP_MENU:
        return lazy.PanelMultiView.getViewNode(
          document,
          "appMenu-menu-message"
        );
      case this.SOURCES.PXI_MENU:
        return lazy.PanelMultiView.getViewNode(
          document,
          "PanelUI-fxa-menu-message"
        );
      case this.SOURCES.IPPROTECTION_PANEL:
        return this.getIPProtectionContent(document);
    }
    return null;
  },

  getCurrentMessageElement(document, source) {
    return (
      this.getMessageContainer(document, source)?.querySelector(
        ":scope > menu-message"
      ) ?? null
    );
  },

  hideMenuMessage(browser, source) {
    switch (source) {
      case this.SOURCES.APP_MENU:
        this.hideAppMenuMessage(browser);
        break;
      case this.SOURCES.PXI_MENU:
        this.hidePxiMenuMessage(browser);
        break;
      case this.SOURCES.IPPROTECTION_PANEL:
        this.getCurrentMessageElement(browser.ownerDocument, source)?.remove();
        break;
    }
  },

  /**
   * Whether the message should be suppressed for a signed-in user.
   *  - fxa_cta: suppress when signed in by default, unless
   *    content.allowWhenSignedIn is set to true.
   *  - default_cta: never suppress
   */
  shouldSuppressForSignedIn(message) {
    const type = message?.content?.messageType;
    const isSignedIn =
      lazy.UIState.get().status === lazy.UIState.STATUS_SIGNED_IN;

    // If not signed in, no need to suppress
    if (!isSignedIn) {
      return false;
    }

    //  Suppress fxa_cta messages by default, unless we explicitly allow it.
    if (type === this.MESSAGE_TYPES.FXA_CTA) {
      const allowWhenSignedIn = !!message.content?.allowWhenSignedIn;
      return !allowWhenSignedIn;
    }

    // For any other message, we don't suppress it.
    return false;
  },

  preparePrimaryAction(message, source) {
    const type = message?.content?.messageType;
    const primaryAction = message?.content?.primaryAction;
    if (!primaryAction) {
      return null;
    }
    const action = structuredClone(primaryAction);

    // For fxa_cta messages, depending on the source that showed the
    // message, we'll want to set a particular entrypoint in the data
    // payload in the event that we're  opening up the FxA sign-up page.
    if (type === this.MESSAGE_TYPES.FXA_CTA) {
      action.data = action.data || {};
      action.data.extraParams = action.data.extraParams || {};

      if (source === this.SOURCES.APP_MENU) {
        action.data.entrypoint = "fxa_app_menu";
        action.data.extraParams.utm_content = `${action.data.extraParams.utm_content}-app_menu`;
      } else if (source === this.SOURCES.PXI_MENU) {
        action.data.entrypoint = "fxa_avatar_menu";
        action.data.extraParams.utm_content = `${action.data.extraParams.utm_content}-avatar`;
      }
    }
    return action;
  },

  async showAppMenuMessage(browser, message, force, options = {}) {
    const win = browser.documentGlobal;
    const msgContainer = this.hideAppMenuMessage(browser);
    const type = message?.content?.messageType;

    // This version of the browser only supports the fxa_cta and
    // default_cta versions of this message in the AppMenu.
    // We also don't draw focus away from any existing AppMenuNotifications.
    if (!message || lazy.AppMenuNotifications.activeNotification) {
      return;
    }

    // Respect message type signed-in render rules (fxa_cta suppresses by default)
    if (this.shouldSuppressForSignedIn(message)) {
      return;
    }

    const menuMessageAttribute =
      type === this.MESSAGE_TYPES.DEFAULT_CTA
        ? MenuMessage.SHOWING_SET_TO_DEFAULT_MENU_MESSAGE_ATTR
        : MenuMessage.SHOWING_FXA_MENU_MESSAGE_ATTR;

    win.PanelUI.mainView.setAttribute(menuMessageAttribute, message.id);

    let msgElement = await this.constructMenuMessage(
      win,
      message,
      MenuMessage.SOURCES.APP_MENU
    );

    msgElement.addEventListener("MenuMessage:Close", () => {
      win.PanelUI.mainView.removeAttribute(menuMessageAttribute);
    });

    if (!message.content.keepPanelOpenOnPrimaryAction) {
      msgElement.addEventListener("MenuMessage:PrimaryButton", () => {
        win.PanelUI.hide();
      });
    }

    if (message.content.layout === "simple") {
      msgContainer.style.display = "flex";
      msgElement.style.flex = "1";
    }
    msgContainer.appendChild(msgElement);
    this.onMessageShown(msgElement, message, MenuMessage.SOURCES.APP_MENU, {
      force,
      isRestore: !!options.isRestore,
    });

    if (force) {
      win.PanelUI.show();
    }
  },

  hideAppMenuMessage(browser) {
    const win = browser.documentGlobal;
    const document = browser.ownerDocument;
    const msgContainer = lazy.PanelMultiView.getViewNode(
      document,
      "appMenu-menu-message"
    );
    msgContainer.innerHTML = "";
    win.PanelUI.mainView.removeAttribute(
      MenuMessage.SHOWING_FXA_MENU_MESSAGE_ATTR
    );
    win.PanelUI.mainView.removeAttribute(
      MenuMessage.SHOWING_SET_TO_DEFAULT_MENU_MESSAGE_ATTR
    );

    return msgContainer;
  },

  async showPxiMenuMessage(browser, message, force, options = {}) {
    const win = browser.documentGlobal;
    const { document } = win;
    const msgContainer = this.hidePxiMenuMessage(browser);

    // Respect message type signed-in render rules (fxa_cta suppresses by default)
    if (this.shouldSuppressForSignedIn(message)) {
      return;
    }

    let fxaPanelView = lazy.PanelMultiView.getViewNode(document, "PanelUI-fxa");
    fxaPanelView.setAttribute(
      MenuMessage.SHOWING_FXA_MENU_MESSAGE_ATTR,
      message.id
    );

    let msgElement = await this.constructMenuMessage(
      win,
      message,
      MenuMessage.SOURCES.PXI_MENU
    );

    msgElement.addEventListener("MenuMessage:Close", () => {
      fxaPanelView.removeAttribute(MenuMessage.SHOWING_FXA_MENU_MESSAGE_ATTR);
    });

    if (!message.content.keepPanelOpenOnPrimaryAction) {
      msgElement.addEventListener("MenuMessage:PrimaryButton", () => {
        let panelNode = fxaPanelView.closest("panel");

        if (panelNode) {
          lazy.PanelMultiView.hidePopup(panelNode);
        }
      });
    }

    if (message.content.layout === "simple") {
      msgContainer.style.display = "flex";
      msgElement.style.flex = "1";
    }
    msgContainer.appendChild(msgElement);
    this.onMessageShown(msgElement, message, MenuMessage.SOURCES.PXI_MENU, {
      force,
      isRestore: !!options.isRestore,
    });

    if (force) {
      await win.gSync.toggleAccountPanel(
        document.getElementById("fxa-toolbar-menu-button"),
        new MouseEvent("mousedown")
      );
    }
  },

  hidePxiMenuMessage(browser) {
    const document = browser.ownerDocument;
    const msgContainer = lazy.PanelMultiView.getViewNode(
      document,
      "PanelUI-fxa-menu-message"
    );
    msgContainer.innerHTML = "";
    let fxaPanelView = lazy.PanelMultiView.getViewNode(document, "PanelUI-fxa");
    fxaPanelView.removeAttribute(MenuMessage.SHOWING_FXA_MENU_MESSAGE_ATTR);
    return msgContainer;
  },

  /**
   * Shows a message in the VPN panel, in the slot set by content.panelSlot.
   *
   * @param {MozBrowser} browser
   * @param {object} message
   * @param {object} options
   * @param {boolean} options.force
   * @param {boolean} options.isRestore
   */
  async showIPProtectionPanelMessage(browser, message, { force, isRestore }) {
    const win = browser.documentGlobal;
    let contentEl = this.getIPProtectionContent(win.document);

    if (!contentEl && force) {
      let panel = lazy.IPProtection.getPanel(win);
      if (!panel || panel.active) {
        return;
      }
      let initPromise = new Promise(resolve =>
        win.document.addEventListener("IPProtection:Init", resolve, {
          once: true,
        })
      );
      await panel.open(win);
      await initPromise;
      contentEl = this.getIPProtectionContent(win.document);
    }

    if (!contentEl) {
      return;
    }

    let msgElement = await this.constructMenuMessage(
      win,
      message,
      MenuMessage.SOURCES.IPPROTECTION_PANEL
    );

    if (!contentEl.isConnected) {
      return;
    }

    contentEl.querySelector(":scope > menu-message")?.remove();
    msgElement.slot =
      message.content.panelSlot ?? MenuMessage.IPPROTECTION_PANEL_SLOTS.TOP;
    if (!message.content.keepPanelOpenOnPrimaryAction) {
      msgElement.addEventListener("MenuMessage:PrimaryButton", () => {
        lazy.IPProtection.getPanel(win)?.close();
      });
    }
    contentEl.appendChild(msgElement);

    this.onMessageShown(
      msgElement,
      message,
      MenuMessage.SOURCES.IPPROTECTION_PANEL,
      { force, isRestore }
    );
    this.recordImpression(win.document, MenuMessage.SOURCES.IPPROTECTION_PANEL);
  },

  /**
   * Shows the active message for a source again if it hasn't been closed,
   * expired or blocked and still matches its targeting. Frequency caps are
   * not checked, so a group cap that started with this message doesn't stop
   * it from coming back.
   *
   * @param {MozBrowser} browser
   * @param {string} source
   */
  async restoreMenuMessage(browser, source) {
    const messageId = this._readJSONPref(ACTIVE_MESSAGES_PREF)[source];
    if (!messageId || !lazy.ASRouter.initialized) {
      return;
    }

    const message = lazy.ASRouter.getMessageById(messageId);
    if (!message || !lazy.ASRouter.isUnblockedMessage(message)) {
      this.clearActiveMessage(source, messageId);
      return;
    }

    const trigger = { id: "menuOpened", context: { source } };
    const matches = await lazy.ASRouterTargeting.findMatchingMessage({
      messages: [message],
      trigger,
    });
    if (!matches) {
      return;
    }

    await this.showMenuMessage(browser, message, trigger, false, {
      isRestore: true,
    });
  },

  setActiveMessage(source, messageId) {
    let active = this._readJSONPref(ACTIVE_MESSAGES_PREF);
    if (messageId === undefined) {
      if (!(source in active)) {
        return;
      }
      delete active[source];
    } else {
      active[source] = messageId;
    }
    Services.prefs.setStringPref(ACTIVE_MESSAGES_PREF, JSON.stringify(active));
  },

  clearActiveMessage(source, messageId) {
    if (this._readJSONPref(ACTIVE_MESSAGES_PREF)[source] === messageId) {
      this.setActiveMessage(source, undefined);
    }
  },

  /**
   * @param {Document} document
   * @returns {Element|null} The VPN panel's ipprotection-content element, or
   *   null if the panel content hasn't been created.
   */
  getIPProtectionContent(document) {
    const panelView = lazy.PanelMultiView.getViewNode(
      document,
      "PanelUI-ipprotection"
    );
    return panelView?.querySelector("ipprotection-content") ?? null;
  },

  /**
   * Removes the message with the given id from every menu in every window.
   *
   * @param {string} messageId
   */
  removeMessageEverywhere(messageId) {
    for (let win of Services.wm.getEnumerator("navigator:browser")) {
      for (let source of Object.values(this.SOURCES)) {
        let msgElement = this.getCurrentMessageElement(win.document, source);
        if (this._messages.get(msgElement)?.id === messageId) {
          this.hideMenuMessage(win.gBrowser.selectedBrowser, source);
        }
      }
    }
  },

  _readJSONPref(pref) {
    try {
      return JSON.parse(Services.prefs.getStringPref(pref, "{}"));
    } catch (e) {
      return {};
    }
  },

  getFirstShown(messageId) {
    return this._readJSONPref(FIRST_SHOWN_PREF)[messageId];
  },

  setFirstShown(messageId, time) {
    let firstShown = this._readJSONPref(FIRST_SHOWN_PREF);
    if (time === undefined) {
      delete firstShown[messageId];
    } else {
      firstShown[messageId] = time;
    }
    Services.prefs.setStringPref(FIRST_SHOWN_PREF, JSON.stringify(firstShown));
  },

  scheduleExpiry(messageId, delay) {
    if (this._expiryTimers.has(messageId)) {
      return;
    }
    this._expiryTimers.set(
      messageId,
      lazy.setTimeout(() => this.expireMessage(messageId), Math.max(delay, 0))
    );
  },

  /**
   * Expires the message if it sets content.expiresAfterSeconds and that time
   * has passed since it was first shown.
   *
   * @param {object} message
   * @returns {boolean} Whether the message expired.
   */
  expireIfNeeded(message) {
    const { expiresAfterSeconds } = message.content;
    if (expiresAfterSeconds === undefined) {
      return false;
    }
    const firstShown = this.getFirstShown(message.id);
    if (
      firstShown === undefined ||
      Date.now() < firstShown + expiresAfterSeconds * 1000
    ) {
      return false;
    }
    this.expireMessage(message.id);
    return true;
  },

  /**
   * Blocks a message whose expiry time has passed and removes it from view.
   *
   * @param {string} messageId
   */
  expireMessage(messageId) {
    lazy.clearTimeout(this._expiryTimers.get(messageId));
    this._expiryTimers.delete(messageId);
    lazy.ASRouter.blockMessageById(messageId);
    this.setFirstShown(messageId, undefined);
    for (let source of Object.values(this.SOURCES)) {
      this.clearActiveMessage(source, messageId);
    }
    this.removeMessageEverywhere(messageId);
  },

  async constructMenuMessage(win, message, source) {
    let { document, gBrowser } = win;

    win.MozXULElement.insertFTLIfNeeded("browser/newtab/asrouter.ftl");

    const msgElement = document.createElement("menu-message");
    this._messages.set(msgElement, message);
    msgElement.layout = message.content.layout ?? "column";
    if (message.content.imagePosition !== undefined) {
      msgElement.imagePosition = message.content.imagePosition;
    }
    if (message.content.directionalImage) {
      msgElement.directionalImage = true;
    }
    msgElement.imageURL = message.content.imageURL;
    if (message.content.rtlImageURL !== undefined) {
      msgElement.rtlImageURL = message.content.rtlImageURL;
    }
    msgElement.logoURL = message.content.logoURL;
    msgElement.primaryButtonSize =
      message.content.primaryButtonSize ?? "default";
    msgElement.primaryButtonType =
      message.content.primaryButtonType ?? "primary";
    if (message.content.primaryActionText) {
      msgElement.buttonText = await lazy.RemoteL10n.formatLocalizableText(
        message.content.primaryActionText
      );
    }
    msgElement.primaryText = await lazy.RemoteL10n.formatLocalizableText(
      message.content.primaryText
    );
    // Simple layout does not support secondary text
    if (message.content.layout !== "simple" && message.content.secondaryText) {
      msgElement.secondaryText = await lazy.RemoteL10n.formatLocalizableText(
        message.content.secondaryText
      );
    }
    msgElement.dataset.navigableWithTabOnly = "true";
    if (message.content.keepPanelOpenOnPrimaryAction) {
      msgElement.setAttribute("closemenu", "none");
    }
    if (message.content.messageBarType) {
      msgElement.messageBarType = message.content.messageBarType;
    }
    if (message.content.imagePaddingInline !== undefined) {
      msgElement.style.setProperty(
        "--illustration-padding-inline",
        `${message.content.imagePaddingInline}px`
      );
    }
    if (message.content.backgroundColor) {
      msgElement.style.setProperty(
        "--container-background-color",
        message.content.backgroundColor
      );
    }
    if (message.content.imageWidth !== undefined) {
      msgElement.style.setProperty(
        "--image-width",
        `${message.content.imageWidth}px`
      );
    }
    if (message.content.logoWidth !== undefined) {
      msgElement.style.setProperty(
        "--logo-width",
        `${message.content.logoWidth}px`
      );
    }
    if (message.content.imageVerticalTopOffset !== undefined) {
      msgElement.style.setProperty(
        "--illustration-margin-block-start-offset",
        `${message.content.imageVerticalTopOffset}px`
      );
    }
    if (message.content.imageVerticalBottomOffset !== undefined) {
      msgElement.style.setProperty(
        "--illustration-margin-block-end-offset",
        `${message.content.imageVerticalBottomOffset}px`
      );
    }
    if (message.content.containerVerticalBottomOffset !== undefined) {
      msgElement.style.setProperty(
        "--container-margin-block-end-offset",
        `${message.content.containerVerticalBottomOffset}px`
      );
    }
    if (message.content.containerPaddingBottom !== undefined) {
      msgElement.style.setProperty(
        "--container-padding-block-end",
        `${message.content.containerPaddingBottom}px`
      );
    }

    msgElement.addEventListener("MenuMessage:Close", () => {
      msgElement.remove();

      this.recordMenuMessageTelemetry("DISMISS", source, message.id);

      lazy.SpecialMessageActions.handleAction(
        message.content.closeAction,
        gBrowser.selectedBrowser
      );
    });

    msgElement.addEventListener("MenuMessage:PrimaryButton", () => {
      this.recordMenuMessageTelemetry("CLICK", source, message.id);

      const primaryAction = this.preparePrimaryAction(message, source);
      if (primaryAction) {
        lazy.SpecialMessageActions.handleAction(
          primaryAction,
          gBrowser.selectedBrowser
        );
      }
    });

    return msgElement;
  },

  recordMenuMessageTelemetry(event, source, messageId) {
    let ping = {
      message_id: messageId,
      event,
      source,
    };
    lazy.ASRouter.dispatchCFRAction({
      type: "MENU_MESSAGE_TELEMETRY",
      data: { action: "menu_message_user_event", ...ping },
    });
  },
};
