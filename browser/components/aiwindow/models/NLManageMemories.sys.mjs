/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

/**
 * @import { ChatConversation } from "moz-src:///browser/components/aiwindow/ui/modules/ChatConversation.sys.mjs"
 * @import { SensitiveInfoDetector } from "moz-src:///browser/components/aiwindow/models/memories/SensitiveInfoDetector.sys.mjs"
 */
import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

const MEMORIES_CONSTANTS_URI =
  "moz-src:///browser/components/aiwindow/models/memories/MemoriesConstants.sys.mjs";
const lazy = XPCOMUtils.declareLazy({
  MESSAGE_ROLE:
    "moz-src:///browser/components/aiwindow/models/Conversation.sys.mjs",
  CONVERSATION_USER_REQUEST: MEMORIES_CONSTANTS_URI,
  MAX_MEMORY_SUMMARY_LENGTH: MEMORIES_CONSTANTS_URI,
  MemoriesManager:
    "moz-src:///browser/components/aiwindow/models/memories/MemoriesManager.sys.mjs",
  SensitiveInfoDetector:
    "moz-src:///browser/components/aiwindow/models/memories/SensitiveInfoDetector.sys.mjs",
  console: () =>
    console.createInstance({
      logModule: "Conversation",
      maxLogLevelPref: "browser.smartwindow.conversation.logLevel",
    }),
});

/**
 * An action outcome. Every stage of `run()` produces one of these, and `run()`
 * always resolves to `{ toolResult, uiData, retrievedMemories }`.
 *
 * @typedef {object} ActionOutcome
 * @property {string|object} toolResult - Returned to the model as the tool result.
 * @property {object|null} [uiData] - UI payload for the conversation, or null.
 * @property {Array<object>|null} [retrievedMemories] - Memories retrieved by the action, or null. Used for evaluations.
 * @property {object|null} [telemetry] - Outcome-specific telemetry values, or null.
 */

/**
 * Base class for natural-language memory-management actions.
 * `run()` carries out:
 *   checkPreconditions -> stage -> [requiresConfirmation -> buildConfirmation]
 *     -> commit -> finish (telemetry).
 *
 * Subclasses implement `stage`, `commit`, and `undo`, and may override
 * `requiresConfirmation`/`buildConfirmation` to short-circuit before mutating
 * anything. `commit` performs the mutation and returns the final
 * `ActionOutcome` directly (including its own telemetry).
 *
 * Temporary: Confirmation UI and telemetry are not yet wired for memory actions:
 * `buildConfirmation` returns a plain message and `sendTelemetry` is a no-op.
 */
class MemoryToolAction {
  /** @type {SensitiveInfoDetector|null} Created on first use, shared by all actions. */
  static #sensitiveInfoDetector = null;

  /**
   * @param {...string} texts
   * @returns {boolean} True if any text matches a PII or financial pattern.
   */
  containsSensitiveInfo(...texts) {
    MemoryToolAction.#sensitiveInfoDetector ??=
      new lazy.SensitiveInfoDetector();
    return texts.some(text =>
      MemoryToolAction.#sensitiveInfoDetector.containsSensitiveInfo(text)
    );
  }

  /**
   * @param {object} params - Tool parameters, shape defined by the subclass.
   * @param {ChatConversation} conversation
   */
  constructor(params, conversation) {
    this.params = params;
    this.conversation = conversation;
  }

  async run() {
    // Note, this will be removed once the confirmation UI is implemented.
    const blocked = await this.checkPreconditions();
    if (blocked) {
      return this.finish(blocked);
    }

    const staged = await this.stage();
    if (staged.outcome) {
      return this.finish(staged.outcome);
    }

    // This will be correctly implemented once the confirmation UI is implemented.
    // Right now, it will always return false, so the confirmation step is skipped.
    if (this.requiresConfirmation(staged)) {
      return this.finish(this.buildConfirmation(staged));
    }

    const outcome = await this.commit(staged);
    return this.finish(outcome);
  }

  /**
   * This is a temporary stand-in prior to confirmation; the
   * eventual behavior is to prompt the user to confirm the action instead.
   *
   * @returns {Promise<ActionOutcome | null>}
   *  A confirmation-style outcome when blocked, otherwise null.
   */
  async checkPreconditions() {
    if (this.conversation.securityProperties.untrustedInput) {
      return {
        toolResult:
          "Error: This action needs confirmation because the conversation contains untrusted content. " +
          "Memory changes that require confirmation are not supported yet, so no changes were made.",
        uiData: null,
      };
    }
    return null;
  }

  /**
   * Single exit funnel: records telemetry (when present) and normalizes the
   * outcome into the `{ toolResult, uiData, retrievedMemories }` shape callers expect.
   *
   * @param {ActionOutcome} outcome
   * @returns {{ toolResult: string|object, uiData: object|null, retrievedMemories: Array<object>|null }}
   */
  finish(outcome) {
    if (outcome.telemetry) {
      this.sendTelemetry(outcome.telemetry);
    }
    return {
      toolResult: outcome.toolResult,
      uiData: outcome.uiData ?? null,
      retrievedMemories: outcome.retrievedMemories ?? null,
    };
  }

  /**
   * Retrieves the most recent user message from the conversation, to check
   * for PII before a memory write.
   *
   * @returns {string} The most recent user message, or an empty string.
   */
  getMostRecentUserMessage() {
    const message = this.conversation.messages.findLast(
      entry => entry.role === lazy.MESSAGE_ROLE.USER
    );
    return message?.content?.body ?? "";
  }

  /**
   * Provenance for a memory write: the conversation the tool was called in.
   *
   * @returns {{history_source_ids: Array<string>, conversation_source_ids: Array<string>}}
   */
  getSourceIds() {
    return {
      history_source_ids: [],
      conversation_source_ids: this.conversation.id
        ? [this.conversation.id]
        : [],
    };
  }

  /**
   * Telemetry sink. Plumbing only for now: memory tool telemetry events are not
   * yet defined. When they are, record `telemetry` here, modeling this on
   * ManageTabsAction's per-exit `recordBrowserActionComplete`.
   *
   * @param {object} _telemetry
   */
  sendTelemetry(_telemetry) {}

  async stage() {
    throw new Error("abstract");
  }
  async commit(_staged) {
    throw new Error("abstract");
  }

  /**
   * Reverses the effect of a prior successful `commit()`. Relies on state captured
   * during `commit()`, so it must be called on the same instance. This is a
   * separate reversal entry point (not invoked from `run()`), to be wired to a
   * confirmation/result UI later.
   *
   * @returns {Promise<{ ok: boolean, affectedCount: number }>}
   */
  async undo() {
    throw new Error("abstract");
  }

  // To be implemented
  requiresConfirmation(_staged) {
    return false;
  }

  buildConfirmation(staged) {
    return {
      toolResult: {
        description: `The following action was staged. User confirmation is required to commit.`,
        pending: true,
        action: "add_memory",
        memory: staged,
      },
      uiData: null,
      telemetry: null,
    };
  }
}

/**
 * Saves a memory the user explicitly asked to be remembered. The
 * model-inferred `containsPersonallyIdentifiableInfo` flag blocks the save.
 * Empty summaries are also blocked.
 */
export class AddMemoryAction extends MemoryToolAction {
  /** @type {object|null} The stored memory this action saved, after any edit. */
  savedMemory = null;

  async stage() {
    if (this.params.containsPersonallyIdentifiableInfo) {
      return {
        outcome: {
          toolResult:
            "Error: Failed to save memory: Memory contains personally identifiable information.",
          uiData: null,
          telemetry: { result: "failure", affectedCount: 0 },
        },
      };
    }
    const checked = this.checkSummary(this.params.memorySummary);
    if (checked.outcome) {
      return checked;
    }

    let candidateMemory = {
      memory_summary: checked.summary,
      reasoning: "User requested.",
      source_ids: this.getSourceIds(),
      sources: [lazy.CONVERSATION_USER_REQUEST],
    };

    return candidateMemory;
  }

  async commit(staged) {
    const { persistedMemories } = await lazy.MemoriesManager.saveMemories(
      Array.of(staged)
    );
    if (!persistedMemories.length) {
      return {
        toolResult: "Error: Failed to save memory: Memory was not saved.",
      };
    }
    const [memory] = persistedMemories;

    lazy.MemoriesManager.enrichExistingMemory(
      memory.id,
      staged.memory_summary
    ).catch(e => lazy.console.error("[Tool] addMemory classify failed", e));
    this.savedMemory = memory;

    lazy.console.log("[Tool] addMemory", memory);
    // Echoes the summary the user just provided, not stored content retrieved
    // from the store, so this stays non-private.
    return {
      toolResult: `Memory saved: "${memory.memory_summary}"`,
      telemetry: { result: "success", affectedCount: 1 },
    };
  }

  /**
   * Checks a summary before it is staged or used to edit the saved memory.
   *
   * @param {*} memorySummary
   * @returns {{ summary: string } | { outcome: ActionOutcome }}
   *   The trimmed and truncated summary, or a failure outcome.
   */
  checkSummary(memorySummary) {
    if (typeof memorySummary !== "string" || !memorySummary.trim()) {
      return {
        outcome: {
          toolResult: "Error: Failed to save memory: Memory summary is empty.",
          uiData: null,
          telemetry: { result: "failure", affectedCount: 0 },
        },
      };
    }

    // Hard-truncate independently of the schema's maxLength: the stored summary is
    // later treated as trusted context, so bound any payload that survives.
    const summary = memorySummary
      .trim()
      .slice(0, lazy.MAX_MEMORY_SUMMARY_LENGTH);

    // The chat message that triggered this tool, used as a second input to the
    // PII detector.
    const message = this.getMostRecentUserMessage();

    // Structured PII/financial pattern detection.
    if (this.containsSensitiveInfo(summary, message)) {
      return {
        outcome: {
          toolResult:
            "Error: Failed to save memory: Memory contains personally identifiable information.",
          uiData: null,
          telemetry: { result: "failure", affectedCount: 0 },
        },
      };
    }
    return { summary };
  }

  /**
   * Replaces the saved memory's summary. Undo then removes the edited memory.
   *
   * @param {string} memorySummary
   * @returns {Promise<{ ok: true, memory: object } | { ok: false, reason: string }>}
   */
  async edit(memorySummary) {
    if (!this.savedMemory) {
      return { ok: false, reason: "No saved memory to edit." };
    }
    const checked = this.checkSummary(memorySummary);
    if (checked.outcome) {
      return { ok: false, reason: checked.outcome.toolResult };
    }
    const memory = await lazy.MemoriesManager.editMemorySummary(
      this.savedMemory,
      checked.summary
    );
    if (!memory) {
      return {
        ok: false,
        reason: "A memory with that summary already exists.",
      };
    }
    this.savedMemory = memory;
    lazy.MemoriesManager.enrichExistingMemory(memory.id, checked.summary).catch(
      e => lazy.console.error("[Tool] addMemory classify failed", e)
    );
    return { ok: true, memory };
  }

  /**
   * Soft-deletes the saved memory. A later undo has nothing left to remove.
   *
   * @returns {Promise<{ ok: boolean, affectedCount: number }>}
   */
  async delete() {
    if (!this.savedMemory) {
      return { ok: false, affectedCount: 0 };
    }
    const memory = await lazy.MemoriesManager.softDeleteMemoryById(
      this.savedMemory.id
    );
    this.savedMemory = null;
    return { ok: !!memory, affectedCount: memory ? 1 : 0 };
  }

  async undo() {
    return this.delete();
  }
}

/**
 * Entry point for the add_memory tool.
 *
 * @param {{ memorySummary: string, containsPersonallyIdentifiableInfo: boolean }} params
 * @param {ChatConversation} conversation
 * @returns {Promise<{ toolResult: string, uiData: object|null }>}
 */
export async function addMemoryAction(params, conversation) {
  return new AddMemoryAction(params, conversation).run();
}
