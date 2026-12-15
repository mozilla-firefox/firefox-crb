/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.concept.engine.translate

/**
 * The result of translating text that is not part of a page.
 *
 * @property fromLanguage The BCP 47 language tag the text was translated from.
 * @property toLanguage The BCP 47 language tag the text was translated to.
 * @property translatedText The translated text.
 */
data class TextTranslation(
    val fromLanguage: String,
    val toLanguage: String,
    val translatedText: String,
)
