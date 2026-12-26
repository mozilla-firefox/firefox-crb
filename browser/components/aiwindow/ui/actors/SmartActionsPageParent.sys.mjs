/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Asks a page what the suggestions toolbar's jumps can go to, and how far they
 * scroll it.
 */
export class SmartActionsPageParent extends JSWindowActorParent {
  /**
   * @param {string[]} hashes - The #fragments of the page's links to itself.
   * @returns {Promise<string[]>} The ones that are on the page now.
   */
  keepFound(hashes) {
    return this.sendQuery("SmartActionsPage:KeepFound", hashes);
  }

  /**
   * @param {() => boolean} navigate - Moves within the page, like to a
   *   #fragment, and returns whether it did.
   * @returns {Promise<?{distance: number, percent: number}>} How far that
   *   scrolled the page, in CSS pixels, and where it ended as a percentage of
   *   how far the page can scroll, or null when it didn't move.
   */
  async measureScroll(navigate) {
    let moved;
    // Watching first, so the scroll can't come before the page listens.
    try {
      await this.sendQuery("SmartActionsPage:WatchScroll");
    } finally {
      moved = navigate();
    }
    return moved ? this.sendQuery("SmartActionsPage:Scrolled") : null;
  }
}
