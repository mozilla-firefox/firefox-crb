/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.prompts.creditcard

import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import androidx.appcompat.widget.AppCompatTextView
import androidx.core.view.isVisible
import androidx.fragment.app.testing.FragmentScenario
import androidx.fragment.app.testing.launchFragment
import androidx.lifecycle.Lifecycle
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.google.android.material.R as materialR
import kotlin.test.assertNotNull
import mozilla.components.concept.storage.CreditCard
import mozilla.components.concept.storage.CreditCardEntry
import mozilla.components.concept.storage.CreditCardValidationDelegate
import mozilla.components.feature.prompts.PromptFeature
import mozilla.components.feature.prompts.R
import mozilla.components.feature.prompts.dialog.TestPrompt
import mozilla.components.feature.prompts.dialog.TestPromptFeature
import mozilla.components.feature.prompts.facts.CreditCardAutofillDialogFacts
import mozilla.components.support.base.Component
import mozilla.components.support.base.facts.Action
import mozilla.components.support.base.facts.Fact
import mozilla.components.support.base.facts.processor.CollectionProcessor
import mozilla.components.support.test.any
import mozilla.components.support.test.ext.appCompatContext
import mozilla.components.support.test.mock
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.Mockito.doAnswer
import org.mockito.Mockito.doNothing
import org.mockito.Mockito.doReturn
import org.mockito.Mockito.spy
import org.mockito.Mockito.verify

@RunWith(AndroidJUnit4::class)
class CreditCardSaveDialogFragmentTest {

    private val creditCard =
        CreditCardEntry(
            guid = "1",
            name = "Banana Apple",
            number = "4111111111111110",
            expiryMonth = "5",
            expiryYear = "2030",
            cardType = "amex",
            cardCvv = null,
        )
    private val sessionId = "sessionId"
    private val promptRequestUID = "uid"

    @Test
    fun `WHEN the credit card save dialog fragment view is created THEN the credit card entry is displayed`() {
        val fragment =
            spy(
                CreditCardSaveDialogFragment.newInstance(
                    sessionId = sessionId,
                    promptRequestUID = promptRequestUID,
                    shouldDismissOnLoad = true,
                    creditCard = creditCard,
                    isSecurityCodeSaveEnabled = false,
                    saveSecurityCode = true,
                )
            )

        doReturn(appCompatContext).`when`(fragment).requireContext()
        doAnswer {
                FrameLayout(appCompatContext).apply {
                    addView(
                        AppCompatTextView(appCompatContext).apply {
                            id = R.id.save_credit_card_header
                        }
                    )
                    addView(
                        AppCompatTextView(appCompatContext).apply {
                            id = R.id.save_credit_card_message
                        }
                    )
                    addView(Button(appCompatContext).apply { id = R.id.save_confirm })
                    addView(Button(appCompatContext).apply { id = R.id.save_cancel })
                    addView(ImageView(appCompatContext).apply { id = R.id.credit_card_logo })
                    addView(TextView(appCompatContext).apply { id = R.id.credit_card_number })
                    addView(TextView(appCompatContext).apply { id = R.id.credit_card_expiration_date })
                }
            }
            .`when`(fragment)
            .onCreateView(any(), any(), any())

        val view = fragment.onCreateView(mock(), mock(), mock())
        fragment.onViewCreated(view, mock())

        val cardNumberTextView = view.findViewById<TextView>(R.id.credit_card_number)
        val iconImageView = view.findViewById<ImageView>(R.id.credit_card_logo)
        val expiryDateView = view.findViewById<TextView>(R.id.credit_card_expiration_date)

        assertEquals(creditCard.obfuscatedCardNumber, cardNumberTextView.text)
        assertEquals(creditCard.expiryDate, expiryDateView.text)
        assertNotNull(iconImageView.drawable)
    }

    @Test
    fun `WHEN setViewText is called with new header and button text THEN the header and button text are updated in the view`() {
        val fragment =
            spy(
                CreditCardSaveDialogFragment.newInstance(
                    sessionId = sessionId,
                    promptRequestUID = promptRequestUID,
                    shouldDismissOnLoad = true,
                    creditCard = creditCard,
                    isSecurityCodeSaveEnabled = false,
                    saveSecurityCode = true,
                )
            )

        doReturn(appCompatContext).`when`(fragment).requireContext()
        doAnswer {
                FrameLayout(appCompatContext).apply {
                    addView(
                        AppCompatTextView(appCompatContext).apply {
                            id = R.id.save_credit_card_header
                        }
                    )
                    addView(
                        AppCompatTextView(appCompatContext).apply {
                            id = R.id.save_credit_card_message
                        }
                    )
                    addView(Button(appCompatContext).apply { id = R.id.save_confirm })
                    addView(Button(appCompatContext).apply { id = R.id.save_cancel })
                    addView(ImageView(appCompatContext).apply { id = R.id.credit_card_logo })
                    addView(TextView(appCompatContext).apply { id = R.id.credit_card_number })
                    addView(TextView(appCompatContext).apply { id = R.id.credit_card_expiration_date })
                }
            }
            .`when`(fragment)
            .onCreateView(any(), any(), any())

        val view = fragment.onCreateView(mock(), mock(), mock())
        fragment.onViewCreated(view, mock())

        val headerTextView = view.findViewById<AppCompatTextView>(R.id.save_credit_card_header)
        val messageTextView = view.findViewById<AppCompatTextView>(R.id.save_credit_card_message)
        val cancelButtonView = view.findViewById<Button>(R.id.save_cancel)
        val confirmButtonView = view.findViewById<Button>(R.id.save_confirm)

        val header = "header"
        val cancelButtonText = "cancelButtonText"
        val confirmButtonText = "confirmButtonText"

        fragment.setViewText(
            view = view,
            header = header,
            cancelButtonText = cancelButtonText,
            confirmButtonText = confirmButtonText,
            showMessageBody = false,
        )

        assertEquals(header, headerTextView.text)
        assertEquals(cancelButtonText, cancelButtonView.text)
        assertEquals(confirmButtonText, confirmButtonView.text)
        assertFalse(messageTextView.isVisible)

        fragment.setViewText(
            view = view,
            header = header,
            cancelButtonText = cancelButtonText,
            confirmButtonText = confirmButtonText,
            showMessageBody = true,
        )

        assertTrue(messageTextView.isVisible)
    }

    @Test
    fun `WHEN the confirm button is clicked THEN the prompt feature is notified`() {
        val mockFeature: PromptFeature = mock()
        val fragment =
            spy(
                CreditCardSaveDialogFragment.newInstance(
                    sessionId = sessionId,
                    promptRequestUID = promptRequestUID,
                    shouldDismissOnLoad = true,
                    creditCard = creditCard,
                    isSecurityCodeSaveEnabled = false,
                    saveSecurityCode = true,
                )
            )

        fragment.feature = mockFeature

        doReturn(appCompatContext).`when`(fragment).requireContext()
        doAnswer {
                FrameLayout(appCompatContext).apply {
                    addView(
                        AppCompatTextView(appCompatContext).apply {
                            id = R.id.save_credit_card_header
                        }
                    )
                    addView(
                        AppCompatTextView(appCompatContext).apply {
                            id = R.id.save_credit_card_message
                        }
                    )
                    addView(Button(appCompatContext).apply { id = R.id.save_confirm })
                    addView(Button(appCompatContext).apply { id = R.id.save_cancel })
                    addView(ImageView(appCompatContext).apply { id = R.id.credit_card_logo })
                    addView(TextView(appCompatContext).apply { id = R.id.credit_card_number })
                    addView(TextView(appCompatContext).apply { id = R.id.credit_card_expiration_date })
                }
            }
            .`when`(fragment)
            .onCreateView(any(), any(), any())
        doNothing().`when`(fragment).dismiss()

        val view = fragment.onCreateView(mock(), mock(), mock())
        fragment.onViewCreated(view, mock())

        val buttonView = view.findViewById<Button>(R.id.save_confirm)

        buttonView.performClick()

        verify(mockFeature)
            .onConfirm(
                sessionId = sessionId,
                promptRequestUID = promptRequestUID,
                value = creditCard,
            )
    }

    @Test
    fun `WHEN the cancel button is clicked THEN the prompt feature is notified`() {
        val mockFeature: PromptFeature = mock()
        val fragment =
            spy(
                CreditCardSaveDialogFragment.newInstance(
                    sessionId = sessionId,
                    promptRequestUID = promptRequestUID,
                    shouldDismissOnLoad = true,
                    creditCard = creditCard,
                    isSecurityCodeSaveEnabled = false,
                    saveSecurityCode = true,
                )
            )

        fragment.feature = mockFeature

        doReturn(appCompatContext).`when`(fragment).requireContext()
        doAnswer {
                FrameLayout(appCompatContext).apply {
                    addView(
                        AppCompatTextView(appCompatContext).apply {
                            id = R.id.save_credit_card_header
                        }
                    )
                    addView(
                        AppCompatTextView(appCompatContext).apply {
                            id = R.id.save_credit_card_message
                        }
                    )
                    addView(Button(appCompatContext).apply { id = R.id.save_confirm })
                    addView(Button(appCompatContext).apply { id = R.id.save_cancel })
                    addView(ImageView(appCompatContext).apply { id = R.id.credit_card_logo })
                    addView(TextView(appCompatContext).apply { id = R.id.credit_card_number })
                    addView(TextView(appCompatContext).apply { id = R.id.credit_card_expiration_date })
                }
            }
            .`when`(fragment)
            .onCreateView(any(), any(), any())
        doNothing().`when`(fragment).dismiss()

        val view = fragment.onCreateView(mock(), mock(), mock())
        fragment.onViewCreated(view, mock())

        val buttonView = view.findViewById<Button>(R.id.save_cancel)

        buttonView.performClick()

        verify(mockFeature)
            .onCancel(
                sessionId = sessionId,
                promptRequestUID = promptRequestUID,
            )
    }

    @Test
    fun `WHEN the confirm save button is clicked THEN the appropriate fact is emitted`() {
        val fragment =
            spy(
                CreditCardSaveDialogFragment.newInstance(
                    sessionId = sessionId,
                    promptRequestUID = promptRequestUID,
                    shouldDismissOnLoad = true,
                    creditCard = creditCard,
                    isSecurityCodeSaveEnabled = false,
                    saveSecurityCode = true,
                )
            )

        fragment.confirmResult = CreditCardValidationDelegate.Result.CanBeCreated

        CollectionProcessor.withFactCollection { facts ->
            fragment.emitSaveUpdateFact()

            assertEquals(1, facts.size)
            val fact = facts.single()
            assertEquals(Component.FEATURE_PROMPTS, fact.component)
            assertEquals(Action.CONFIRM, fact.action)
            assertEquals(
                CreditCardAutofillDialogFacts.Items.AUTOFILL_CREDIT_CARD_CREATED,
                fact.item,
            )
        }
    }

    @Test
    fun `WHEN the confirm update button is clicked THEN the appropriate fact is emitted`() {
        val fragment =
            spy(
                CreditCardSaveDialogFragment.newInstance(
                    sessionId = sessionId,
                    promptRequestUID = promptRequestUID,
                    shouldDismissOnLoad = true,
                    creditCard = creditCard,
                    isSecurityCodeSaveEnabled = false,
                    saveSecurityCode = true,
                )
            )

        fragment.confirmResult = CreditCardValidationDelegate.Result.CanBeUpdated(mock())

        CollectionProcessor.withFactCollection { facts ->
            fragment.emitSaveUpdateFact()

            assertEquals(1, facts.size)
            val fact = facts.single()
            assertEquals(Component.FEATURE_PROMPTS, fact.component)
            assertEquals(Action.CONFIRM, fact.action)
            assertEquals(
                CreditCardAutofillDialogFacts.Items.AUTOFILL_CREDIT_CARD_UPDATED,
                fact.item,
            )
        }
    }

    private fun launchSecurityCodeFragment(
        feature: TestPromptFeature,
        isSecurityCodeSaveEnabled: Boolean,
    ): FragmentScenario<CreditCardSaveDialogFragment> {
        val arguments =
            CreditCardSaveDialogFragment.newInstance(
                    sessionId = sessionId,
                    promptRequestUID = promptRequestUID,
                    shouldDismissOnLoad = true,
                    creditCard = creditCard.copy(cardCvv = "123"),
                    isSecurityCodeSaveEnabled = isSecurityCodeSaveEnabled,
                    saveSecurityCode = true,
                )
                .requireArguments()
        val scenario =
            launchFragment<CreditCardSaveDialogFragment>(
                initialState = Lifecycle.State.CREATED,
                fragmentArgs = arguments,
                themeResId = materialR.style.Theme_MaterialComponents,
            )
        scenario.onFragment { it.feature = feature }
        scenario.moveToState(Lifecycle.State.RESUMED)
        return scenario
    }

    @Test
    fun `GIVEN security code saving is enabled and the toggle is on WHEN save is clicked THEN the security code is confirmed and the toggle is reported`() {
        val feature = TestPromptFeature()
        val scenario = launchSecurityCodeFragment(feature, isSecurityCodeSaveEnabled = true)

        scenario.onFragment { it.onSaveClicked(saveSecurityCode = true) }

        assertEquals(true, feature.saveSecurityCode)
        assertEquals(
            TestPrompt(sessionId, promptRequestUID, creditCard.copy(cardCvv = "123")),
            feature.confirmedPrompt,
        )
    }

    @Test
    fun `GIVEN security code saving is enabled and the toggle is off WHEN save is clicked THEN the security code is not confirmed and the toggle is reported`() {
        val feature = TestPromptFeature()
        val scenario = launchSecurityCodeFragment(feature, isSecurityCodeSaveEnabled = true)

        scenario.onFragment { it.onSaveClicked(saveSecurityCode = false) }

        assertEquals(false, feature.saveSecurityCode)
        assertEquals(
            TestPrompt(sessionId, promptRequestUID, creditCard.copy(cardCvv = null)),
            feature.confirmedPrompt,
        )
    }

    @Test
    fun `GIVEN security code saving is disabled WHEN save is clicked THEN the security code is not confirmed and no toggle is reported`() {
        val feature = TestPromptFeature()
        val scenario = launchSecurityCodeFragment(feature, isSecurityCodeSaveEnabled = false)

        scenario.onFragment { it.onSaveClicked(saveSecurityCode = true) }

        assertNull(feature.saveSecurityCode)
        assertEquals(
            TestPrompt(sessionId, promptRequestUID, creditCard.copy(cardCvv = null)),
            feature.confirmedPrompt,
        )
    }

    @Test
    fun `GIVEN security code saving is enabled WHEN the prompt is dismissed THEN nothing is confirmed and no toggle is reported`() {
        val feature = TestPromptFeature()
        val scenario = launchSecurityCodeFragment(feature, isSecurityCodeSaveEnabled = true)

        scenario.onFragment { it.onDismissClicked() }

        assertNull(feature.saveSecurityCode)
        assertNull(feature.confirmedPrompt)
        assertEquals(TestPrompt(sessionId, promptRequestUID, null), feature.canceledPrompt)
    }

    @Test
    fun `GIVEN the user edited the credit card WHEN save is clicked THEN the edited credit card is confirmed`() {
        val feature = TestPromptFeature()
        val scenario = launchSecurityCodeFragment(feature, isSecurityCodeSaveEnabled = true)
        val editedCard = creditCard.copy(name = "Firstname Lastname", expiryMonth = "8", cardCvv = "4567")

        scenario.onFragment { it.onSaveClicked(saveSecurityCode = true, card = editedCard) }

        assertEquals(TestPrompt(sessionId, promptRequestUID, editedCard), feature.confirmedPrompt)
    }

    private fun Fact.cvvMetadata() = metadata.orEmpty()

    private fun updateOfSavedCard(savedCvv: String?) =
        CreditCardValidationDelegate.Result.CanBeUpdated(
            CreditCard(
                guid = "1",
                billingName = creditCard.name,
                cardNumber = creditCard.number,
                cardNumberLast4 = creditCard.number.takeLast(4),
                expiryMonth = 5,
                expiryYear = 2030,
                cardType = creditCard.cardType,
                cardCvv = savedCvv,
            )
        )

    private fun List<Fact>.cvvPromptFacts(item: String) = filter { it.item == item }

    @Test
    fun `GIVEN a new card with a security code WHEN the card is checked THEN the security code prompt is reported once`() {
        val scenario = launchSecurityCodeFragment(TestPromptFeature(), isSecurityCodeSaveEnabled = true)

        CollectionProcessor.withFactCollection { facts ->
            scenario.onFragment {
                it.onCardChecked(it.creditCard, CreditCardValidationDelegate.Result.CanBeCreated)
                it.onCardChecked(it.creditCard, CreditCardValidationDelegate.Result.CanBeCreated)
            }

            val fact = facts.single()
            assertEquals(CreditCardAutofillDialogFacts.Items.AUTOFILL_CREDIT_CARD_CVV_PROMPT_SHOWN, fact.item)
            assertEquals(
                mapOf(
                    CreditCardAutofillDialogFacts.MetadataKeys.PROMPT_TYPE to
                        CreditCardAutofillDialogFacts.PromptTypes.NEW_CARD
                ),
                fact.cvvMetadata(),
            )
        }
    }

    @Test
    fun `GIVEN a saved card with a security code WHEN the card is checked THEN the existing card prompt is reported`() {
        val scenario = launchSecurityCodeFragment(TestPromptFeature(), isSecurityCodeSaveEnabled = true)

        CollectionProcessor.withFactCollection { facts ->
            scenario.onFragment {
                it.onCardChecked(it.creditCard, updateOfSavedCard(savedCvv = null))
            }

            assertEquals(
                mapOf(
                    CreditCardAutofillDialogFacts.MetadataKeys.PROMPT_TYPE to
                        CreditCardAutofillDialogFacts.PromptTypes.EXISTING_CARD
                ),
                facts.single().cvvMetadata(),
            )
        }
    }

    @Test
    fun `GIVEN a card without a security code WHEN the card is checked THEN no security code prompt is reported`() {
        val fragment =
            CreditCardSaveDialogFragment.newInstance(
                sessionId = sessionId,
                promptRequestUID = promptRequestUID,
                shouldDismissOnLoad = true,
                creditCard = creditCard,
                isSecurityCodeSaveEnabled = true,
                saveSecurityCode = true,
            )

        CollectionProcessor.withFactCollection { facts ->
            fragment.onCardChecked(fragment.creditCard, CreditCardValidationDelegate.Result.CanBeCreated)

            assertTrue(facts.isEmpty())
            assertNull(fragment.cvvPromptType)
        }
    }

    @Test
    fun `GIVEN a security code prompt WHEN save is clicked THEN the save action, setting and toggle position are reported`() {
        val scenario = launchSecurityCodeFragment(TestPromptFeature(), isSecurityCodeSaveEnabled = true)
        scenario.onFragment { it.onCardChecked(it.creditCard, CreditCardValidationDelegate.Result.CanBeCreated) }

        CollectionProcessor.withFactCollection { facts ->
            scenario.onFragment { it.onSaveClicked(saveSecurityCode = true) }

            val fact =
                facts
                    .cvvPromptFacts(CreditCardAutofillDialogFacts.Items.AUTOFILL_CREDIT_CARD_CVV_PROMPT_ACTION)
                    .single()
            assertEquals(
                mapOf(
                    CreditCardAutofillDialogFacts.MetadataKeys.PROMPT_TYPE to
                        CreditCardAutofillDialogFacts.PromptTypes.NEW_CARD,
                    CreditCardAutofillDialogFacts.MetadataKeys.ACTION to
                        CreditCardAutofillDialogFacts.PromptActions.SAVE,
                    CreditCardAutofillDialogFacts.MetadataKeys.CVV_SAVING_ENABLED to true,
                    CreditCardAutofillDialogFacts.MetadataKeys.CVV_TOGGLE_ON to true,
                ),
                fact.cvvMetadata(),
            )
        }
    }

    @Test
    fun `GIVEN the user turned the toggle off WHEN dismiss is clicked THEN the unchanged setting and the toggle position are reported`() {
        val scenario = launchSecurityCodeFragment(TestPromptFeature(), isSecurityCodeSaveEnabled = true)
        scenario.onFragment { it.onCardChecked(it.creditCard, CreditCardValidationDelegate.Result.CanBeCreated) }

        CollectionProcessor.withFactCollection { facts ->
            scenario.onFragment { it.onDismissClicked(saveSecurityCode = false) }

            assertEquals(
                mapOf(
                    CreditCardAutofillDialogFacts.MetadataKeys.PROMPT_TYPE to
                        CreditCardAutofillDialogFacts.PromptTypes.NEW_CARD,
                    CreditCardAutofillDialogFacts.MetadataKeys.ACTION to
                        CreditCardAutofillDialogFacts.PromptActions.DISMISS,
                    CreditCardAutofillDialogFacts.MetadataKeys.CVV_SAVING_ENABLED to true,
                    CreditCardAutofillDialogFacts.MetadataKeys.CVV_TOGGLE_ON to false,
                ),
                facts.single().cvvMetadata(),
            )
        }
    }

    @Test
    fun `GIVEN an existing card security code prompt WHEN dismiss is clicked THEN the dismiss action is reported`() {
        val scenario = launchSecurityCodeFragment(TestPromptFeature(), isSecurityCodeSaveEnabled = true)
        scenario.onFragment {
            it.onCardChecked(it.creditCard, updateOfSavedCard(savedCvv = null))
        }

        CollectionProcessor.withFactCollection { facts ->
            scenario.onFragment { it.onDismissClicked(saveSecurityCode = true) }

            assertEquals(
                CreditCardAutofillDialogFacts.PromptActions.DISMISS,
                facts.single().cvvMetadata()[CreditCardAutofillDialogFacts.MetadataKeys.ACTION],
            )
        }
    }

    @Test
    fun `GIVEN a security code prompt WHEN it is closed without a button THEN the closed action and setting are reported without the toggle position`() {
        val scenario = launchSecurityCodeFragment(TestPromptFeature(), isSecurityCodeSaveEnabled = true)
        scenario.onFragment { it.onCardChecked(it.creditCard, CreditCardValidationDelegate.Result.CanBeCreated) }

        CollectionProcessor.withFactCollection { facts ->
            scenario.onFragment { it.onCancel(it.requireDialog()) }

            assertEquals(
                mapOf(
                    CreditCardAutofillDialogFacts.MetadataKeys.PROMPT_TYPE to
                        CreditCardAutofillDialogFacts.PromptTypes.NEW_CARD,
                    CreditCardAutofillDialogFacts.MetadataKeys.ACTION to
                        CreditCardAutofillDialogFacts.PromptActions.CLOSED,
                    CreditCardAutofillDialogFacts.MetadataKeys.CVV_SAVING_ENABLED to true,
                ),
                facts.single().cvvMetadata(),
            )
        }
    }

    @Test
    fun `GIVEN a card without a security code WHEN the user adds one by editing the card THEN the security code prompt is reported once`() {
        val fragment =
            CreditCardSaveDialogFragment.newInstance(
                sessionId = sessionId,
                promptRequestUID = promptRequestUID,
                shouldDismissOnLoad = true,
                creditCard = creditCard,
                isSecurityCodeSaveEnabled = true,
                saveSecurityCode = true,
            )
        val editedCard = creditCard.copy(cardCvv = "1234")

        CollectionProcessor.withFactCollection { facts ->
            fragment.onCardChecked(fragment.creditCard, CreditCardValidationDelegate.Result.CanBeCreated)
            fragment.onCardChecked(editedCard, CreditCardValidationDelegate.Result.CanBeCreated)
            fragment.onCardChecked(editedCard, CreditCardValidationDelegate.Result.CanBeCreated)

            val fact = facts.single()
            assertEquals(CreditCardAutofillDialogFacts.Items.AUTOFILL_CREDIT_CARD_CVV_PROMPT_SHOWN, fact.item)
            assertEquals(
                mapOf(
                    CreditCardAutofillDialogFacts.MetadataKeys.PROMPT_TYPE to
                        CreditCardAutofillDialogFacts.PromptTypes.NEW_CARD
                ),
                fact.cvvMetadata(),
            )
        }
    }

    @Test
    fun `GIVEN a new card security code prompt WHEN an edit makes it a saved card and save is clicked THEN the existing card type is reported only for the action`() {
        val scenario = launchSecurityCodeFragment(TestPromptFeature(), isSecurityCodeSaveEnabled = true)
        scenario.onFragment { it.onCardChecked(it.creditCard, CreditCardValidationDelegate.Result.CanBeCreated) }

        CollectionProcessor.withFactCollection { facts ->
            scenario.onFragment {
                val editedCard = it.creditCard.copy(number = "5555555555554444")
                it.onCardChecked(editedCard, updateOfSavedCard(savedCvv = null))
                it.onSaveClicked(saveSecurityCode = true, card = editedCard)
            }

            assertTrue(
                facts
                    .cvvPromptFacts(CreditCardAutofillDialogFacts.Items.AUTOFILL_CREDIT_CARD_CVV_PROMPT_SHOWN)
                    .isEmpty()
            )
            assertEquals(
                CreditCardAutofillDialogFacts.PromptTypes.EXISTING_CARD,
                facts
                    .cvvPromptFacts(CreditCardAutofillDialogFacts.Items.AUTOFILL_CREDIT_CARD_CVV_PROMPT_ACTION)
                    .single()
                    .cvvMetadata()[CreditCardAutofillDialogFacts.MetadataKeys.PROMPT_TYPE],
            )
        }
    }

    @Test
    fun `GIVEN a security code prompt WHEN the user removes the security code and save is clicked THEN the action still reports the setting and the toggle`() {
        val feature = TestPromptFeature()
        val scenario = launchSecurityCodeFragment(feature, isSecurityCodeSaveEnabled = true)
        scenario.onFragment { it.onCardChecked(it.creditCard, CreditCardValidationDelegate.Result.CanBeCreated) }

        CollectionProcessor.withFactCollection { facts ->
            scenario.onFragment {
                val editedCard = it.creditCard.copy(cardCvv = null)
                it.onCardChecked(editedCard, CreditCardValidationDelegate.Result.CanBeCreated)
                it.onSaveClicked(saveSecurityCode = true, card = editedCard)
            }

            assertEquals(
                mapOf(
                    CreditCardAutofillDialogFacts.MetadataKeys.PROMPT_TYPE to
                        CreditCardAutofillDialogFacts.PromptTypes.NEW_CARD,
                    CreditCardAutofillDialogFacts.MetadataKeys.ACTION to
                        CreditCardAutofillDialogFacts.PromptActions.SAVE,
                    CreditCardAutofillDialogFacts.MetadataKeys.CVV_SAVING_ENABLED to true,
                    CreditCardAutofillDialogFacts.MetadataKeys.CVV_TOGGLE_ON to true,
                ),
                facts
                    .cvvPromptFacts(CreditCardAutofillDialogFacts.Items.AUTOFILL_CREDIT_CARD_CVV_PROMPT_ACTION)
                    .single()
                    .cvvMetadata(),
            )
            assertEquals(
                TestPrompt(sessionId, promptRequestUID, creditCard.copy(cardCvv = null)),
                feature.confirmedPrompt,
            )
        }
    }

    @Test
    fun `GIVEN a saved card with the same security code WHEN the card is checked THEN no security code prompt is reported`() {
        val scenario = launchSecurityCodeFragment(TestPromptFeature(), isSecurityCodeSaveEnabled = true)

        CollectionProcessor.withFactCollection { facts ->
            scenario.onFragment {
                it.onCardChecked(it.creditCard, updateOfSavedCard(savedCvv = "123"))

                assertTrue(facts.isEmpty())
                assertNull(it.cvvPromptType)
            }
        }
    }

    @Test
    fun `GIVEN a saved card with a different security code WHEN the card is checked THEN the existing card prompt is reported`() {
        val scenario = launchSecurityCodeFragment(TestPromptFeature(), isSecurityCodeSaveEnabled = true)

        CollectionProcessor.withFactCollection { facts ->
            scenario.onFragment { it.onCardChecked(it.creditCard, updateOfSavedCard(savedCvv = "456")) }

            assertEquals(
                mapOf(
                    CreditCardAutofillDialogFacts.MetadataKeys.PROMPT_TYPE to
                        CreditCardAutofillDialogFacts.PromptTypes.EXISTING_CARD
                ),
                facts.single().cvvMetadata(),
            )
        }
    }

    @Test
    fun `GIVEN a saved card with the same security code WHEN the user changes the security code by editing the card THEN the existing card prompt is reported`() {
        val scenario = launchSecurityCodeFragment(TestPromptFeature(), isSecurityCodeSaveEnabled = true)

        CollectionProcessor.withFactCollection { facts ->
            scenario.onFragment {
                it.onCardChecked(it.creditCard, updateOfSavedCard(savedCvv = "123"))
                it.onCardChecked(it.creditCard.copy(cardCvv = "4567"), updateOfSavedCard(savedCvv = "123"))
            }

            assertEquals(
                mapOf(
                    CreditCardAutofillDialogFacts.MetadataKeys.PROMPT_TYPE to
                        CreditCardAutofillDialogFacts.PromptTypes.EXISTING_CARD
                ),
                facts.single().cvvMetadata(),
            )
        }
    }

    @Test
    fun `GIVEN no security code prompt was reported WHEN save is clicked THEN no security code action is reported`() {
        val scenario = launchSecurityCodeFragment(TestPromptFeature(), isSecurityCodeSaveEnabled = true)

        CollectionProcessor.withFactCollection { facts ->
            scenario.onFragment { it.onSaveClicked(saveSecurityCode = true) }

            assertTrue(
                facts
                    .cvvPromptFacts(CreditCardAutofillDialogFacts.Items.AUTOFILL_CREDIT_CARD_CVV_PROMPT_ACTION)
                    .isEmpty()
            )
        }
    }
}
