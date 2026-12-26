/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What a page declares itself with.
const DECLARATIONS =
  'link[rel="canonical"], meta, script[type="application/ld+json"]';

// How long a jump has to start scrolling, after which it counts as not found,
// and how long it can stay still before it counts as over.
const SCROLL_WAIT_MS = 1000;

/**
 * Watches the pages the suggestions toolbar finds actions for, finds what its
 * jumps can go to, and measures how far they scroll.
 */
export class SmartActionsPageChild extends JSWindowActorChild {
  /** @type {?Promise<{distance: number, percent: number}>} */
  #scroll = null;

  receiveMessage({ data, name }) {
    switch (name) {
      case "SmartActionsPage:DeclaresMore":
        return this.#declaresMore(data);
      case "SmartActionsPage:KeepFound":
        return data.filter(hash => this.#hasTarget(hash));
      case "SmartActionsPage:Scrolled":
        return this.#scroll;
      case "SmartActionsPage:Status":
        return this.#status();
      case "SmartActionsPage:WatchScroll":
        this.#scroll = this.#watchScroll();
        return null;
    }
    return null;
  }

  /**
   * @param {number} ms - How long to watch the page at most.
   * @returns {Promise<boolean>} Whether it adds or changes what it declares.
   */
  #declaresMore(ms) {
    const win = this.contentWindow;
    const hasDeclaration = node =>
      node.matches?.(DECLARATIONS) || node.querySelector?.(DECLARATIONS);
    return new Promise(resolve => {
      const done = declared => {
        observer.disconnect();
        win.clearTimeout(timer);
        resolve(declared);
      };
      const observer = new win.MutationObserver(records => {
        if (
          records.some(
            ({ addedNodes, removedNodes, target }) =>
              (target.matches ? target : target.parentElement)?.matches(
                DECLARATIONS
              ) || [...addedNodes, ...removedNodes].some(hasDeclaration)
          )
        ) {
          done(true);
        }
      });
      observer.observe(this.document, {
        attributeFilter: ["content", "href"],
        characterData: true,
        childList: true,
        subtree: true,
      });
      const timer = win.setTimeout(() => done(false), ms);
    });
  }

  /**
   * @returns {?number} The HTTP status the page loaded with, or null for one
   *   the site changed to without loading it. A check for bots can change only
   *   its query.
   */
  #status() {
    const channel = this.docShell.currentDocumentChannel;
    return channel instanceof Ci.nsIHttpChannel &&
      channel.URI.filePath == this.document.documentURIObject.filePath
      ? channel.responseStatus
      : null;
  }

  /**
   * @param {string} hash
   * @returns {boolean} Whether the page has that section now. Links can go to
   *   ones it only adds later, like comments.
   */
  #hasTarget(hash) {
    const ids = [hash.slice(1)];
    try {
      ids.push(decodeURIComponent(ids[0]));
    } catch {}
    return ids.some(
      id =>
        this.document.getElementById(id) ||
        [...this.document.getElementsByName(id)].some(
          element => element.localName == "a"
        )
    );
  }

  /**
   * @returns {Promise<{distance: number, percent: number}>} How far the page
   *   scrolls next, in CSS pixels, and where it ends as a percentage of how
   *   far it can scroll.
   */
  #watchScroll() {
    const win = this.contentWindow;
    const from = win.scrollY;
    return new Promise(resolve => {
      const done = () => {
        win.clearInterval(timer);
        win.removeEventListener("scrollend", done);
        resolve({
          distance: Math.round(Math.abs(win.scrollY - from)),
          percent: win.scrollMaxY
            ? Math.round((100 * win.scrollY) / win.scrollMaxY)
            : 0,
        });
      };
      let last = from;
      const timer = win.setInterval(() => {
        if (win.scrollY == last) {
          done();
        }
        last = win.scrollY;
      }, SCROLL_WAIT_MS);
      win.addEventListener("scrollend", done);
    });
  }
}
