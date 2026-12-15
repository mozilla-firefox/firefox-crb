/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const lazy = XPCOMUtils.declareLazy({
  ASRouter: "resource:///modules/asrouter/ASRouter.sys.mjs",
  Spotlight: "resource:///modules/asrouter/Spotlight.sys.mjs",
  normalizeChatLog:
    "moz-src:///browser/components/aiwindow/ui/modules/ChatUtils.sys.mjs",
  normalizeToolConversation:
    "moz-src:///browser/components/aiwindow/ui/modules/ChatUtils.sys.mjs",
});

export const FeedbackModal = {
  /**
   * @param {MozBrowser} browser
   * @param {string} type - "thumbs-up" or "thumbs-down".
   * @param {object} metadata - Report data to include in feedback.
   * @param {string} [source="chat"] - "chat" or "smartpage".
   */
  async open(browser, type, metadata, source = "chat") {
    await lazy.ASRouter.waitForInitialized;
    const triggerTypes = {
      chat: type,
      smartpage: {
        "thumbs-up": "smartpage-thumbs-up",
        "thumbs-down": "smartpage-thumbs-down",
      }[type],
    };
    const message = await lazy.ASRouter.handleMessageRequest({
      triggerId: "feedbackThumbClick",
      triggerParam: { type: triggerTypes[source] },
      template: "spotlight",
    });
    if (!message) {
      return;
    }
    const clonedMessage = structuredClone(message);
    if (metadata) {
      const toolConversation = lazy.normalizeToolConversation(
        metadata.toolConversation
      );
      const hasPageDataToExclude = !!(
        metadata.chatLogWithoutPageContent || toolConversation
      );
      clonedMessage.content.feedbackData = {
        metadata: metadata.metadata,
        chat: metadata.chatLog,
        chatWithoutPageContent: metadata.chatLogWithoutPageContent,
        tool_conversation: toolConversation,
      };

      for (const screen of clonedMessage.content.screens ?? []) {
        const { tiles } = screen.content ?? {};
        const textboxTile = tiles?.find(t => t.type === "textbox");
        const contentToggleTile = tiles?.find(t => t.type === "content-toggle");

        if (textboxTile && (metadata.chatLog || toolConversation)) {
          textboxTile.data.content = JSON.stringify(
            {
              metadata: metadata.metadata,
              ...lazy.normalizeChatLog(metadata.chatLog),
              tool_conversation: toolConversation,
            },
            null,
            2
          );
          if (textboxTile.header?.title) {
            textboxTile.header.title.string_id = hasPageDataToExclude
              ? "aiwindow-feedback-preview-report-with-page"
              : "aiwindow-feedback-preview-report";
          }
          if (contentToggleTile) {
            contentToggleTile.data.visible = hasPageDataToExclude;
          }
          if (hasPageDataToExclude) {
            textboxTile.data.alternateContent = JSON.stringify(
              {
                metadata: metadata.metadata,
                ...lazy.normalizeChatLog(
                  metadata.chatLogWithoutPageContent || metadata.chatLog
                ),
              },
              null,
              2
            );
          }
        }
      }
    }
    try {
      await lazy.Spotlight.showSpotlightDialog(browser, clonedMessage);
    } catch (e) {
      console.error("Failed to open feedback modal", e);
    }
  },
};
