/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.translations

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import mozilla.components.concept.engine.translate.Language
import mozilla.components.concept.engine.translate.TranslationError
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.R

@RunWith(AndroidJUnit4::class)
class TranslationsDialogBottomSheetTest {

    @get:Rule val composeTestRule = createComposeRule()

    private val english = Language(code = "en", localizedDisplayName = "English")
    private val german = Language(code = "de", localizedDisplayName = "German")

    private fun setContent(
        state: TranslationsDialogState,
        checkboxState: AlwaysTranslateCheckboxState?,
        onCheckedChange: (Boolean) -> Unit = {},
    ) {
        composeTestRule.setContent {
            TranslationsDialogBottomSheet(
                translationsDialogState = state,
                learnMoreUrl = "",
                showPageSettings = true,
                onSettingClicked = {},
                onLearnMoreClicked = {},
                onPositiveButtonClicked = {},
                onNegativeButtonClicked = {},
                onFromDropdownSelected = {},
                onToDropdownSelected = {},
                alwaysTranslateCheckboxState = checkboxState,
                onAlwaysTranslateCheckedChange = onCheckedChange,
            )
        }
    }

    private val untranslatedState =
        TranslationsDialogState(
            positiveButtonType = PositiveButtonType.Enabled,
            fromLanguages = listOf(english, german),
            toLanguages = listOf(english, german),
            initialFrom = english,
            initialTo = german,
        )

    private val label =
        testContext.getString(R.string.translation_option_bottom_sheet_always_translate_in_language, "English")

    @Test
    fun `GIVEN an untranslated page WHEN the always translate checkbox is clicked THEN the callback is invoked with true`() {
        val changes = mutableListOf<Boolean>()
        setContent(untranslatedState, AlwaysTranslateCheckboxState(isChecked = false)) { changes.add(it) }

        composeTestRule.onNodeWithText(label).assertIsDisplayed()
        composeTestRule.onNodeWithTag(ALWAYS_TRANSLATE_CHECKBOX_TEST_TAG).assertIsOff().performClick()

        assertEquals(listOf(true), changes)
    }

    @Test
    fun `GIVEN the always translate setting is on WHEN the checkbox is clicked THEN the callback is invoked with false`() {
        val changes = mutableListOf<Boolean>()
        setContent(
            untranslatedState.copy(isTranslated = true, translatedPageTitle = "Translated"),
            AlwaysTranslateCheckboxState(isChecked = true),
        ) {
            changes.add(it)
        }

        composeTestRule.onNodeWithTag(ALWAYS_TRANSLATE_CHECKBOX_TEST_TAG).assertIsOn().performClick()

        assertEquals(listOf(false), changes)
    }

    @Test
    fun `GIVEN the checkbox is disabled WHEN it is clicked THEN the callback is not invoked`() {
        val changes = mutableListOf<Boolean>()
        setContent(untranslatedState, AlwaysTranslateCheckboxState(isChecked = false, isEnabled = false)) {
            changes.add(it)
        }

        composeTestRule.onNodeWithTag(ALWAYS_TRANSLATE_CHECKBOX_TEST_TAG).assertIsNotEnabled().performClick()

        assertTrue(changes.isEmpty())
    }

    @Test
    fun `GIVEN no checkbox state THEN the always translate checkbox is not shown`() {
        setContent(untranslatedState, null)

        composeTestRule.onNodeWithTag(ALWAYS_TRANSLATE_CHECKBOX_TEST_TAG).assertDoesNotExist()
    }

    @Test
    fun `GIVEN no from language THEN the always translate checkbox is not shown`() {
        setContent(untranslatedState.copy(initialFrom = null), AlwaysTranslateCheckboxState(isChecked = false))

        composeTestRule.onNodeWithTag(ALWAYS_TRANSLATE_CHECKBOX_TEST_TAG).assertDoesNotExist()
    }

    @Test
    fun `GIVEN a translation error THEN the always translate checkbox is not shown`() {
        setContent(
            untranslatedState.copy(error = TranslationError.CouldNotTranslateError(null)),
            AlwaysTranslateCheckboxState(isChecked = false),
        )

        composeTestRule.onNodeWithTag(ALWAYS_TRANSLATE_CHECKBOX_TEST_TAG).assertDoesNotExist()
    }
}
