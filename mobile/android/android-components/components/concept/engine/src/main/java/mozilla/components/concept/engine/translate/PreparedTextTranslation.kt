/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.concept.engine.translate

/**
 * The languages text would be translated from and to, and what needs to be downloaded first.
 *
 * @property fromLanguage The BCP 47 language tag the text would be translated from.
 * @property toLanguage The BCP 47 language tag the text would be translated to.
 * @property downloadSize The size in bytes of the language models to download before translating, 0 when none are
 *   needed.
 */
data class PreparedTextTranslation(
    val fromLanguage: String,
    val toLanguage: String,
    val downloadSize: Long,
)
