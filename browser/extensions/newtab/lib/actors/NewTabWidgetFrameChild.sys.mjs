/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * New Tab creates this actor only in widget frames it arms. The "Arm" query
 * resolves at once if the document already has focus, otherwise on the first
 * trusted focus event.
 */
export class NewTabWidgetFrameChild extends JSWindowActorChild {
  #resolve = null;
  #win = null;

  #onFocus = event => {
    if (event.isTrusted) {
      this.#stopListening();
      this.#resolve();
    }
  };

  #stopListening() {
    this.#win?.removeEventListener("focus", this.#onFocus, true);
    this.#win = null;
  }

  receiveMessage() {
    if (this.document.hasFocus()) {
      return Promise.resolve();
    }
    return new Promise(resolve => {
      this.#resolve = resolve;
      this.#win = this.contentWindow;
      this.#win.addEventListener("focus", this.#onFocus, true);
    });
  }

  didDestroy() {
    this.#stopListening();
  }
}
