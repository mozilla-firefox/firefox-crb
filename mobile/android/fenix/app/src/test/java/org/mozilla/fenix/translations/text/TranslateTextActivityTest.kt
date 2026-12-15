/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.translations.text

import org.junit.Assert.assertEquals
import org.junit.Test

class TranslateTextActivityTest {

    @Test
    fun `GIVEN text with object placeholders WHEN removing them THEN the lines holding only placeholders are dropped`() {
        assertEquals(
            "Paris\n\nest la capitale de la France.",
            "\uFFFC\nParis\n \uFFFC \n\nest la \uFFFCcapitale de la France.".withoutObjectReplacementCharacters(),
        )
    }

    @Test
    fun `GIVEN text without object placeholders WHEN removing them THEN the text is unchanged`() {
        assertEquals("Bonjour\n\nle monde", "Bonjour\n\nle monde".withoutObjectReplacementCharacters())
    }
}
