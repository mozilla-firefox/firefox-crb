/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components.metrics

import mozilla.appservices.autofill.AutofillApiException
import mozilla.components.concept.storage.CreditCardsAddressesStorage
import mozilla.components.support.base.log.logger.Logger
import org.mozilla.fenix.GleanMetrics.CreditCards

private val logger = Logger("CreditCardsMetrics")

/** Sets [CreditCards.savedCvvCount] to the number of saved credit cards that have a security code. */
internal suspend fun CreditCardsAddressesStorage.recordSavedCvvCount() {
    try {
        CreditCards.savedCvvCount.set(getAllCreditCards().count { !it.cardCvv.isNullOrEmpty() }.toLong())
    } catch (e: AutofillApiException) {
        logger.error("Failed to count the saved security codes", e)
    }
}
