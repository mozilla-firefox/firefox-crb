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
}
