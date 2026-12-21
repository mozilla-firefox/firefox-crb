/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  html,
  nothing,
  repeat,
} from "chrome://global/content/vendor/lit.all.mjs";
import { componentTypeName } from "chrome://browser/content/aiwindow/modules/AITabUtils.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";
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

/**
 * Page data received from the parent actor.
 *
 * @typedef {import("../../actors/AITabParent.sys.mjs").AITabData} AITabData
 */

/**
 * An edit made in edit mode, held until the page is saved.
 *
 * @typedef {object} StagedChange
 * @property {"title"|"ask"|"blocks"} type - "title" replaces the page title.
 *   "ask" is a change requested from the assistant. "blocks" moves or removes
 *   blocks of the page.
 * @property {string} [title] - The new page title, for a "title" change.
 * @property {number[]} [order] - The blocks a "blocks" change keeps, in the
 *   order it shows them. Each is the block's place in the stored page's
 *   `children`.
 */

/**
 * Root component for about:smartpage. Looks up the page config for the
 * generated page named in the page URL and renders it.
 *
 * @property {AITabData|null} page - Page config to render, or null when there is none.
 * @property {"loading"|"unavailable"|"error"|"ready"} status - Determines which page state is rendered.
 * @property {boolean} editing - Whether the page is in edit mode. Reflected
 *   as an attribute.
 * @property {boolean} applying - Whether the staged changes are being saved.
 *   Nothing can be staged or edited meanwhile.
 */
export class AITabPage extends MozLitElement {
  #renderers;
  /** @type {StagedChange[]} */
  #stagedChanges = [];
  /**
   * The keys each block is rendered under: at first its place in the page it
   * came with, which it keeps when Save moves it. A page can list one block
   * more than once, and then shares one object between those places, so
   * each place has a key of its own: the nth place of a block takes its nth
   * key.
   *
   * @type {WeakMap<object, number[]>}
   */
  #blockKeys = new WeakMap();
  /** A key no place can have, for a place whose own is taken. */
  #spareBlockKey = -1;
  /** @type {?object[]} The `children` that #keys was made for. */
  #keyedChildren = null;
  /** @type {number[]} The key of each of #keyedChildren. */
  #keys = [];
  #headerSizeObserver = new ResizeObserver(([entry]) => {
    document.documentElement.style.setProperty(
      "--aitab-header-floating-block-size",
      `${entry.borderBoxSize[0].blockSize}px`
    );
  });

  static properties = {
    page: { type: Object },
    status: { type: String },
    editing: { type: Boolean, reflect: true },
    applying: { type: Boolean, reflect: true },
  };

  constructor() {
    super();
    this.page = null;
    this.status = "loading";
    this.editing = false;
    this.applying = false;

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

    this.status = "loading";
    this.page = null;

    window.removeEventListener(
      "AITab:RefreshPageData",
      this.#onRefreshPageData
    );
  }

  willUpdate(changedProperties) {
    if (this.status != "ready") {
      this.editing = false;
    }
    if (!this.editing && this.#stagedChanges.length) {
      this.#stagedChanges = [];
    }
    // Another version of the page has other blocks in the staged places.
    if (changedProperties.has("page")) {
      this.#stagedChanges = this.#stagedChanges.filter(
        ({ type }) => type != "blocks"
      );
    }
  }

  updated(changedProperties) {
    if (!changedProperties.has("editing")) {
      return;
    }

    // The header floats over the page in edit mode, so the document has to
    // know how much of what it scrolls to the header would cover.
    this.#headerSizeObserver.disconnect();
    const header =
      this.editing && this.shadowRoot.querySelector("aitab-header");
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
    return [...this.#stagedChanges];
  }

  /**
   * Holds an edit until the page is saved. Leaving edit mode without saving
   * throws it away. One title and one arrangement of the blocks are held at
   * most, and neither when it is the stored page's own.
   *
   * @param {StagedChange} change - A "blocks" change can only keep blocks
   *   below the stored page's header, each once.
   */
  stageChange(change) {
    if (!this.editing || this.applying) {
      throw new Error("Changes can only be staged while editing");
    }
    if (change.type == "blocks") {
      const stored = new Set(this.#storedOrder);
      if (
        new Set(change.order).size != change.order.length ||
        !change.order.every(index => stored.has(index))
      ) {
        throw new Error(
          "A blocks change can only keep stored blocks, each once"
        );
      }
    }

    const replaces = change.type == "title" || change.type == "blocks";
    const staged = replaces
      ? this.#stagedChanges.filter(({ type }) => type != change.type)
      : [...this.#stagedChanges];
    if (!replaces || !this.#isStored(change)) {
      staged.push(change);
    }
    this.#stagedChanges = staged;
    this.requestUpdate();
  }

  /**
   * @param {StagedChange} change - A "title" or a "blocks" change.
   * @returns {boolean} Whether the stored page already is what the change
   *   makes it.
   */
  #isStored(change) {
    if (change.type == "title") {
      return change.title == this.page.children[0].title;
    }

    const stored = this.#storedOrder;
    return (
      change.order.length == stored.length &&
      change.order.every((index, position) => index == stored[position])
    );
  }

  get #hasHeader() {
    return this.page.children?.[0]?.component === "Header";
  }

  /**
   * @returns {number[]} The place of each block below the header in the
   *   stored page's `children`.
   */
  get #storedOrder() {
    const children = this.page.children ?? [];
    return children.map((_, index) => index).slice(this.#hasHeader ? 1 : 0);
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
        ...(this.#hasHeader ? [this.#stagedHeader()] : []),
        ...this.#blockOrder.map(index => stored[index]),
      ],
    };
  }

  /**
   * @returns {object} The page's header, with the staged title if there is
   *   one.
   */
  #stagedHeader() {
    const [header] = this.page.children;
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
   * Leaves edit mode keeping the staged changes. They are shown but not
   * stored, so loading the page again brings the stored one back.
   */
  #saveStagedChanges() {
    this.page = this.#pageWithStagedChanges();
    this.editing = false;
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
      this.page = this.#isAITabDocument
        ? await this.#fetchAITabPage()
        : event.detail;
      this.status = this.page ? "ready" : "unavailable";
    } catch (error) {
      console.error("Failed to refresh AI Tab page:", error);
      this.status = "error";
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
      this.status = this.page ? "ready" : "unavailable";
    } catch (error) {
      console.error("Failed to load AI Tab page:", error);
      this.status = "error";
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
    this.status = "unavailable";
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
    if (header.title && !this.editing) {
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
        .editing=${this.editing}
        .applying=${this.applying}
        .pendingRequests=${this.#stagedChanges.filter(
          ({ type }) => type == "ask"
        ).length}
        .title=${header.title ?? ""}
        .references=${header.references?.items ?? []}
        @aitab-header:edit=${() => {
          this.editing = true;
        }}
        @aitab-header:cancel=${() => {
          this.editing = false;
        }}
        @aitab-header:save=${() => this.#saveStagedChanges()}
        @aitab-header:title-change=${event =>
          this.stageChange({ type: "title", title: event.detail.title })}
        @aitab-page-actions:delete=${() => {
          this.#deletePage().catch(error => {
            console.error("Failed to delete AI Tab page:", error);
            this.status = "error";
          });
        }}
      ></aitab-header>
    `;
  }

  #renderHighlights(highlights) {
    const markup = html`<aitab-highlights
      .title=${highlights.title}
      .items=${highlights.items}
    ></aitab-highlights>`;

    return this.#renderBlock(highlights, markup);
  }

  // TODO: Bug 2075400 - SourceLinks appear in multiple components
  // and can also appear as a child based on the schema
  // we should extract these as a component
  #renderSourceLinks(_sourceLinks) {
    return nothing;
  }

  #renderTextBlock(textBlock) {
    const markup = html`<aitab-text-block
      .heading=${textBlock.lead ?? ""}
      .paragraphs=${textBlock.paragraphs ?? []}
      .references=${textBlock.references ?? []}
      .image=${textBlock.image ?? null}
      image-position=${textBlock.image_position ?? "left"}
    ></aitab-text-block>`;

    return this.#renderBlock(textBlock, markup);
  }

  #renderRankedTable(rankedTable) {
    const markup = html`<aitab-table
      .heading=${rankedTable.title}
      .description=${rankedTable.description}
      .columns=${rankedTable.columns}
      .rows=${rankedTable.rows}
    ></aitab-table>`;

    return this.#renderBlock(rankedTable, markup);
  }

  #renderCards(_cards) {
    return nothing;
  }

  #renderTimeline(timeline) {
    const markup = html`<aitab-timeline
      .title=${timeline.title ?? ""}
      description=${timeline.description ?? ""}
      .items=${timeline.items ?? []}
    ></aitab-timeline>`;

    return this.#renderBlock(timeline, markup);
  }

  #renderList(list) {
    const markup = html`<aitab-list
      .title=${list.title ?? ""}
      description=${list.description ?? ""}
      .groups=${list.groups ?? []}
      layout=${list.layout ?? "column"}
    ></aitab-list>`;

    return this.#renderBlock(list, markup);
  }

  #renderBlock(block, markup) {
    const type = block?.component?.toLowerCase?.();
    if (!type) {
      return nothing;
    }

    return html`
      <section
        class="aitab-block"
        data-block-type=${type}
        data-aitab-component=${componentTypeName(block)}
      >
        ${markup}
      </section>
    `;
  }

  #renderStatus() {
    if (this.status === "loading") {
      return nothing;
    }

    return html`<aitab-error .status=${this.status}></aitab-error>`;
  }

  render() {
    return html`
      <link
        rel="stylesheet"
        href="chrome://browser/content/aiwindow/components/aitab-page.css"
      />
      ${this.status == "ready" ? this.#renderPage() : this.#renderStatus()}
    `;
  }

  #renderPage() {
    return html`<main class="aitab-sheet">
        ${this.#hasHeader ? this.#renderHeader(this.#stagedHeader()) : nothing}
        ${this.#renderBlocks()}
      </main>
      <aitab-footer></aitab-footer>`;
  }

  #renderBlocks() {
    const children = this.page.children ?? [];
    // Keyed, so that a block that is moved keeps the elements it has.
    return html`
      <div class="aitab-blocks">
        ${repeat(
          this.#blockOrder,
          index => this.#blockKey(index),
          index => {
            const block = children[index];
            const componentKey = block.component?.toLowerCase?.();
            const renderer = this.#renderers.get(componentKey);
            return renderer ? renderer(block) : nothing;
          }
        )}
      </div>
    `;
  }
}

customElements.define("aitab-page", AITabPage);
