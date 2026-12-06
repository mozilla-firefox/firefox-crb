/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Bug 2031953 - Shim the EyeDropper API using the color input picker
 *
 * Canva only shows its eyedropper button if window.EyeDropper exists.  We
 * define it, and have open() show the picker of a hidden <input type=color>
 * placed where the user last pressed, resolving with the chosen color.  The
 * picker reports nothing if dismissed without a change, so in that case the
 * promise is simply left pending.
 */

if (!window.EyeDropper) {
  console.info(
    "EyeDropper has been shimmed for compatibility reasons. See https://bugzil.la/2031953 for details."
  );

  let lastPointerX = 0;
  let lastPointerY = 0;
  window.addEventListener(
    "pointerdown",
    ({ clientX, clientY }) => {
      lastPointerX = clientX;
      lastPointerY = clientY;
    },
    true
  );

  let pendingInput = null;

  window.EyeDropper = class EyeDropper {
    open({ signal } = {}) {
      pendingInput?.remove();
      pendingInput = null;

      return new Promise((resolve, reject) => {
        signal?.throwIfAborted();

        const input = document.createElement("input");
        input.type = "color";
        input.style = `position: fixed; left: ${lastPointerX}px; top: ${lastPointerY}px; width: 0; height: 0; padding: 0; border: 0; opacity: 0; pointer-events: none;`;
        document.documentElement.append(input);
        pendingInput = input;

        const done = () => {
          input.remove();
          if (pendingInput === input) {
            pendingInput = null;
          }
        };

        signal?.addEventListener("abort", () => {
          done();
          reject(signal.reason);
        });

        input.addEventListener("change", () => {
          done();
          resolve({ sRGBHex: input.value });
        });

        try {
          input.showPicker();
        } catch (e) {
          done();
          reject(e);
        }
      });
    }
  };
}
