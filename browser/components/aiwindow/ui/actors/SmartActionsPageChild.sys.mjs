/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What a page declares itself with.
const DECLARATIONS =
  'link[rel="canonical"], meta, script[type="application/ld+json"]';

/**
 * Watches the pages the suggestions toolbar finds actions for.
 */
export class SmartActionsPageChild extends JSWindowActorChild {
  receiveMessage({ data, name }) {
    switch (name) {
      case "SmartActionsPage:DeclaresMore":
        return this.#declaresMore(data);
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
}
