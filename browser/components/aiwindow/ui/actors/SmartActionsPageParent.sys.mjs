/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Asks pages about themselves for the suggestions toolbar.
 */
export class SmartActionsPageParent extends JSWindowActorParent {
  /**
   * @param {number} ms - How long to watch the page at most.
   * @returns {Promise<boolean>} Whether it adds or changes what it declares.
   */
  declaresMore(ms) {
    return this.sendQuery("SmartActionsPage:DeclaresMore", ms);
  }

  /**
   * @param {string[]} hashes - The #fragments of the page's links to itself.
   * @returns {Promise<string[]>} The ones that are on the page now.
   */
  keepFound(hashes) {
    return this.sendQuery("SmartActionsPage:KeepFound", hashes);
  }

  /**
   * Has the page listen for its next scroll, before what scrolls it.
   *
   * @returns {Promise<void>} Once it does.
   */
  watchScroll() {
    return this.sendQuery("SmartActionsPage:WatchScroll");
  }

  /**
   * @returns {Promise<{distance: number, percent: number}>} How far the page
   *   scrolled since watchScroll, in CSS pixels, and where it ended as a
   *   percentage of how far it can scroll.
   */
  scrolled() {
    return this.sendQuery("SmartActionsPage:Scrolled");
  }

  /**
   * @returns {Promise<?number>} The HTTP status the page loaded with, or null
   *   for one the site changed to without loading it.
   */
  status() {
    return this.sendQuery("SmartActionsPage:Status");
  }
}
