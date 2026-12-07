/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Bug 1947685 - Paste from Outlook's context menu does not work.
 *
 * Outlook's context menu Paste handler only reads the clipboard in Safari, or
 * when navigator.permissions.query() returns a clipboard-read state, which it
 * never asks for in Firefox.  Firefox has the same clipboard model as Safari,
 * so we present a Safari userAgent to Outlook's scripts.
 *
 * Outlook also calls navigator.clipboard.read() when its context menu opens
 * and on every paste event, which would show Firefox's Paste button when the
 * user hasn't asked to paste (bug 1815733).  We only let through the first
 * read after a click, such as on the menu's Paste item; other reads resolve
 * with no items.
 */

if (!window.__firefoxWebCompatFixBug1947685) {
  Object.defineProperty(window, "__firefoxWebCompatFixBug1947685", {
    configurable: false,
    value: true,
  });

  const ua = navigator.userAgent.replace(
    /Gecko\/\S+ Firefox\/\S+/,
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15"
  );
  const nav = Object.getPrototypeOf(navigator);
  const desc = Object.getOwnPropertyDescriptor(nav, "userAgent");
  desc.get = () => ua;
  Object.defineProperty(nav, "userAgent", desc);

  let allowRead = false;
  for (const type of ["click", "contextmenu", "keydown", "paste"]) {
    window.addEventListener(
      type,
      e => {
        if (e.isTrusted) {
          allowRead = type === "click";
        }
      },
      true
    );
  }

  const { read } = navigator.clipboard;
  Object.defineProperty(navigator.clipboard, "read", {
    configurable: true,
    value(...args) {
      if (allowRead) {
        allowRead = false;
        return read.apply(this, args);
      }
      return Promise.resolve([]);
    },
  });

  console.info(
    "navigator.userAgent and navigator.clipboard.read have been altered for compatibility reasons. See https://bugzil.la/1947685 for details."
  );
}
