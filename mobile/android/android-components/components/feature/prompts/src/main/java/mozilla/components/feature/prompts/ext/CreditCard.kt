/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.prompts.ext

import mozilla.components.concept.storage.CreditCard
import mozilla.components.concept.storage.CreditCardEntry

/** Whether the card has a security code (CVV). The save prompt shows its "Save security codes" toggle only then. */
internal val CreditCardEntry.hasSecurityCode: Boolean
    get() = isSecurityCode(cardCvv)

/** Whether the saved card has a security code (CVV). */
internal val CreditCard.hasSecurityCode: Boolean
    get() = isSecurityCode(cardCvv)

private fun isSecurityCode(cardCvv: String?) = !cardCvv.isNullOrEmpty()
