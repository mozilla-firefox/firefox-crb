/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  classMap,
  html,
  nothing,
  repeat,
} from "chrome://global/content/vendor/lit.all.mjs";
import {
  componentTypeName,
  showsFocusRing,
} from "chrome://browser/content/aiwindow/modules/AITabUtils.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-block-menu.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-header.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-list.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-timeline.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-table.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-highlights.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-image.mjs";

// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-error.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-footer.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://browser/content/aiwindow/components/aitab-text-block.mjs";

// The same names the child and parent actors use, so a message can be traced
// straight through without a translation table.
const GET_PAGE_EVENT = "AITab:GetPage";
const GET_PAGE_INFO_EVENT = "AITab:GetPageInfo";
const HYDRATE_PAGE_EVENT = "AITab:HydratePage";
const GET_HEADING_FONT_EVENT = "AITab:GetHeadingFont";
const DELETE_PAGE_EVENT = "AITab:DeletePage";

const STATE_LOADING = "loading";
const STATE_READY = "ready";
const STATE_UNAVAILABLE = "unavailable";
const STATE_ERROR = "error";
const STATE_EDITING = "editing";
const STATE_APPLYING = "applying";

/** A copy of the page arrived, on first load or from a refresh. */
const ACTION_LOADED = "loaded";
/** There is no page: it does not exist, or it was deleted. */
const ACTION_MISSING = "missing";
/** Loading, refreshing or deleting the page threw. */
const ACTION_FAILED = "failed";
const ACTION_EDIT = "edit";
const ACTION_CANCEL = "cancel";
const ACTION_SAVE = "save";
/** The staged changes finished saving. */
const ACTION_APPLIED = "applied";
const ACTION_DISCONNECTED = "disconnected";

/**
 * The state each action leads to from each state. An action a state does not
 * list leaves the page in that state.
 */
const TRANSITIONS = {
  [STATE_LOADING]: {
    [ACTION_LOADED]: STATE_READY,
    [ACTION_MISSING]: STATE_UNAVAILABLE,
    [ACTION_FAILED]: STATE_ERROR,
  },
  [STATE_READY]: {
    [ACTION_EDIT]: STATE_EDITING,
    [ACTION_MISSING]: STATE_UNAVAILABLE,
    [ACTION_FAILED]: STATE_ERROR,
    [ACTION_DISCONNECTED]: STATE_LOADING,
  },
  [STATE_UNAVAILABLE]: {
    [ACTION_LOADED]: STATE_READY,
    [ACTION_FAILED]: STATE_ERROR,
    [ACTION_DISCONNECTED]: STATE_LOADING,
  },
  [STATE_ERROR]: {
    [ACTION_LOADED]: STATE_READY,
    [ACTION_MISSING]: STATE_UNAVAILABLE,
    [ACTION_DISCONNECTED]: STATE_LOADING,
  },
  // A refresh keeps the page in edit mode with its staged changes, whether
  // it brings a copy of the page or fails.
  [STATE_EDITING]: {
    [ACTION_CANCEL]: STATE_READY,
    [ACTION_SAVE]: STATE_APPLYING,
    [ACTION_MISSING]: STATE_UNAVAILABLE,
    [ACTION_DISCONNECTED]: STATE_LOADING,
  },
  [STATE_APPLYING]: {
    [ACTION_APPLIED]: STATE_READY,
    [ACTION_MISSING]: STATE_UNAVAILABLE,
    [ACTION_DISCONNECTED]: STATE_LOADING,
  },
};

// The time the design gives a block to slide or to close up, and to fade.
const BLOCK_SLIDE_MS = 200;
const BLOCK_FADE_MS = 120;
const BLOCK_SLIDE_ID = "aitab-block-slide";

/**
 * Page data received from the parent actor.
 *
 * @typedef {import("../../actors/AITabParent.sys.mjs").AITabData} AITabData
 */

/**
 * A new title for the page.
 *
 * @typedef {object} TitleChange
 * @property {"title"} type - The kind of edit.
 * @property {string} title - The new page title.
 */

/**
 * A change requested from the assistant.
 *
 * @typedef {object} AskChange
 * @property {"ask"} type - The kind of edit.
 */

/**
 * The blocks the page keeps, in the order it shows them.
 *
 * @typedef {object} BlocksChange
 * @property {"blocks"} type - The kind of edit.
 * @property {number[]} order - Each block's place in the stored page's
 *   `children`.
 */

/**
 * An edit made in edit mode, held until the page is saved.
 *
 * @typedef {TitleChange | AskChange | BlocksChange} StagedChange
 */

/**
 * A block the page shows below its header.
 *
 * @typedef {object} ShownBlock
 * @property {number} index - The block's place in the stored page's
 *   `children`.
 * @property {object} block - The block's config.
 * @property {TemplateResult} markup - What the block renders as.
 * @property {boolean} closing - Whether the block was deleted, and only
 *   shows until the space it took has closed up.
 */

/**
 * @param {object} block - The config of a block below the header.
 * @returns {string} The title the block shows, or "" when it has none.
 */
function blockTitle(block) {
  return block.title || block.lead || "";
}

function reducesMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Root component for about:smartpage. Looks up the page config for the
 * generated page named in the page URL and renders it.
 *
 * @property {AITabData|null} page - Page config to render, or null when there is none.
 * @property {"loading"|"ready"|"unavailable"|"error"|"editing"|"applying"} status -
 *   Determines which page state is rendered. Reflected as an attribute.
 *   "editing" and "applying" show a ready page in edit mode, "applying" while
 *   its staged changes are being saved.
 */
export class AITabPage extends MozLitElement {
  #renderers;
  /** @type {StagedChange[]} */
  #stagedChanges = [];
  /** @type {WeakMap<object, number[]>} */
  #blockKeys = new WeakMap();
  /** A key no place can have, for a place whose own is taken. */
  #spareBlockKey = -1;
  /** @type {?object[]} The `children` that #keys was made for. */
  #keyedChildren = null;
  /** @type {number[]} The key of each of #keyedChildren. */
  #keys = [];
  /**
   * The deleted blocks that still show while they close up, by their place in
   * the stored page's `children`. `at` is where the block shows among the
   * blocks, and stays put while others move around it; `blockSize` is how
   * tall the block was.
   *
   * @type {Map<number, {at: number, blockSize: number, animations: Animation[]}>}
   */
  #closing = new Map();
  #headerSizeObserver = new ResizeObserver(([entry]) => {
    document.documentElement.style.setProperty(
      "--aitab-header-floating-block-size",
      `${entry.borderBoxSize[0].blockSize}px`
    );
  });

  static properties = {
    page: { type: Object },
    status: { type: String, reflect: true },
  };

  constructor() {
    super();
    this.page = null;
    this.status = STATE_LOADING;

    this.#renderers = new Map();
    this.#renderers.set("highlights", this.#renderHighlights.bind(this));
    this.#renderers.set("sourcelinks", this.#renderSourceLinks.bind(this));
    this.#renderers.set("textblock", this.#renderTextBlock.bind(this));
    this.#renderers.set("rankedtable", this.#renderRankedTable.bind(this));
    this.#renderers.set("cards", this.#renderCards.bind(this));
    this.#renderers.set("timeline", this.#renderTimeline.bind(this));
    this.#renderers.set("list", this.#renderList.bind(this));
  }

  connectedCallback() {
    super.connectedCallback();
    this.#loadPage();
  }

  disconnectedCallback() {
    super.disconnectedCallback();

    this.#transition(ACTION_DISCONNECTED);
    this.page = null;

    window.removeEventListener(
      "AITab:RefreshPageData",
      this.#onRefreshPageData
    );
  }

  get #inEditMode() {
    return this.status == STATE_EDITING || this.status == STATE_APPLYING;
  }

  /**
   * Moves the page to the state an action leads to, and throws away the
   * staged changes when that leaves edit mode.
   *
   * @param {string} action - One of the ACTION_* constants.
   */
  #transition(action) {
    const next = TRANSITIONS[this.status][action];
    if (!next) {
      return;
    }

    const wasInEditMode = this.#inEditMode;
    this.status = next;
    if (wasInEditMode && !this.#inEditMode) {
      this.#stagedChanges = [];
      this.#stopClosingBlocks();
    }
  }

  #stopClosingBlocks() {
    for (const { animations } of this.#closing.values()) {
      animations.forEach(animation => animation.cancel());
    }
    this.#closing.clear();
  }

  /**
   * @returns {number} The place of the header in the page's `children`, or -1
   *   when the page has none.
   */
  get #headerIndex() {
    return (this.page.children ?? []).findIndex(
      child => child.component === "Header"
    );
  }

  updated(changedProperties) {
    if (!changedProperties.has("status")) {
      return;
    }

    // The header floats over the page in edit mode, so the document has to
    // know how much of what it scrolls to the header would cover.
    this.#headerSizeObserver.disconnect();
    const header =
      this.#inEditMode && this.shadowRoot.querySelector("aitab-header");
    if (header) {
      this.#headerSizeObserver.observe(header);
    } else {
      document.documentElement.style.removeProperty(
        "--aitab-header-floating-block-size"
      );
    }
  }

  /**
   * The edits staged since edit mode was entered, oldest first.
   *
   * @returns {StagedChange[]}
   */
  get stagedChanges() {
    return structuredClone(this.#stagedChanges);
  }

  /**
   * Holds an edit until the page is saved. Leaving edit mode without saving
   * throws it away.
   *
   * @param {StagedChange} change
   */
  stageChange(change) {
    if (this.status != STATE_EDITING) {
      throw new Error("Changes can only be staged while editing");
    }

    const staged = structuredClone(change);
    switch (staged.type) {
      case "title":
        this.#stageTitle(staged);
        break;
      case "blocks":
        this.#stageBlocks(staged);
        break;
      case "ask":
        this.#stagedChanges = [...this.#stagedChanges, staged];
        break;
      default:
        throw new Error(`Unknown staged change type: ${staged.type}`);
    }
    this.requestUpdate();
  }

  /**
   * Holds one title at most, and none when it is the stored page's own.
   *
   * @param {TitleChange} change
   */
  #stageTitle(change) {
    if (typeof change.title != "string") {
      throw new Error("A title change needs a title");
    }

    const staged = this.#stagedChanges.filter(({ type }) => type != "title");
    if (change.title != this.page.children[this.#headerIndex].title) {
      staged.push(change);
    }
    this.#stagedChanges = staged;
  }

  /**
   * Holds one arrangement of the blocks at most, and none when it is the
   * stored page's own.
   *
   * @param {BlocksChange} change - It can only keep blocks the stored page
   *   has, each once.
   */
  #stageBlocks(change) {
    const stored = this.#storedOrder;
    if (
      !Array.isArray(change.order) ||
      new Set(change.order).size != change.order.length ||
      !change.order.every(index => stored.includes(index))
    ) {
      throw new Error("A blocks change can only keep stored blocks, each once");
    }

    const staged = this.#stagedChanges.filter(({ type }) => type != "blocks");
    const isStored =
      change.order.length == stored.length &&
      change.order.every((index, position) => index == stored[position]);
    if (!isStored) {
      staged.push(change);
    }
    this.#stagedChanges = staged;
  }

  /**
   * @returns {number[]} The place of each block in the stored page's
   *   `children`. The header is not one of them.
   */
  get #storedOrder() {
    const headerIndex = this.#headerIndex;
    return (this.page.children ?? [])
      .map((_, index) => index)
      .filter(index => index != headerIndex);
  }

  /**
   * @returns {number[]} The blocks to show, in order, each as its place in
   *   the stored page's `children`.
   */
  get #blockOrder() {
    const staged = this.#stagedChanges.find(({ type }) => type == "blocks");
    return staged?.order ?? this.#storedOrder;
  }

  /**
   * @returns {AITabData} The page with the staged title, if any, in its
   *   header, and with its blocks as they are staged.
   */
  #pageWithStagedChanges() {
    const staged = this.#stagedChanges.some(
      ({ type }) => type == "title" || type == "blocks"
    );
    if (!staged) {
      return this.page;
    }

    const stored = this.page.children;
    return {
      ...this.page,
      children: [
        ...(this.#headerIndex == -1 ? [] : [this.#stagedHeader()]),
        ...this.#blockOrder.map(index => stored[index]),
      ],
    };
  }

  /**
   * @returns {object} The page's header, with the staged title if there is
   *   one.
   */
  #stagedHeader() {
    const header = this.page.children[this.#headerIndex];
    const staged = this.#stagedChanges.find(({ type }) => type == "title");
    return staged ? { ...header, title: staged.title } : header;
  }

  /**
   * @param {number} index - A block's place in the stored page's `children`.
   * @returns {number} The key the block is rendered under.
   */
  #blockKey(index) {
    const { children } = this.page;
    if (this.#keyedChildren != children) {
      const places = new Map();
      const keys = children.map(block => {
        const nth = places.get(block) ?? 0;
        places.set(block, nth + 1);
        if (!this.#blockKeys.has(block)) {
          this.#blockKeys.set(block, []);
        }
        return { blockKeys: this.#blockKeys.get(block), nth };
      });
      // The keys blocks have are kept before any is given out.
      const taken = new Set(keys.map(({ blockKeys, nth }) => blockKeys[nth]));
      this.#keys = keys.map(({ blockKeys, nth }, place) => {
        if (blockKeys[nth] === undefined) {
          blockKeys[nth] = taken.has(place) ? this.#spareBlockKey-- : place;
          taken.add(blockKeys[nth]);
        }
        return blockKeys[nth];
      });
      this.#keyedChildren = children;
    }
    return this.#keys[index];
  }

  /**
   * Moves a block past the one shown above or below it, and says where that
   * puts it.
   *
   * @param {CustomEvent<{by: number}>} event - What the block's menu asked
   *   for: -1 moves the block up and 1 moves it down.
   * @param {ShownBlock[]} shown
   * @param {number} position - The place of the block in `shown`.
   */
  async #moveBlock({ target: menu, detail: { by } }, shown, position) {
    const other = shown[position + by];
    if (!other) {
      this.#announce(
        by < 0 ? "aitab-block-already-first" : "aitab-block-already-last"
      );
      return;
    }

    const { index, block } = shown[position];
    const order = [...this.#blockOrder];
    const from = order.indexOf(index);
    const to = order.indexOf(other.index);
    [order[from], order[to]] = [order[to], order[from]];
    const focusOptions = { preventScroll: !showsFocusRing(menu) };
    const offsets = reducesMotion() ? null : this.#blockOffsets();
    this.stageChange({ type: "blocks", order });

    // Moving the block's elements can take focus from the arrow.
    await this.updateComplete;
    await menu.focusButton(by < 0 ? "move-up" : "move-down", focusOptions);
    if (offsets) {
      this.#slideBlocks(offsets);
    }

    const title = blockTitle(block);
    this.#announce(title ? "aitab-block-moved" : "aitab-block-moved-untitled", {
      title,
      position: position + by + 1,
      total: shown.length,
    });
  }

  /**
   * @returns {Map<HTMLElement, number>} How far down the document each block
   *   shows.
   */
  #blockOffsets() {
    return new Map(
      Array.from(
        this.shadowRoot.querySelectorAll(
          ".aitab-block:not(.aitab-block-closing)"
        ),
        block => [block, block.getBoundingClientRect().top + window.scrollY]
      )
    );
  }

  /**
   * Slides the blocks from where they showed to where they are now.
   *
   * @param {Map<HTMLElement, number>} from - What #blockOffsets gave before
   *   the blocks changed places.
   */
  #slideBlocks(from) {
    // A block that is still sliding starts again from where it has got to.
    for (const block of from.keys()) {
      block
        .getAnimations()
        .find(({ id }) => id == BLOCK_SLIDE_ID)
        ?.cancel();
    }

    const easing = getComputedStyle(this).getPropertyValue(
      "--motion-easing-emphasized"
    );
    for (const [block, offset] of this.#blockOffsets()) {
      const distance = from.get(block) - offset;
      if (distance) {
        block.animate(
          { translate: [`0 ${distance}px`, "0"] },
          { id: BLOCK_SLIDE_ID, duration: BLOCK_SLIDE_MS, easing }
        );
      }
    }
  }

  /**
   * Removes a block from the page and moves focus to the block that follows
   * it, or to the header once no block is left.
   *
   * @param {CustomEvent} event - What the block's menu asked for.
   * @param {ShownBlock[]} shown
   * @param {number} position - The place of the block in `shown`.
   */
  async #deleteBlock({ target: menu }, shown, position) {
    const { index } = shown[position];
    const focusOptions = { preventScroll: !showsFocusRing(menu) };
    const order = this.#blockOrder;
    const section = menu.parentElement;
    if (!reducesMotion()) {
      this.#closing.set(index, {
        at: this.#shownOrder().indexOf(index),
        blockSize: section.offsetHeight,
        animations: [],
      });
    }
    this.stageChange({
      type: "blocks",
      order: order.filter(kept => kept != index),
    });

    await this.updateComplete;
    const menus = this.shadowRoot.querySelectorAll("aitab-block-menu");
    const next = menus[position] ?? menus[position - 1];
    if (next) {
      next.focusButton("ask", focusOptions);
    } else {
      this.shadowRoot
        .querySelector("aitab-header")
        ?.focusFirstAction(focusOptions);
    }
    if (this.#closing.has(index)) {
      await this.#closeBlock(index, section);
    }
  }

  /**
   * Closes up the space a deleted block took, then stops showing the block.
   *
   * @param {number} index - The block's place in the stored page's
   *   `children`.
   * @param {HTMLElement} section - The element the block shows in.
   */
  async #closeBlock(index, section) {
    const closing = this.#closing.get(index);
    const style = getComputedStyle(this);
    closing.animations.push(
      // A transform would leave the blocks below where they are.
      section.animate(
        {
          blockSize: [`${closing.blockSize}px`, "0"],
          marginBlockEnd: ["0", "calc(-1 * var(--aitab-section-gap))"],
        },
        {
          duration: BLOCK_SLIDE_MS,
          easing: style.getPropertyValue("--motion-easing-emphasized"),
          fill: "forwards",
        }
      ),
      section.animate(
        { opacity: [1, 0] },
        {
          duration: BLOCK_FADE_MS,
          easing: style.getPropertyValue("--motion-easing-standard"),
          fill: "forwards",
        }
      )
    );
    await Promise.allSettled(
      closing.animations.map(animation => animation.finished)
    );

    // Leaving edit mode meanwhile has brought the block back.
    if (this.#closing.get(index) == closing) {
      this.#closing.delete(index);
      // The blocks still closing up below it move up into its place.
      for (const other of this.#closing.values()) {
        if (other.at > closing.at) {
          other.at--;
        }
      }
      this.requestUpdate();
    }
  }

  /**
   * Has screen readers read a message out.
   *
   * @param {string} id - The message.
   * @param {object} [args] - Arguments of the message.
   */
  async #announce(id, args) {
    document.ariaNotify(await document.l10n.formatValue(id, args));
  }

  /**
   * Leaves edit mode keeping the staged changes. They are shown but not
   * stored, so loading the page again brings the stored one back.
   */
  #saveStagedChanges() {
    this.page = this.#pageWithStagedChanges();
    this.#transition(ACTION_SAVE);
    this.#transition(ACTION_APPLIED);
  }

  /**
   * Fetches the heading font from the parent and installs it. The page does
   * not wait for this: headings use the fallback fonts until the face is
   * added, and keep them if it fails. The returned status is recorded with
   * the view and does not change what the page shows.
   *
   * @returns {Promise<"ready"|"unavailable"|"error">}
   */
  async #loadHeadingFont() {
    try {
      const response = await this.#request(GET_HEADING_FONT_EVENT);
      const buffer = response?.font;
      if (!buffer) {
        return "unavailable";
      }
      // The name comes from aitab-base.css, so the CSS and the face match.
      const family = getComputedStyle(document.documentElement)
        .getPropertyValue("--aitab-heading-font-family")
        .trim();
      const face = new FontFace(family, buffer, {
        weight: "600",
      });
      await face.load();
      document.fonts.add(face);
      return "ready";
    } catch (error) {
      console.error("Failed to load the AI Tab heading font:", error);
      return "error";
    }
  }

  /**
   * Unique name of the generated page to render, taken from the page URL. It
   * is an opaque key for the parent process to look up, never a path.
   *
   * @returns {?string}
   */
  get pageName() {
    return new URLSearchParams(window.location.search).get("page");
  }

  /**
   * Whether this is an ai: AITab document, which reads its page from its
   * own origin rather than receiving it from the parent.
   *
   * @returns {boolean}
   */
  get #isAITabDocument() {
    return window.location.protocol == "ai:";
  }

  /**
   * Handles the AITab:RefreshPageData event so the page can be refreshed. A
   * AITab document is told to refresh without data, and reads its page again.
   *
   * @param {CustomEvent<?AITabData>} event - Updated page data from the parent actor.
   */
  #onRefreshPageData = async event => {
    try {
      const page = this.#isAITabDocument
        ? await this.#fetchAITabPage()
        : event.detail;
      // Another version of the page has other blocks in the staged places. The
      // same version is only sent again to an about: page, once its images
      // have thumbnails.
      if (this.#isAITabDocument || page?.updatedAt != this.page?.updatedAt) {
        this.#stagedChanges = this.#stagedChanges.filter(
          ({ type }) => type != "blocks"
        );
        this.#stopClosingBlocks();
      }
      this.page = page;
      this.#transition(this.page ? ACTION_LOADED : ACTION_MISSING);
    } catch (error) {
      console.error("Failed to refresh AI Tab page:", error);
      this.#transition(ACTION_FAILED);
    }
  };

  /**
   * Reads the page of a AITab document from its own URL, has the parent
   * prepare it for rendering, and asks the parent for its presentation
   * details.
   *
   * @returns {Promise<AITabData>}
   */
  async #fetchAITabPage() {
    const [response, info] = await Promise.all([
      fetch(window.location.href),
      this.#request(GET_PAGE_INFO_EVENT),
    ]);
    if (!response.ok) {
      throw new Error(`Could not load the AITab document: ${response.status}`);
    }
    const { components } = await response.json();
    const { page } = await this.#request(HYDRATE_PAGE_EVENT, {
      surface: components?.surface,
    });
    return {
      ...page,
      createdAtLabel: info?.createdAtLabel ?? "",
      editable: info?.editable ?? false,
      editModeEnabled: info?.editModeEnabled ?? false,
    };
  }

  /**
   * Asks the parent for the page named in the about:smartpage URL.
   *
   * @returns {Promise<?AITabData>} Null when the URL names no page or the
   *   page does not exist.
   */
  async #requestPage() {
    if (!this.pageName) {
      return null;
    }

    const response = await this.#request(GET_PAGE_EVENT);
    if (!response?.success) {
      throw new Error(response?.error ?? "No response from the parent process");
    }
    return response.page ?? null;
  }

  /**
   * Loads the page data for the Smart Page and loads the
   * custom font for Smart Page. Triggers a view telemetry
   * event.
   *
   * @returns {Promise<void>} Resolves after loading the page and recording its view.
   */
  async #loadPage() {
    window.addEventListener("AITab:RefreshPageData", this.#onRefreshPageData);

    let font = "unavailable";
    try {
      this.#loadHeadingFont().then(fontStatus => {
        font = fontStatus;
      });
      this.page = this.#isAITabDocument
        ? await this.#fetchAITabPage()
        : await this.#requestPage();
      this.#transition(this.page ? ACTION_LOADED : ACTION_MISSING);
    } catch (error) {
      console.error("Failed to load AI Tab page:", error);
      this.#transition(ACTION_FAILED);
    } finally {
      const outcome = this.status;
      await this.updateComplete;
      this.dispatchEvent(
        new CustomEvent("AITab:RecordView", {
          bubbles: true,
          detail: { outcome, font },
        })
      );
    }
  }

  /**
   * Deletes this page, and with it the conversation that produced it. The
   * page stays open showing the unavailable state rather than closing the
   * tab, so the deletion is visible.
   */
  async #deletePage() {
    const response = await this.#request(DELETE_PAGE_EVENT);
    if (!response?.success) {
      throw new Error(response?.error ?? "No response from the parent process");
    }

    this.page = null;
    this.#transition(ACTION_MISSING);
  }

  /**
   * Sends a request to the AITab actor and waits for its answer.
   *
   * @param {string} eventType - Request event the child actor listens for.
   * @param {object} [detail] - Payload forwarded to the parent actor.
   * @returns {Promise<object>} Resolves with the parent actor's response.
   */
  #request(eventType, detail = null) {
    return new Promise((resolve, reject) => {
      const onResponse = event => {
        this.removeEventListener(`${eventType}:Error`, onError);
        resolve(event.detail);
      };
      const onError = event => {
        this.removeEventListener(`${eventType}:Response`, onResponse);
        reject(new Error(event.detail?.error || "The request failed"));
      };

      this.addEventListener(`${eventType}:Response`, onResponse, {
        once: true,
      });
      this.addEventListener(`${eventType}:Error`, onError, { once: true });

      this.dispatchEvent(new CustomEvent(eventType, { bubbles: true, detail }));
    });
  }

  #renderHeader(header) {
    // The title is what shows up for this page in history and in the tab
    // strip, so a title staged in edit mode waits there until it is saved.
    if (header.title && !this.#inEditMode) {
      document.title = header.title;
    }

    const editable = this.page?.editable ?? true;

    // The header block leaves `eyebrow` blank; the run date comes from the
    // stored page, already formatted and localized by AITabParent.
    return html`
      <aitab-header
        data-aitab-component=${componentTypeName(header)}
        .createdAt=${this.page?.createdAtLabel ?? ""}
        .editable=${editable}
        .canEdit=${editable && !!this.page?.editModeEnabled}
        .editing=${this.#inEditMode}
        .applying=${this.status == STATE_APPLYING}
        .pendingRequests=${this.#stagedChanges.filter(
          ({ type }) => type == "ask"
        ).length}
        .title=${header.title ?? ""}
        .references=${header.references?.items ?? []}
        @aitab-header:edit=${() => this.#transition(ACTION_EDIT)}
        @aitab-header:cancel=${() => this.#transition(ACTION_CANCEL)}
        @aitab-header:save=${() => this.#saveStagedChanges()}
        @aitab-header:title-change=${event =>
          this.stageChange({ type: "title", title: event.detail.title })}
        @aitab-page-actions:delete=${() => {
          this.#deletePage().catch(error => {
            console.error("Failed to delete AI Tab page:", error);
            this.#transition(ACTION_FAILED);
          });
        }}
      ></aitab-header>
    `;
  }

  #renderHighlights(highlights) {
    return html`<aitab-highlights
      .title=${highlights.title}
      .items=${highlights.items}
    ></aitab-highlights>`;
  }

  // TODO: Bug 2075400 - SourceLinks appear in multiple components
  // and can also appear as a child based on the schema
  // we should extract these as a component
  #renderSourceLinks(_sourceLinks) {
    return nothing;
  }

  #renderTextBlock(textBlock) {
    return html`<aitab-text-block
      .heading=${textBlock.lead ?? ""}
      .paragraphs=${textBlock.paragraphs ?? []}
      .references=${textBlock.references ?? []}
      .image=${textBlock.image ?? null}
      image-position=${textBlock.image_position ?? "left"}
    ></aitab-text-block>`;
  }

  #renderRankedTable(rankedTable) {
    return html`<aitab-table
      .heading=${rankedTable.title}
      .description=${rankedTable.description}
      .columns=${rankedTable.columns}
      .rows=${rankedTable.rows}
    ></aitab-table>`;
  }

  #renderCards(_cards) {
    return nothing;
  }

  #renderTimeline(timeline) {
    return html`<aitab-timeline
      .title=${timeline.title ?? ""}
      description=${timeline.description ?? ""}
      .items=${timeline.items ?? []}
    ></aitab-timeline>`;
  }

  #renderList(list) {
    return html`<aitab-list
      .title=${list.title ?? ""}
      description=${list.description ?? ""}
      .groups=${list.groups ?? []}
      layout=${list.layout ?? "column"}
    ></aitab-list>`;
  }

  #renderStatus() {
    switch (this.status) {
      case STATE_LOADING:
        return nothing;
      case STATE_READY:
      case STATE_EDITING:
      case STATE_APPLYING:
        return this.#renderPage();
      default:
        return html`<aitab-error .status=${this.status}></aitab-error>`;
    }
  }

  render() {
    return html`
      <link
        rel="stylesheet"
        href="chrome://browser/content/aiwindow/components/aitab-page.css"
      />
      ${this.#renderStatus()}
    `;
  }

  #renderPage() {
    return html`<main class="aitab-sheet">
        ${this.#headerIndex == -1
          ? nothing
          : this.#renderHeader(this.#stagedHeader())}
        ${this.#renderBlocks()}
      </main>
      <aitab-footer></aitab-footer>`;
  }

  /**
   * @returns {number[]} The blocks in the order they show.
   */
  #shownOrder() {
    const order = [...this.#blockOrder];
    // From the top, so that each goes back between the blocks it showed
    // between.
    const closing = [...this.#closing].sort(([, a], [, b]) => a.at - b.at);
    for (const [index, { at }] of closing) {
      order.splice(Math.min(at, order.length), 0, index);
    }
    return order;
  }

  /**
   * @returns {ShownBlock[]} The blocks the page shows, from the top. A
   *   deleted block is among them until it has closed up.
   */
  #shownBlocks() {
    const children = this.page.children ?? [];
    return this.#shownOrder()
      .map(index => {
        const block = children[index];
        const componentKey = block.component?.toLowerCase?.();
        const renderer = this.#renderers.get(componentKey);
        return {
          index,
          block,
          markup: renderer ? renderer(block) : nothing,
          closing: this.#closing.has(index),
        };
      })
      .filter(({ markup }) => markup != nothing);
  }

  #renderBlocks() {
    const blocks = this.#shownBlocks();
    const shown = blocks.filter(({ closing }) => !closing);
    // Keyed, so that a block that is moved keeps the elements it has.
    return html`
      <div class="aitab-blocks">
        ${repeat(
          blocks,
          ({ index }) => this.#blockKey(index),
          entry => html`
            <section
              class=${classMap({
                "aitab-block": true,
                "aitab-block-closing": entry.closing,
              })}
              data-block-type=${entry.block.component.toLowerCase()}
              data-aitab-component=${componentTypeName(entry.block)}
              ?inert=${entry.closing}
            >
              ${this.#inEditMode && !entry.closing
                ? this.#renderBlockMenu(shown, shown.indexOf(entry))
                : nothing}
              ${entry.markup}
            </section>
          `
        )}
      </div>
    `;
  }

  /**
   * @param {ShownBlock[]} shown
   * @param {number} position - The place in `shown` of the menu's block.
   */
  #renderBlockMenu(shown, position) {
    return html`<aitab-block-menu
      .blockTitle=${blockTitle(shown[position].block)}
      .first=${position == 0}
      .last=${position == shown.length - 1}
      .disabled=${this.status == STATE_APPLYING}
      @aitab-block-menu:move=${event => this.#moveBlock(event, shown, position)}
      @aitab-block-menu:delete=${event =>
        this.#deleteBlock(event, shown, position)}
    ></aitab-block-menu>`;
  }
}

customElements.define("aitab-page", AITabPage);
