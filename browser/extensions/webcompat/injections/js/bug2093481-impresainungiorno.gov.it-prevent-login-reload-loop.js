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
 * reaches the login portal. We defer the reload, and block it if the form
 * is submitted.
 */

if (!window.__firefoxWebCompatFixBug2093481) {
  Object.defineProperty(window, "__firefoxWebCompatFixBug2093481", {
    configurable: false,
    value: true,
  });

  let didSubmitLoginForm = false;
  const abortController = new AbortController();

  navigation.addEventListener(
    "navigate",
    e => {
      if (e.navigationType === "reload" && !e.userInitiated) {
        e.preventDefault();
        abortController.abort();
        console.info(
          "Reload is being deferred and possibly blocked for compatibility reasons. See https://bugzil.la/2093481 for details."
        );
        setTimeout(() => {
          if (!didSubmitLoginForm) {
            location.reload();
          }
        });
      }
    },
    { signal: abortController.signal, capture: true }
  );

  const submit = HTMLFormElement.prototype.submit;
  HTMLFormElement.prototype.submit = function () {
    if (this.id === "loginform") {
      didSubmitLoginForm = true;
    }
    submit.call(this);
  };
}
