/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// TODO bug 2056447: read the media query directly instead of caching.
export class ReduceMotionManager {
  static #instances = new WeakMap();

  /**
   * @param {Window} window
   * @returns {ReduceMotionManager} The window's instance.
   */
  static forWindow(window) {
    let instance = ReduceMotionManager.#instances.get(window);
    if (!instance) {
      instance = new ReduceMotionManager(window);
      ReduceMotionManager.#instances.set(window, instance);
    }
    return instance;
  }

  /**
   * @param {Window} window
   */
  static init(window) {
    ReduceMotionManager.forWindow(window).init();
  }

  #window;

  // Reduce motion during startup. The setting will be reset later.
  setting = true;

  /**
   * @param {Window} window The browser window whose media query is read.
   */
  constructor(window) {
    this.#window = window;
  }

  init() {
    let reduceMotionQuery = this.#window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    );
    let readSetting = () => {
      this.setting = reduceMotionQuery.matches;
    };
    reduceMotionQuery.addListener(readSetting);
    readSetting();
  }
}
