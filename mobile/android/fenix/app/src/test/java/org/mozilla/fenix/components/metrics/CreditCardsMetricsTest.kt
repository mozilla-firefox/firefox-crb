/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components.metrics

import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import mozilla.appservices.autofill.AutofillApiException
import mozilla.components.concept.storage.CreditCard
import mozilla.components.concept.storage.CreditCardsAddressesStorage
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.GleanMetrics.CreditCards
import org.mozilla.fenix.helpers.FenixGleanTestRule
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class CreditCardsMetricsTest {
    @get:Rule val gleanTestRule = FenixGleanTestRule(testContext)

    private fun creditCard(cardCvv: String?) =
        CreditCard(
            guid = "id",
            billingName = "Banana Apple",
            cardNumber = "4111111111111110",
            cardNumberLast4 = "1110",
            expiryMonth = 5,
            expiryYear = 2030,
            cardType = "visa",
            cardCvv = cardCvv,
        )

    @Test
    fun `WHEN the saved security codes are counted THEN only cards with a security code are counted`() = runTest {
        val storage = mockk<CreditCardsAddressesStorage>()
        coEvery { storage.getAllCreditCards() } returns
            listOf(creditCard("123"), creditCard(null), creditCard(""), creditCard("4567"))

        storage.recordSavedCvvCount()

        assertEquals(2L, CreditCards.savedCvvCount.testGetValue())
    }

    @Test
    fun `WHEN no card has a security code THEN zero is reported`() = runTest {
        val storage = mockk<CreditCardsAddressesStorage>()
        coEvery { storage.getAllCreditCards() } returns listOf(creditCard(null))

        storage.recordSavedCvvCount()

        assertEquals(0L, CreditCards.savedCvvCount.testGetValue())
    }

    @Test
    fun `WHEN reading the cards fails THEN nothing is reported`() = runTest {
        val storage = mockk<CreditCardsAddressesStorage>()
        coEvery { storage.getAllCreditCards() } throws mockk<AutofillApiException>(relaxed = true)

        storage.recordSavedCvvCount()

        assertNull(CreditCards.savedCvvCount.testGetValue())
    }
}
