/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

import { isSmartPageURL } from "chrome://browser/content/aiwindow/modules/TrustedInternalURLs.mjs";
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

/**
 * @import { ChatConversation } from "moz-src:///browser/components/aiwindow/ui/modules/ChatConversation.sys.mjs"
 * @import { ChatMessage } from "moz-src:///browser/components/aiwindow/ui/modules/ChatMessage.sys.mjs"
 * @import { ToolCall } from "moz-src:///browser/components/aiwindow/models/Chat.sys.mjs"
 * @import { PageContentResult } from "moz-src:///browser/components/aiwindow/models/Tools.sys.mjs"
 * @import { PageExtractorEvent, TraceId } from "moz-src:///toolkit/components/pageextractor/PageExtractorEvents.sys.mjs"
 */

/**
 * Tab action result status.
 *
 * @typedef {"success" | "partial_success" | "error"} TabActionCompletion
 */

/**
 * @typedef {object} TabSelectionData
 * @property {string} linkedPanel - ID of the linked panel (e.g., "panel-3-1")
 * @property {string} url - URL of the tab
 * @property {string} title - Display title of the tab
 * @property {string} [iconSrc] - URL for the tab's favicon (optional)
 * @property {boolean} [checked] - Whether the tab is selected in UI (optional)
 */

/**
 * @typedef {object} ToolUpdateData
 * @property {"current" | "new"} [openTarget] - Where to open an AITab
 * @property {Array<TabSelectionData>} [selectedTabs] - Array of selected tabs
 * @property {Array<string>} [operationIds] - Undo handles for the action
 * @property {boolean} [wasRestored] - Flag indicating tabs were restored
 * @property {number} [restoredCount] - Number of tabs restored
 * @property {Array<TabSelectionData>} [originalClosedTabs] - Original tabs that were closed
 */

/**
 * @typedef {object} HandlerContext
 * @property {object} message - Message containing the tool UI
 * @property {string} toolCallId - ID of the tool call
 * @property {ToolUpdateData} updateData - Update data for the handler
 * @property {object} conversation - Conversation object
 * @property {ChromeWindow} window - Browser window object
 * @property {object} originalData - Original update data passed to handleUpdate
 * @property {string} [mode] - Smart Window mode for telemetry
 * @property {ContinueWithToolCalls} [continueWithToolCalls] - Continues the
 *   chat, for handlers whose work ends in a model turn.
 */

/**
 * Runs `toolCalls` as if the model had asked for them, then lets it answer.
 * Waits out an answer in progress, and does nothing if the chat has moved on
 * from `turn`.
 *
 * @callback ContinueWithToolCalls
 * @param {ToolCall[]} toolCalls
 * @param {number} turn - The conversation turn to continue.
 * @returns {Promise<void>} Settles once the chat has continued, or won't.
 */

const lazy = XPCOMUtils.declareLazy({
  AITabStore:
    "moz-src:///browser/components/aiwindow/ui/modules/AITabStore.sys.mjs",
  BrowserWindowTracker: "resource:///modules/BrowserWindowTracker.sys.mjs",
  GET_PAGE_CONTENT:
    "moz-src:///browser/components/aiwindow/models/Tools.sys.mjs",
  GetPageContent: "moz-src:///browser/components/aiwindow/models/Tools.sys.mjs",
  PageExtractorEvent:
    "moz-src:///toolkit/components/pageextractor/PageExtractorEvents.sys.mjs",
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
  tabManagementService:
    "moz-src:///browser/components/aiwindow/ui/modules/TabManagementService.sys.mjs",
  ToolTabActions:
    "moz-src:///browser/components/aiwindow/ui/modules/ToolTabActions.sys.mjs",
  ToolUITelemetry:
    "moz-src:///browser/components/aiwindow/ui/modules/ToolUITelemetry.sys.mjs",
  MESSAGE_ROLE:
    "moz-src:///browser/components/aiwindow/ui/modules/ChatEnums.sys.mjs",
  SmartWindowTelemetry:
    "moz-src:///browser/components/aiwindow/ui/modules/SmartWindowTelemetry.sys.mjs",
  URILoadingHelper: "resource:///modules/URILoadingHelper.sys.mjs",
  console() {
    return console.createInstance({
      logModule: "ToolUI",
      maxLogLevelPref: "browser.smartwindow.toolUI.logLevel",
    });
  },
});

XPCOMUtils.defineLazyPreferenceGetter(
  lazy,
  "captchaHandoffSettleMs",
  "browser.smartwindow.captchaHandoff.settleMs",
  1000
);

/**
 * UI labels for tool results and follow-ups.
 */
export const UI_TYPES = {
  AITAB: "aitab",
  WEBSITE_CONFIRMATION: "website-confirmation",
  TAB_GROUP_CONFIRMATION: "tab-group-confirmation",
  AI_ACTION_RESULT: "ai-action-result",
  CANCELLED_COMPONENT: "cancelled-component",
  RETRY_COMPONENT: "retry-component",
  CAPTCHA_HANDOFF: "captcha-handoff",
};

/**
 * UI update types for communicating user interactions with tool UIs back to the actor.
 */
export const UI_UPDATE_TYPES = {
  OPEN_AITAB: "open-aitab",
  CONFIRMATION_TAB_SELECTION: "confirmation-tab-selection",
  CANCEL_TAB_SELECTION: "cancel-tab-selection",
  CONFIRM_TAB_GROUP_SELECTION: "confirm-tab-group-selection",
  CONFIRM_OPEN_AND_GROUP_TABS_SELECTION:
    "confirm-open-and-group-tabs-selection",
  TOGGLE_ALL_TAB_SELECTION: "toggle-all-tab-selection",
  UNDO_TAB_CLOSE: "undo-tab-close",
  UNDO_TAB_GROUP: "undo-tab-group",
  RETRY_PROMPT: "retry-prompt",
  OPEN_CAPTCHA_PAGE: "open-captcha-page",
  SKIP_CAPTCHA_PAGE: "skip-captcha-page",
};

/**
 * UI types that represent confirmation dialogs with stateful behavior
 * These UIs can be cancelled and need special handling when restored from DB
 */
export const CONFIRMATION_UI_TYPES = [
  UI_TYPES.WEBSITE_CONFIRMATION,
  UI_TYPES.TAB_GROUP_CONFIRMATION,
];

/**
 * Description for the message sent back to the model after a tab-selection
 * confirmation resolves, shared by every action type's confirm handler.
 */
const SELECTED_TABS_CONFIRMATION_DESCRIPTION =
  "User confirmed the requested action. selectedTabs contains the tabs that were acted upon.";

/**
 * Manages the Tool UI updates and orchestrates state changes for tool UI components
 */
export class ToolUI {
  /**
   * Per-confirmation map of selection token to browser permanentKey, keyed by
   * toolCallId. Populated when a tab confirmation is shown and read back when
   * the user confirms, so each selected tab can be resolved back to a stable
   * identity
   *
   * @type {Map<string, Map<string, object>>} toolCallId -> (token -> permanentKey)
   */
  static #tabKeysByToolCall = new Map();

  /**
   * Register the token to permanentKey map for a close tabs confirmation.
   *
   * @param {string} toolCallId
   * @param {Map<string, object>} tokenToKey
   */
  static registerTabKeys(toolCallId, tokenToKey) {
    if (toolCallId && tokenToKey?.size) {
      this.#tabKeysByToolCall.set(toolCallId, tokenToKey);
    }
  }

  /**
   * Drop a confirmation's token map once it resolves or is cancelled
   *
   * @param {string} toolCallId
   */
  static clearTabKeys(toolCallId) {
    this.#tabKeysByToolCall.delete(toolCallId);
  }

  /* ========================================================================
   * Tool UI Update Handlers
   * ======================================================================== */

  /**
   * Finalizes a tab-selection confirmation, shared by close_tabs,
   * group_tabs, and open_tabs: records prompt-response telemetry, updates
   * the tool UI with the action result, and resolves the pending tool
   * confirmation so the conversation can continue.
   *
   * @param {object} options
   * @param {HandlerContext} options.context - Handler context
   * @param {string} options.actionType - Action type recorded in
   *   telemetry and updateData (e.g. "close_tabs", "group_tabs")
   * @param {Array<TabSelectionData>} options.selectedTabs - Tabs the user
   *   selected/acted on
   * @param {object} [options.extraUpdateData] - Action-specific fields to
   *   merge into updateData (e.g. operationId, group, mergedCount)
   * @param {object} [options.resultInfo] - Result info for browser_action_complete
   */
  static #finalizeTabActionConfirmation({
    context,
    actionType,
    selectedTabs,
    extraUpdateData = {},
    resultInfo = null,
  }) {
    const { updateData, message, conversation, originalData, toolCallId } =
      context;

    lazy.ToolUITelemetry.recordTabConfirmationResponse({
      context,
      actionType,
      response: "confirm",
      selected: selectedTabs.length,
    });

    if (resultInfo) {
      lazy.ToolUITelemetry.recordConfirmedBrowserActionComplete({
        context,
        ...resultInfo,
      });
    }

    const enhancedData = {
      ...originalData,
      updateData: {
        ...updateData,
        actionTimestamp: Date.now(),
        actionType,
        ...extraUpdateData,
      },
    };

    conversation.updateToolUI(message, enhancedData, UI_TYPES.AI_ACTION_RESULT);

    const confirmationMessage = {
      description: SELECTED_TABS_CONFIRMATION_DESCRIPTION,
      selectedTabs: selectedTabs
        .filter(tab => !tab.isChatTab)
        .map(({ url, title }) => ({ url, title })),
    };

    const pendingAction =
      conversation.getPendingToolConfirmation(toolCallId)?.content.body.action;
    if (pendingAction) {
      confirmationMessage.action = pendingAction;
    }
    conversation.resolvePendingToolConfirmation(
      confirmationMessage,
      toolCallId
    );
  }

  /**
   * Handler for tab selection confirmation
   *
   * @param {HandlerContext} context - Handler context
   * @returns {Promise<boolean>} True if successful
   * @private
   */
  static async #handleConfirmationTabSelection(context) {
    const { updateData, window, toolCallId } = context;
    const { selectedTabs = [] } = updateData ?? {};

    const tokenToKey = this.#tabKeysByToolCall.get(toolCallId);
    const result = await lazy.ToolTabActions.closeSelectedTabs(
      selectedTabs,
      tokenToKey,
      window
    );
    this.clearTabKeys(toolCallId);
    if (!result) {
      lazy.ToolUITelemetry.recordAbandonedTabConfirmation({
        context,
        actionType: "close_tabs",
        selectedTabs,
        error: "tabs_unavailable",
      });
      return false;
    }

    // Compare with the user selection rather than `requestedCount`.
    const affected = Math.max(
      0,
      result.requestedCount - result.failedTabs.length
    );
    this.#finalizeTabActionConfirmation({
      context,
      actionType: "close_tabs",
      selectedTabs,
      extraUpdateData: { operationIds: result.operationIds },
      resultInfo: {
        ...lazy.ToolUITelemetry.summarizeTabActionOutcome(
          affected,
          selectedTabs.length,
          "some_tabs_failed_to_close"
        ),
        undoAvailable: !!result.operationIds.length,
      },
    });
    return true;
  }

  /**
   * Handler for tab selection cancellation
   *
   * @param {HandlerContext} context - Handler context
   * @returns {boolean} True if successful
   * @private
   */
  static #handleCancelTabSelection(context) {
    const { message, conversation, originalData, updateData, toolCallId } =
      context;

    // Use the provided reason or default to user_action for manual cancellations
    const reason = updateData?.reason || "user_action";
    const actionType = updateData?.actionType;

    lazy.ToolUITelemetry.recordTabConfirmationResponse({
      context,
      actionType,
      response: "cancel",
      selected: 0,
      reason,
    });
    lazy.ToolUITelemetry.recordConfirmedBrowserActionComplete({
      context,
      result: "cancelled",
      error: reason === "auto_cancel" ? "auto_cancel" : "",
    });

    this.clearTabKeys(toolCallId);

    conversation.updateToolUI(
      message,
      originalData,
      UI_TYPES.CANCELLED_COMPONENT
    );
    conversation.resolvePendingToolConfirmation(
      { description: "User cancelled the tab action. No action was taken." },
      toolCallId
    );
    return true;
  }

  /**
   * Handler for "Select all" / "Deselect all" on a tab confirmation. Only
   * records telemetry. The card keeps track of its own selection.
   *
   * @param {HandlerContext & {updateData: {allSelected: boolean}}} context -
   *   Handler context, where allSelected is true when the click selected
   *   every tab
   * @returns {boolean} True if the click was recorded
   * @private
   */
  static #handleToggleAllTabSelection(context) {
    return lazy.ToolUITelemetry.recordPromptToggleAll(context);
  }

  /**
   * Handler for tab group confirmation
   *
   * @param {HandlerContext} context - Handler context
   * @returns {Promise<boolean>} True if successful
   * @private
   */
  static async #handleConfirmTabGroupSelection(context) {
    const { updateData, window, toolCallId } = context;
    const { selectedTabs = [], tabGroupLabel = "Tab Group" } = updateData ?? {};

    // The chat tab is one of the tabs the user confirmed, so it needs no
    // special handling here - see offerChatTab in ManageTabs.sys.mjs.
    const tokenToKey = this.#tabKeysByToolCall.get(toolCallId);
    const result = await lazy.ToolTabActions.createTabGroup({
      tabs: selectedTabs,
      tokenToKey,
      window,
      label: tabGroupLabel,
    });
    this.clearTabKeys(toolCallId);
    if (!result?.success) {
      // `null` when none of the tabs were verified and grouping was never
      // attempted, otherwise the grouping failed.
      lazy.ToolUITelemetry.recordAbandonedTabConfirmation({
        context,
        actionType: "group_tabs",
        selectedTabs,
        error: result ? result.error || "group_failed" : "tabs_unavailable",
      });
      return false;
    }

    this.#finalizeTabActionConfirmation({
      context,
      actionType: "group_tabs",
      selectedTabs,
      extraUpdateData: {
        operationIds: [result.group.id],
        group: result.group,
      },
      resultInfo: {
        // The group holds exactly the confirmed tabs that could still be
        // grouped. Tabs closed between the card and the confirm are dropped
        // before grouping and never reach failedTabs, so counting those out
        // would report them as grouped.
        ...lazy.ToolUITelemetry.summarizeTabActionOutcome(
          result.group.tabCount,
          selectedTabs.length,
          "some_tabs_could_not_be_grouped"
        ),
        undoAvailable: true,
      },
    });
    return true;
  }

  /**
   * Handler for open-and-group tab confirmation. Unlike group_tabs, the
   * selected tabs do not need to already be open - see
   * TabManagementService.resolveOrOpenTabs.
   *
   * @param {HandlerContext} context - Handler context
   * @returns {Promise<boolean>} True if successful
   * @private
   */
  static async #handleOpenAndGroupTabsSelection(context) {
    const { updateData, window, toolCallId, conversation } = context;
    const { selectedTabs = [], tabGroupLabel = "Tab Group" } = updateData ?? {};

    const originTab = lazy.ToolTabActions.findChatTab(conversation?.id);
    const result = await lazy.ToolTabActions.openOrGroupTabs({
      tabs: selectedTabs,
      window,
      label: tabGroupLabel,
      originTab,
    });
    this.clearTabKeys(toolCallId);
    if (!result?.success) {
      return false;
    }

    this.#finalizeTabActionConfirmation({
      context,
      actionType: "open_tabs",
      selectedTabs,
      extraUpdateData: {
        operationIds: result.group?.id ? [result.group.id] : [],
        group: result.group ?? null,
        mergedCount: result.mergedCount,
        switched: result.switched ?? false,
      },
    });

    return true;
  }

  /**
   * Handler for undoing tab group operation
   *
   * @param {HandlerContext} context - Handler context
   * @returns {Promise<boolean>} True if successful
   * @private
   */
  static async #handleUndoTabGroup(context) {
    const { updateData, message, conversation, window, originalData, mode } =
      context;
    const { operationIds = [], actionTimestamp } = updateData ?? {};
    const undoStartTime = Date.now();

    if (!operationIds.length) {
      lazy.console.error("ToolUI: No operationIds provided for undo tab group");
      return false;
    }

    const ungroupedTabs = [];
    for (const groupId of operationIds) {
      const result = await lazy.tabManagementService.ungroupTabs({
        groupId,
        window,
      });

      if (!result?.success) {
        lazy.console.error(
          "ToolUI: Failed to undo tab group:",
          result?.error || "Unknown error"
        );

        const timeDelta = actionTimestamp ? undoStartTime - actionTimestamp : 0;

        lazy.ToolUITelemetry.recordBrowserActionUndo({
          location: mode,
          chat_id: conversation.id,
          message_seq: conversation.messageCount,
          action: "group_tabs",
          tabs_restored: result?.ungroupedTabs?.length ?? 0,
          time_delta: Math.max(0, timeDelta),
          result: "error",
          error: result?.error || "ungroup_failed",
        });

        return false;
      }

      ungroupedTabs.push(...result.ungroupedTabs);
    }

    // Calculate time delta from when action completed to when undo was clicked
    const timeDelta = actionTimestamp ? undoStartTime - actionTimestamp : 0;

    // Record telemetry for browser action undo
    lazy.ToolUITelemetry.recordBrowserActionUndo({
      location: mode,
      chat_id: conversation.id,
      message_seq: conversation.messageCount,
      action: "group_tabs",
      tabs_restored: ungroupedTabs.length,
      time_delta: Math.max(0, timeDelta),
      result: "success",
      error: "",
    });

    // Update the UI to show the undo was successful
    const enhancedData = {
      ...originalData,
      updateData: {
        ...updateData,
        wasRestored: true,
        originalGroupedTabs: ungroupedTabs,
        actionType: "group_tabs", // Preserve the action type
      },
    };

    conversation.updateToolUI(message, enhancedData, UI_TYPES.AI_ACTION_RESULT);

    return true;
  }

  /**
   * Handler for undoing tab close operation
   *
   * @param {HandlerContext} context - Handler context
   * @returns {Promise<boolean>} True if successful
   * @private
   */
  static async #handleUndoTabClose(context) {
    const { updateData, message, conversation, originalData, mode } = context;
    const {
      operationIds = [],
      selectedTabs = [],
      actionTimestamp,
    } = updateData ?? {};
    const undoStartTime = Date.now();

    if (!operationIds.length) {
      lazy.console.error("ToolUI: No operationIds provided for undo");
      return false;
    }

    try {
      let restoredCount = 0;
      let requestedCount = 0;
      const failedTabs = [];
      for (const id of operationIds) {
        const result = await lazy.tabManagementService.restoreTabs({
          operationId: id,
        });
        restoredCount += result.restoredCount;
        requestedCount += result.requestedCount;
        if (result.failedTabs.length) {
          failedTabs.push(...result.failedTabs);
        }
      }

      lazy.console.log(`Restored ${restoredCount} of ${requestedCount} tabs`);

      // Calculate time delta from when action completed to when undo was clicked
      const timeDelta = actionTimestamp ? undoStartTime - actionTimestamp : 0;

      let undoResult = "success";
      let errorCode = "";

      if (failedTabs.length) {
        errorCode = "one_or_more_tabs_failed_to_restore";
        undoResult = restoredCount > 0 ? "partial_success" : "error";
      }

      // Record telemetry for browser action undo
      lazy.ToolUITelemetry.recordBrowserActionUndo({
        location: mode,
        chat_id: conversation.id,
        message_seq: conversation.messageCount,
        action: "close_tabs",
        tabs_restored: restoredCount,
        time_delta: Math.max(0, timeDelta),
        result: undoResult,
        error: errorCode,
      });

      // Update the UI to show the undo was successful
      const enhancedData = {
        ...originalData,
        updateData: {
          ...updateData,
          wasRestored: true,
          restoredCount,
          originalClosedTabs: selectedTabs,
          actionType: "close_tabs",
        },
      };

      conversation.updateToolUI(
        message,
        enhancedData,
        UI_TYPES.AI_ACTION_RESULT
      );
      return true;
    } catch (error) {
      // This will only catch catastrophic errors like invalid window
      // since TabManagementService has its own try/catch
      lazy.console.error("Failed to restore tabs:", error);

      // Calculate time delta for error case
      const timeDelta = actionTimestamp ? undoStartTime - actionTimestamp : 0;

      // Record telemetry for catastrophic failure
      lazy.ToolUITelemetry.recordBrowserActionUndo({
        location: mode,
        chat_id: conversation.id,
        message_seq: conversation.messageCount,
        action: "close_tabs",
        tabs_restored: 0,
        time_delta: Math.max(0, timeDelta),
        result: "error",
        error: error?.name || "invalid_window",
      });

      return false;
    }
  }

  /**
   * Handle retry prompt from the UI (clears the current tool UI)
   *
   * @param {object} context - The handler context
   * @returns {Promise<boolean>} True if successful
   * @private
   */
  static async #handleRetryPrompt(context) {
    const { message, conversation } = context;
    await conversation.updateToolUI(message, null, null);
    return true;
  }

  /**
   * Finds the last assistant text message in a conversation
   *
   * @param {Array} messages - The conversation messages array
   * @returns {object|null} The last assistant text message or null if not found
   * @private
   */
  static #findLastAssistantTextMessage(messages) {
    return (
      messages.findLast(
        message =>
          message.role === lazy.MESSAGE_ROLE.ASSISTANT &&
          message.content?.type === "text"
      ) ?? null
    );
  }

  /* ========================================================================
   * Handler Mapping and Public API
   * ======================================================================== */

  /**
   * Finds the original user prompt that led to the given assistant message:
   * the last user message before it.
   *
   * @param {Array} messages - All conversation messages
   * @param {object} assistantMessage - The assistant message with tool UI data
   * @returns {string|null} The original user prompt text, or null if not found
   */
  static findOriginalUserPrompt(messages, assistantMessage) {
    const index = messages.findIndex(m => m.id === assistantMessage.id);
    const userMessage = messages.findLast(
      (m, i) =>
        i < index &&
        m.role === lazy.MESSAGE_ROLE.USER &&
        m.content?.type === "text"
    );
    return userMessage?.content.body ?? null;
  }

  /**
   * Opens the stored AITab page in the requested tab.
   *
   * @param {HandlerContext & {
   *   updateData: {openTarget: "current" | "new"}
   * }} context
   * @param {ChatMessage} context.message - Stored assistant message containing
   *   the viewer URL and card state. Used to validate the action and mark the
   *   card complete after opening.
   * @param {{openTarget: "current" | "new"}} context.updateData - Opens the
   *   page in the current tab or a new tab.
   * @param {ChatConversation} context.conversation - Conversation owning the
   *   card, used to update its state and record telemetry.
   * @param {ChromeWindow} context.window - Browser window hosting the chat.
   * @param {string} [context.mode] - Chat mode for telemetry.
   *
   * @returns {boolean} Whether opening the AITab was successful
   */
  static #handleOpenAITab({ message, updateData, conversation, window, mode }) {
    let openedLink = false;

    const { openTarget } = updateData ?? {};
    const viewerURL = message.toolUIData?.properties?.viewerURL;
    const parsedURL = URL.parse(viewerURL);
    if (
      message.toolUIData?.uiType !== UI_TYPES.AITAB ||
      !["choose", "complete"].includes(message.toolUIData.properties?.state) ||
      (openTarget !== "current" && openTarget !== "new") ||
      parsedURL?.protocol !== "about:" ||
      parsedURL.pathname !== "smartpage" ||
      !parsedURL.searchParams.get("page") ||
      !window?.gBrowser
    ) {
      return openedLink;
    }

    try {
      if (
        isSmartPageURL(parsedURL) &&
        lazy.URILoadingHelper.switchToTabHavingURI(window, viewerURL, false, {})
      ) {
        openedLink = true;
      } else {
        const { userContextId } =
          window.gBrowser.selectedBrowser.browsingContext.originAttributes;

        lazy.URILoadingHelper.openTrustedLinkIn(
          window,
          viewerURL,
          openTarget === "current" ? "current" : "tab",
          { userContextId, forceForeground: true, relatedToCurrent: true }
        );
        openedLink = true;
      }
    } catch (error) {
      lazy.console.error(`Error opening AITab URL: ${error}`);

      return openedLink;
    }

    if (openedLink) {
      Glean.smartWindow.linkClick.record({
        location: mode,
        chat_id: conversation.id,
        message_seq: conversation.messageCount,
      });
      Glean.smartWindow.aitabOpen.record({
        chat_id: conversation.id,
        open_target: openTarget,
        card_state: message.toolUIData.properties.state,
      });
      lazy.SmartWindowTelemetry.recordUriLoad();
      conversation.updateToolUI(
        message,
        { properties: { state: "complete", viewerURL } },
        UI_TYPES.AITAB
      );
    }

    return openedLink;
  }

  /**
   * The URL came from the model, so it opens like a clicked link, and only if
   * the card offered it. Once the user is through, the page is read by a new
   * get_page_content call, since the model already saw the blocked one fail.
   *
   * @param {HandlerContext} context
   * @returns {boolean} Whether a popup was opened rather than a waiting one
   *   focused.
   */
  static #handleOpenCaptchaPage({
    message,
    updateData,
    conversation,
    window,
    continueWithToolCalls,
  }) {
    const url = updateData?.url;
    const protocol = URL.parse(url)?.protocol;
    if (
      !ToolUI.#captchaCardOffers(message, url) ||
      (protocol !== "https:" && protocol !== "http:") ||
      !window?.gBrowser ||
      !continueWithToolCalls
    ) {
      return false;
    }
    const handoffs = ToolUI.#captchaHandoffs.getOrInsertComputed(
      conversation,
      () => new Map()
    );
    const open = handoffs.get(url);
    if (open?.waiting) {
      open.window.focus();
      return false;
    }
    open?.close();
    const { flowId } = message.toolUIData.properties.pages.find(
      page => page.url === url
    );
    Glean.smartWindow.captchaHandoffOpen.record({ flow_id: flowId });
    const offer = ToolUI.#captchaOffers.get(conversation)?.get(url);
    offer?.finish({ status: "opened" });
    const popup = new CaptchaHandoffPopup(
      window,
      url,
      conversation,
      flowId,
      offer?.traceId,
      () => {
        if (handoffs.get(url) === popup) {
          handoffs.delete(url);
        }
      }
    );
    handoffs.set(url, popup);
    ToolUI.#updateCaptchaCard(message, conversation, url, "open");
    const turn = message.turnIndex;
    popup.passed
      .then(async passedUrl => {
        if (!passedUrl) {
          ToolUI.#updateCaptchaCard(message, conversation, url, "closed");
          return;
        }
        ToolUI.#updateCaptchaCard(message, conversation, url, null);
        await continueWithToolCalls(
          [
            {
              id: `call_captcha_handoff_${crypto.randomUUID()}`,
              type: "function",
              function: {
                name: lazy.GET_PAGE_CONTENT,
                arguments: JSON.stringify({ url_list: [passedUrl] }),
              },
            },
          ],
          turn
        );
      })
      .catch(error => lazy.console.error("Captcha hand-off failed", error));
    return true;
  }

  /**
   * @param {HandlerContext} context
   * @returns {boolean} Whether the card offered the page.
   */
  static #handleSkipCaptchaPage({ message, updateData, conversation }) {
    const url = updateData?.url;
    if (!ToolUI.#captchaCardOffers(message, url)) {
      return false;
    }
    Glean.smartWindow.captchaHandoffSkip.record({
      flow_id: message.toolUIData.properties.pages.find(
        page => page.url === url
      ).flowId,
    });
    ToolUI.#updateCaptchaCard(message, conversation, url, null);
    ToolUI.#captchaHandoffs.get(conversation)?.get(url)?.skip();
    return true;
  }

  /**
   * @param {ChatMessage} message
   * @param {string} url
   * @returns {boolean} Whether `message` holds a hand-off card offering `url`.
   */
  static #captchaCardOffers(message, url) {
    return (
      message.toolUIData?.uiType === UI_TYPES.CAPTCHA_HANDOFF &&
      !!message.toolUIData.properties?.pages?.some(page => page.url === url)
    );
  }

  /**
   * @param {ChatMessage} message - The message holding the card.
   * @param {ChatConversation} conversation
   * @param {string} url
   * @param {?("open"|"closed")} popup - Open, or closed before the captcha was
   *   passed. Null takes the page off the card.
   */
  static #updateCaptchaCard(message, conversation, url, popup) {
    if (!ToolUI.#captchaCardOffers(message, url)) {
      return;
    }
    const { pages } = message.toolUIData.properties;
    if (popup) {
      conversation.updateToolUI(
        message,
        {
          properties: {
            pages: pages.map(page =>
              page.url === url ? { ...page, popup } : page
            ),
          },
        },
        UI_TYPES.CAPTCHA_HANDOFF
      );
      return;
    }
    const remaining = pages.filter(page => page.url !== url);
    if (remaining.length) {
      conversation.updateToolUI(
        message,
        { properties: { pages: remaining } },
        UI_TYPES.CAPTCHA_HANDOFF
      );
    } else {
      conversation.updateToolUI(message, null, null);
    }
  }

  /**
   * Popups hand-off cards opened, by conversation and page.
   *
   * @type {WeakMap<ChatConversation, Map<string, CaptchaHandoffPopup>>}
   */
  static #captchaHandoffs = new WeakMap();

  /**
   * Each offered page's "captcha-handoff-offer", on the blocked read's trace,
   * timing it until the page is opened. Not kept on the card, since trace ids
   * only hold within a session.
   *
   * @type {WeakMap<ChatConversation, Map<string, PageExtractorEvent>>}
   */
  static #captchaOffers = new WeakMap();

  /**
   * Offers the user each page a captcha kept get_page_content from reading,
   * on one card per answer, and closes each hand-off popup whose page the
   * chat has now read.
   *
   * @param {ChatConversation} conversation
   * @param {string} toolCallId
   * @param {PageContentResult[]} pages
   */
  static onPageContentRead(conversation, toolCallId, pages) {
    for (const handoff of ToolUI.#captchaHandoffs.get(conversation)?.values() ??
      []) {
      const shown = handoff.window.gBrowser?.selectedBrowser.currentURI.spec;
      if (pages.some(page => page.ok && page.url === shown)) {
        handoff.close();
      }
    }

    const blocked = pages.filter(page => page.blocked?.reason === "captcha");
    if (!blocked.length) {
      return;
    }
    const turn = conversation.currentTurnIndex();
    const cardMessage = conversation.messages.findLast(
      m =>
        m.turnIndex === turn &&
        m.toolUIData?.uiType === UI_TYPES.CAPTCHA_HANDOFF
    );
    if (
      !cardMessage &&
      conversation.messages.findLast(
        m =>
          m.role === lazy.MESSAGE_ROLE.ASSISTANT && m.content?.type === "text"
      )?.toolUIData
    ) {
      return;
    }
    const card = cardMessage?.toolUIData;
    const offered = new Map(
      card?.properties.pages.map(page => [page.url, page])
    );
    for (const { url, blocked: block } of blocked) {
      if (!offered.has(url)) {
        offered.set(url, { url, flowId: block.flowId, popup: "offered" });
        ToolUI.#captchaOffers
          .getOrInsertComputed(conversation, () => new Map())
          .set(
            url,
            new lazy.PageExtractorEvent(
              lazy.PageExtractorEvent.Phase.captchaHandoffOffer,
              {
                traceId:
                  block.traceId ??
                  lazy.PageExtractorEvent.nextTraceId(block.flowId),
                process: "parent",
                options: { sourceUrl: url },
              }
            )
          );
        Glean.smartWindow.captchaHandoffShown.record({
          flow_id: block.flowId,
          captcha_type: block.provider,
        });
      }
    }
    if (cardMessage) {
      conversation.updateToolUI(
        cardMessage,
        { properties: { pages: [...offered.values()] } },
        UI_TYPES.CAPTCHA_HANDOFF
      );
      return;
    }
    conversation.addUIToolToCurrentMessage(
      toolCallId,
      {
        uiType: UI_TYPES.CAPTCHA_HANDOFF,
        properties: { pages: [...offered.values()] },
      },
      { emitComplete: false }
    );
  }

  /**
   * Map of update type strings to their handler functions
   *
   * @private
   */
  static #UPDATE_TYPE_HANDLERS = {
    [UI_UPDATE_TYPES.OPEN_AITAB]: this.#handleOpenAITab.bind(this),
    [UI_UPDATE_TYPES.CONFIRMATION_TAB_SELECTION]:
      this.#handleConfirmationTabSelection.bind(this),
    [UI_UPDATE_TYPES.CANCEL_TAB_SELECTION]:
      this.#handleCancelTabSelection.bind(this),
    [UI_UPDATE_TYPES.CONFIRM_TAB_GROUP_SELECTION]:
      this.#handleConfirmTabGroupSelection.bind(this),
    [UI_UPDATE_TYPES.CONFIRM_OPEN_AND_GROUP_TABS_SELECTION]:
      this.#handleOpenAndGroupTabsSelection.bind(this),
    [UI_UPDATE_TYPES.TOGGLE_ALL_TAB_SELECTION]:
      this.#handleToggleAllTabSelection.bind(this),
    [UI_UPDATE_TYPES.UNDO_TAB_CLOSE]: this.#handleUndoTabClose.bind(this),
    [UI_UPDATE_TYPES.UNDO_TAB_GROUP]: this.#handleUndoTabGroup.bind(this),
    [UI_UPDATE_TYPES.RETRY_PROMPT]: this.#handleRetryPrompt.bind(this),
    [UI_UPDATE_TYPES.OPEN_CAPTCHA_PAGE]: this.#handleOpenCaptchaPage.bind(this),
    [UI_UPDATE_TYPES.SKIP_CAPTCHA_PAGE]: this.#handleSkipCaptchaPage.bind(this),
  };

  /**
   * Checks if the conversation has an active website confirmation and auto-cancels it.
   * This should be called when starting a new prompt to clean up pending confirmations.
   *
   * @param {object} conversation - The conversation object containing messages
   * @param {ChromeWindow} window - The browser window object
   * @param {string} mode - The mode of the AI Window (e.g., "sidebar", "popup")
   * @returns {Promise<boolean>} True if a confirmation was cancelled, false otherwise
   */
  static async autoCancelActiveConfirmation(conversation, window, mode) {
    if (!conversation?.messages?.length) {
      lazy.console.log("ToolUI: No conversation messages to check");
      return false;
    }

    const lastAssistantTextMessage = this.#findLastAssistantTextMessage(
      conversation.messages
    );

    // Early return if no confirmation to cancel (CONFIRMATION_UI_TYPES)
    const uiType = lastAssistantTextMessage?.toolUIData?.uiType;
    const isActiveConfirmation = CONFIRMATION_UI_TYPES.includes(uiType);

    if (!isActiveConfirmation) {
      lazy.console.log("ToolUI: No active confirmation to cancel");
      return false;
    }

    lazy.console.log(`ToolUI: Found active ${uiType} to cancel`);

    // Get the original user prompt from the existing toolUIData
    // This was already added when the website confirmation was created
    const originalUserPrompt =
      lastAssistantTextMessage.toolUIData.properties?.originalUserPrompt;

    const cancelData = {
      messageId: lastAssistantTextMessage.id,
      toolCallId: lastAssistantTextMessage.toolUIData.toolCallId,
      updateType: UI_UPDATE_TYPES.CANCEL_TAB_SELECTION,
      updateData: {
        reason: "auto_cancel",
        actionType: lazy.ToolUITelemetry.promptActionForUIData(
          lastAssistantTextMessage.toolUIData
        ),
      },
    };

    // Set pending retry state BEFORE the await to avoid race condition
    // We'll clear it if cancellation fails - avoiding setting upstream methods to async for now
    if (originalUserPrompt) {
      conversation.pendingRetry = {
        originalUserPrompt,
        cancelledMessageId: lastAssistantTextMessage.id,
        cancelledToolCallId: lastAssistantTextMessage.toolUIData.toolCallId,
        cancelledUiType: lastAssistantTextMessage.toolUIData.uiType,
        timestamp: Date.now(),
      };
    }

    const cancelled = await this.handleUpdate(
      cancelData,
      conversation,
      window,
      mode
    );

    // Clear pendingRetry if cancellation failed
    if (!cancelled && originalUserPrompt) {
      conversation.pendingRetry = null;
    }

    return cancelled;
  }

  /**
   * Inject retry toolUIData into a message if there's a pending retry state
   *
   * @param {object} msg - The message object to potentially modify
   * @param {object} conversation - The conversation object that may have pendingRetry
   * @returns {boolean} True if retry toolUIData was injected, false otherwise
   */
  static injectRetryToolUIDataIfNeeded(msg, conversation) {
    lazy.console.log("ToolUI: Checking if retry injection needed", {
      hasPendingRetry: !!conversation?.pendingRetry,
      msgRole: msg?.role,
      contentType: msg?.content?.type,
    });

    if (
      !conversation?.pendingRetry ||
      msg?.role !== lazy.MESSAGE_ROLE.ASSISTANT ||
      msg?.content?.type !== "text"
    ) {
      return false;
    }

    lazy.console.log("ToolUI: Injecting retry component");

    // Create the retry toolUIData with the original prompt
    const retryToolUIData = {
      uiType: UI_TYPES.RETRY_COMPONENT,
      // Generate a unique synthetic ID for UI update handling (required by handleUpdate)
      toolCallId: `retry-${crypto.randomUUID()}`,
      properties: {
        originalUserPrompt: conversation.pendingRetry.originalUserPrompt,
        cancelledUiType: conversation.pendingRetry.cancelledUiType,
      },
    };

    // Inject the retry toolUIData into the message itself
    msg.toolUIData = retryToolUIData;

    // Clear the pending retry state
    conversation.pendingRetry = null;
    return true;
  }

  /**
   * Handle updates to tool UI components from user interactions
   *
   * @param {object} data - The update data
   * @param {string} data.messageId - ID of the message containing the tool UI
   * @param {string} data.toolCallId - ID of the specific tool call
   * @param {string} data.updateType - Type of update (confirmation, cancellation, etc.)
   * @param {ToolUpdateData} data.updateData - Additional data for the update
   * @param {object} conversation - The conversation object containing messages
   * @param {ChromeWindow} window - The browser window object
   * @param {string} [mode] - The mode of the AI Window (e.g., "sidebar", "popup") for context
   * @param {ContinueWithToolCalls} [continueWithToolCalls]
   * @returns {Promise<boolean>} True if update was successful, false otherwise
   */
  static async handleUpdate(
    data,
    conversation,
    window,
    mode,
    continueWithToolCalls
  ) {
    const { messageId, toolCallId, updateType, updateData } = data ?? {};

    if (!messageId || !toolCallId) {
      return false;
    }

    // Find the message in the conversation
    const message = conversation?.messages?.find(m => m.id === messageId);

    // Check if the message exists and has matching toolUIData
    if (message?.toolUIData?.toolCallId !== toolCallId) {
      return false;
    }

    // Get the handler for this update type
    const handler = this.#UPDATE_TYPE_HANDLERS[updateType];
    if (typeof handler !== "function") {
      lazy.console.error(`ToolUI: Unknown updateType "${updateType}"`);
      return false;
    }

    // Call the handler with all context, let it destructure what it needs
    return handler({
      message,
      toolCallId,
      updateData,
      conversation,
      window,
      originalData: data,
      mode,
      continueWithToolCalls,
    });
  }

  /**
   * Puts the AITab cards whose page has since been deleted in the deleted
   * state, so a reopened conversation stops offering to open them.
   *
   * @param {ChatConversation} conversation
   */
  static async markDeletedAITabCards(conversation) {
    const isLiveCard = message =>
      message.toolUIData?.uiType === UI_TYPES.AITAB &&
      message.toolUIData.properties?.state !== "deleted";
    const cards = conversation.messages.filter(isLiveCard);
    if (!cards.length) {
      return;
    }

    // A deleted page's slug can be minted again for a new page, so a card's
    // page only still exists if this conversation still owns that slug.
    const pages = await lazy.AITabStore.getAITabPagesByConvId(conversation.id);
    const slugs = new Set(pages.map(page => page.slug));
    for (const message of cards) {
      const slug = URL.parse(
        message.toolUIData.properties?.viewerURL
      )?.searchParams.get("page");
      if (!slugs.has(slug)) {
        conversation.updateToolUI(
          message,
          { properties: { state: "deleted" } },
          UI_TYPES.AITAB
        );
      }
    }
  }
}

/**
 * The "captcha-handoff" status recorded on close, by popup state.
 *
 * @type {Record<"waiting" | "passed" | "skipped", string>}
 */
const HANDOFF_CLOSE_STATUSES = {
  waiting: "abandoned",
  passed: "solved",
  skipped: "skipped",
};

/**
 * A popup a hand-off card opened for a page behind a captcha. Each time a page
 * finishes loading in it, the page is read to tell whether the captcha is
 * still in front of it, the way the chat's own read would.
 *
 * Each read notifies "smartwindow-captcha-handoff-checked" with the popup as
 * subject and the outcome as data: "challenged" for Cloudflare's challenge,
 * "blocked" for a captcha widget, "passed", or "unreadable".
 *
 * The popup's life is a "captcha-handoff" phase on the blocked read's trace.
 */
class CaptchaHandoffPopup {
  /** @type {ChromeWindow} */
  window;

  /**
   * "waiting" until a page in the popup reads without a captcha ("passed")
   * or the user skips it ("skipped"), then "closed" once the popup is gone,
   * from any.
   *
   * @type {"waiting" | "passed" | "skipped" | "closed"}
   */
  #state = "waiting";

  #passed = Promise.withResolvers();
  /** @type {string} The page the card offered. */
  #url;
  /** @type {string|undefined} */
  #flowId;
  /** @type {PageExtractorEvent} */
  #handoff;
  /** @type {() => void} */
  #onClosed;
  /** @type {?number} */
  #settleTimer = null;

  /**
   * Whether the latest response was Cloudflare's challenge, which has no text
   * or widget until its script runs.
   */
  #challenged = false;

  /**
   * @param {ChromeWindow} opener - The chat's window.
   * @param {string} url
   * @param {ChatConversation} conversation - The chat the card is in, the only
   *   one that reads the popup's page.
   * @param {string} [flowId] - The flow of the read the captcha blocked.
   * @param {TraceId} [traceId] - The blocked read's trace, which the popup's
   *   reads join.
   * @param {() => void} onClosed - Called once the popup is gone.
   */
  constructor(opener, url, conversation, flowId, traceId, onClosed) {
    this.#url = url;
    this.#flowId = flowId;
    this.#handoff = new lazy.PageExtractorEvent(
      lazy.PageExtractorEvent.Phase.captchaHandoff,
      {
        traceId: traceId ?? lazy.PageExtractorEvent.nextTraceId(flowId),
        process: "parent",
        options: { sourceUrl: url },
      }
    );
    this.#onClosed = onClosed;
    const { userContextId } =
      opener.gBrowser.selectedBrowser.browsingContext.originAttributes;
    this.window = lazy.BrowserWindowTracker.openWindow({
      openerWindow: opener,
      private: lazy.PrivateBrowsingUtils.isWindowPrivate(opener),
      aiWindow: false,
      all: false,
      features:
        "popup,resizable,minimizable,titlebar,close,width=500,height=700",
      args: popupArgs(url, userContextId),
    });
    lazy.GetPageContent.captchaHandoffWindows.set(this.window, {
      conversation,
      traceId: this.#handoff.traceId,
    });
    Services.obs.addObserver(this, "http-on-examine-response");
    Services.obs.addObserver(this, "domwindowclosed");
    Services.obs.addObserver(this, "browser-delayed-startup-finished");
  }

  /**
   * Resolves with the URL of the first page that reads without a captcha, or
   * null if the popup closes first.
   *
   * @type {Promise<?string>}
   */
  get passed() {
    return this.#passed.promise;
  }

  /**
   * Whether the popup is open and still behind the captcha.
   *
   * @type {boolean}
   */
  get waiting() {
    return this.#state === "waiting";
  }

  close() {
    this.window.close();
  }

  skip() {
    if (this.#state === "waiting") {
      this.#state = "skipped";
    }
    this.close();
  }

  observe(subject, topic) {
    switch (topic) {
      case "http-on-examine-response":
        this.#onResponse(subject);
        break;
      case "domwindowclosed":
        if (subject === this.window) {
          this.#onClose();
        }
        break;
      case "browser-delayed-startup-finished":
        if (subject === this.window) {
          this.window.gBrowser.addTabsProgressListener(this);
          if (
            !this.window.gBrowser.selectedBrowser.webProgress.isLoadingDocument
          ) {
            this.#settleThenCheck();
          }
        }
        break;
    }
  }

  onStateChange(browser, webProgress, request, stateFlags) {
    if (
      webProgress.isTopLevel &&
      stateFlags & Ci.nsIWebProgressListener.STATE_STOP &&
      stateFlags & Ci.nsIWebProgressListener.STATE_IS_NETWORK
    ) {
      this.#settleThenCheck();
    }
  }

  /** @param {nsISupports} channel */
  #onResponse(channel) {
    if (
      !(channel instanceof Ci.nsIHttpChannel) ||
      channel.loadInfo.externalContentPolicyType !==
        Ci.nsIContentPolicy.TYPE_DOCUMENT ||
      BrowsingContext.get(channel.loadInfo.browsingContextID)
        ?.topChromeWindow !== this.window
    ) {
      return;
    }
    let mitigated = null;
    try {
      mitigated = channel.getResponseHeader("cf-mitigated");
    } catch {
      // getResponseHeader throws when the response has no such header.
    }
    this.#challenged = mitigated === "challenge";
  }

  #settleThenCheck() {
    if (this.#state !== "waiting") {
      return;
    }
    this.window.clearTimeout(this.#settleTimer);
    this.#settleTimer = this.window.setTimeout(
      () => this.#check(),
      lazy.captchaHandoffSettleMs
    );
  }

  async #check() {
    const browser = this.window.gBrowser.selectedBrowser;
    if (browser.webProgress.isLoadingDocument) {
      return;
    }
    const outcome = await lazy.PageExtractorEvent.trace(
      lazy.PageExtractorEvent.Phase.captchaHandoffCheck,
      {
        traceId: this.#handoff.traceId,
        process: "parent",
        options: { sourceUrl: browser.currentURI.spec },
      },
      event => this.#read(browser, event)
    );
    if (!this.window.closed) {
      Services.obs.notifyObservers(
        this.window,
        "smartwindow-captcha-handoff-checked",
        outcome
      );
    }
  }

  /**
   * @param {MozBrowser} browser - The popup's browser.
   * @param {PageExtractorEvent} event - This read's "captcha-handoff-check",
   *   finished here.
   * @returns {Promise<"challenged"|"blocked"|"passed"|"unreadable">}
   */
  async #read(browser, event) {
    const url = browser.currentURI.spec;
    const protocol = browser.currentURI.scheme;
    if (this.#challenged) {
      event.finish({ status: "challenged" });
      return "challenged";
    }
    if (protocol !== "https" && protocol !== "http") {
      event.finish({ status: "unavailable" });
      return "unreadable";
    }
    if (!isOfferedHost(this.#url, browser.currentURI)) {
      event.finish({ status: "unavailable" });
      return "unreadable";
    }
    let extraction;
    try {
      extraction = await browser.browsingContext.currentWindowGlobal
        .getActor("PageExtractor")
        .getText({ cleanWhitespace: true, detectCaptcha: true }, event.traceId);
    } catch (error) {
      if (error?.name === "BlockedError") {
        event.finish({
          status: "blocked",
          blockReason: error.blockReason,
          captchaType: error.captchaType,
          captchaEvent: error.captchaEvent,
        });
        return "blocked";
      }
      if (this.#state !== "waiting" || this.window.closed) {
        event.finish({ status: "unavailable" });
        return "unreadable";
      }
      lazy.console.error("Could not read the hand-off popup's page", error);
      event.finish({ status: "error", errorName: error?.name });
      return "unreadable";
    }
    if (
      !extraction?.text?.trim() ||
      this.#state !== "waiting" ||
      browser.currentURI.spec !== url
    ) {
      event.finish({ status: "unavailable" });
      return "unreadable";
    }
    this.#state = "passed";
    this.#passed.resolve(url);
    event.finish({ status: "passed" });
    return "passed";
  }

  #onClose() {
    Services.obs.removeObserver(this, "http-on-examine-response");
    Services.obs.removeObserver(this, "domwindowclosed");
    Services.obs.removeObserver(this, "browser-delayed-startup-finished");
    const metric =
      this.#state === "passed"
        ? Glean.smartWindow.captchaHandoffSolved
        : Glean.smartWindow.captchaHandoffAbandoned;
    metric.record({ flow_id: this.#flowId });
    this.#handoff.finish({ status: HANDOFF_CLOSE_STATUSES[this.#state] });
    this.#state = "closed";
    this.#passed.resolve(null);
    this.#onClosed();
  }
}

/**
 * Whether the popup's page is on the offered page's host, the only one whose
 * page the popup hands to the chat, since it loads with the user's cookies.
 * Adding or dropping "www." and moving from http to https still count while
 * both stay on one site: www.github.io and github.io have different owners.
 *
 * @param {string} offeredUrl
 * @param {nsIURI} uri - The popup's page.
 * @returns {boolean}
 */
function isOfferedHost(offeredUrl, uri) {
  const offered = Services.io.newURI(offeredUrl);
  if (
    (uri.scheme !== offered.scheme && uri.scheme !== "https") ||
    uri.port !== offered.port
  ) {
    return false;
  }
  if (uri.asciiHost === offered.asciiHost) {
    return true;
  }
  const withoutWww = host => (host.startsWith("www.") ? host.slice(4) : host);
  if (withoutWww(uri.asciiHost) !== withoutWww(offered.asciiHost)) {
    return false;
  }
  try {
    return (
      Services.eTLD.getSchemelessSite(uri) ===
      Services.eTLD.getSchemelessSite(offered)
    );
  } catch {
    return false;
  }
}

/**
 * Window arguments that open `url` like a clicked link. See _handleURIToLoad
 * in browser-init.js.
 *
 * @param {string} url
 * @param {number} userContextId - The container to open the page in.
 * @returns {nsIMutableArray}
 */
function popupArgs(url, userContextId) {
  const uri = Cc["@mozilla.org/supports-string;1"].createInstance(
    Ci.nsISupportsString
  );
  uri.data = url;
  const contextId = Cc["@mozilla.org/supports-PRUint32;1"].createInstance(
    Ci.nsISupportsPRUint32
  );
  contextId.data = userContextId;
  const args = Cc["@mozilla.org/array;1"].createInstance(Ci.nsIMutableArray);
  for (const arg of [
    uri,
    null,
    null,
    null,
    null,
    contextId,
    null,
    null,
    Services.scriptSecurityManager.createNullPrincipal({ userContextId }),
  ]) {
    args.appendElement(arg);
  }
  return args;
}
