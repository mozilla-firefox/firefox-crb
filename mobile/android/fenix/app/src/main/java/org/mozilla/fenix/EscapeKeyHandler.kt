/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix

/** Interface for fragments that want to handle the Esc key of a hardware keyboard. */
interface EscapeKeyHandler {
    /**
     * Called when the Esc key is pressed and no focused view consumed it.
     *
     * @return true if the event was handled and an exit action was performed.
     */
    fun onEscapePressed(): Boolean
}
