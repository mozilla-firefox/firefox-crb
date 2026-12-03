/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Bug 2100966 - ponta.kantangame.com game buttons do not respond to clicks
 *
 * The game's pointerdown handlers run `e instanceof TouchEvent && ...`
 * without checking that TouchEvent exists, which throws on desktop Firefox
 * without a touchscreen. Defining an inert TouchEvent interface which mouse
 * and pointer events are not instances of lets the handlers run.
 */

if (!window.TouchEvent) {
  window.TouchEvent = class TouchEvent extends UIEvent {};
  console.info(
    "window.TouchEvent has been defined for compatibility reasons. See https://bugzil.la/2100966 for details."
  );
}
