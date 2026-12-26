/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// How long a jump has to start scrolling, after which it counts as not found,
// and how long it can stay still before it counts as over.
const SCROLL_WAIT_MS = 1000;

/**
 * Finds what the suggestions toolbar's jumps can go to, and measures how far
 * they scroll the page.
 */
export class SmartActionsPageChild extends JSWindowActorChild {
  /** @type {?Promise<{distance: number, percent: number}>} */
  #scroll = null;

  receiveMessage({ data, name }) {
    switch (name) {
      case "SmartActionsPage:KeepFound":
        return data.filter(hash => this.#hasTarget(hash));
      case "SmartActionsPage:WatchScroll":
        this.#scroll = this.#watchScroll();
        return null;
      case "SmartActionsPage:Scrolled":
        return this.#scroll;
    }
    return null;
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
