/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Bug 2093481 - Login page keeps reloading in a loop.
 *
 * The login page calls location.reload() and then submits its login form
 * during DOMContentLoaded. Chrome lets the later form submission win, but
 * Firefox lets the reload win, so the page reloads forever and never
 * reaches the login portal. We cancel the pending reload with window.stop()
 * right before the login form is submitted, so the submission goes through.
 */

if (!window.__firefoxWebCompatFixBug2093481) {
  Object.defineProperty(window, "__firefoxWebCompatFixBug2093481", {
    configurable: false,
    value: true,
  });

  const { prototype } = HTMLFormElement;
  const { submit } = prototype;
  prototype.submit = function () {
    if (this.id === "loginform") {
      console.info(
        "A pending page reload has been cancelled for compatibility reasons. See https://bugzil.la/2093481 for details."
      );
      window.stop();
    }
    return submit.call(this);
  };
}
