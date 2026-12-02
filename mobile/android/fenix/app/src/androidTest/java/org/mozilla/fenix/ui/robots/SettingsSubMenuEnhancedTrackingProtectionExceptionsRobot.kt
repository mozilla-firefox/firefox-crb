/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.ui.robots

import android.util.Log
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.matcher.ViewMatchers.withContentDescription
import org.hamcrest.CoreMatchers.allOf
import org.mozilla.fenix.R
import org.mozilla.fenix.exceptions.trackingprotection.ui.TRACKING_PROTECTION_EXCEPTIONS_LIST_TEST_TAG
import org.mozilla.fenix.helpers.Constants.TAG
import org.mozilla.fenix.helpers.DataGenerationHelper.getStringResource
import org.mozilla.fenix.helpers.TestAssetHelper.waitingTime
import org.mozilla.fenix.helpers.click

/** Implementation of Robot Pattern for the settings Enhanced Tracking Protection Exceptions sub menu. */
class SettingsSubMenuEnhancedTrackingProtectionExceptionsRobot(private val composeTestRule: ComposeTestRule) {

    fun verifyTPExceptionsDefaultView() {
        Log.i(TAG, "verifyTPExceptionsDefaultView: Waiting for default ETP exceptions text to appear")
        waitForText(getStringResource(R.string.exceptions_empty_message_description))
        composeTestRule
            .onNodeWithText(getStringResource(R.string.exceptions_empty_message_description))
            .assertIsDisplayed()
        Log.i(
            TAG,
            "verifyTPExceptionsDefaultView: Trying to verify that the ETP exceptions learn more link is displayed",
        )
        learnMoreLink().assertIsDisplayed()
        Log.i(TAG, "verifyTPExceptionsDefaultView: Verified that the ETP exceptions learn more link is displayed")
    }

    fun openExceptionsLearnMoreLink() {
        Log.i(TAG, "openExceptionsLearnMoreLink: Trying to click the ETP exceptions learn more link")
        learnMoreLink().performClick()
        Log.i(TAG, "openExceptionsLearnMoreLink: Clicked the ETP exceptions learn more link")
    }

    fun removeOneSiteException(siteHost: String) {
        Log.i(TAG, "removeOneSiteException: Waiting for $waitingTime ms for exceptions list to exist")
        waitForExceptionsList()
        Log.i(TAG, "removeOneSiteException: Waited for $waitingTime ms for exceptions list to exist")
        Log.i(TAG, "removeOneSiteException: Trying to click the delete site exception button")
        removeSiteExceptionButton(siteHost).performClick()
        Log.i(TAG, "removeOneSiteException: Clicked the delete site exception button")
    }

    fun verifySiteExceptionExists(siteUrl: String, shouldExist: Boolean) {
        Log.i(TAG, "verifySiteExceptionExists: Waiting for $waitingTime ms for exceptions screen to load")
        composeTestRule.waitUntil(waitingTime) {
            composeTestRule
                .onAllNodesWithTag(TRACKING_PROTECTION_EXCEPTIONS_LIST_TEST_TAG)
                .fetchSemanticsNodes()
                .isNotEmpty() ||
                composeTestRule
                    .onAllNodesWithText(getStringResource(R.string.exceptions_empty_message_description))
                    .fetchSemanticsNodes()
                    .isNotEmpty()
        }
        Log.i(TAG, "verifySiteExceptionExists: Waited for $waitingTime ms for exceptions screen to load")
        val node = composeTestRule.onNodeWithText(siteUrl, substring = true, useUnmergedTree = true)
        if (shouldExist) node.assertIsDisplayed() else node.assertDoesNotExist()
    }

    private fun waitForText(text: String) {
        composeTestRule.waitUntil(waitingTime) {
            composeTestRule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
        }
    }

    private fun waitForExceptionsList() {
        composeTestRule.waitUntil(waitingTime) {
            composeTestRule
                .onAllNodesWithTag(TRACKING_PROTECTION_EXCEPTIONS_LIST_TEST_TAG)
                .fetchSemanticsNodes()
                .isNotEmpty()
        }
    }

    private fun learnMoreLink() =
        composeTestRule.onNodeWithText(getStringResource(R.string.exceptions_empty_message_learn_more_link))

    private fun removeSiteExceptionButton(siteHost: String): SemanticsNodeInteraction {
        val siteCenterY =
            composeTestRule
                .onNodeWithText(siteHost, substring = true, useUnmergedTree = true)
                .fetchSemanticsNode()
                .boundsInRoot
                .center
                .y
        val deleteButtons =
            composeTestRule.onAllNodesWithContentDescription(getStringResource(R.string.history_delete_item))
        val index =
            deleteButtons.fetchSemanticsNodes().indexOfFirst {
                siteCenterY in it.boundsInRoot.top..it.boundsInRoot.bottom
            }
        check(index >= 0) { "No delete button found for the $siteHost exception" }
        return deleteButtons[index]
    }

    class Transition(private val composeTestRule: ComposeTestRule) {
        fun goBack(
            interact: SettingsSubMenuEnhancedTrackingProtectionRobot.() -> Unit
        ): SettingsSubMenuEnhancedTrackingProtectionRobot.Transition {
            Log.i(TAG, "goBack: Trying to click the navigate up toolbar button")
            goBackButton().click()
            Log.i(TAG, "goBack: Clicked the navigate up toolbar button")

            SettingsSubMenuEnhancedTrackingProtectionRobot().interact()
            return SettingsSubMenuEnhancedTrackingProtectionRobot.Transition()
        }

        fun disableExceptions(
            interact: SettingsSubMenuEnhancedTrackingProtectionExceptionsRobot.() -> Unit
        ): Transition {
            Log.i(TAG, "disableExceptions: Trying to click the \"Turn on for all sites\" button")
            composeTestRule
                .onNodeWithTag(TRACKING_PROTECTION_EXCEPTIONS_LIST_TEST_TAG)
                .performScrollToNode(
                    hasText(getStringResource(R.string.preferences_tracking_protection_exceptions_turn_on_for_all))
                )
            composeTestRule
                .onNodeWithText(getStringResource(R.string.preferences_tracking_protection_exceptions_turn_on_for_all))
                .performClick()
            Log.i(TAG, "disableExceptions: Clicked the \"Turn on for all sites\" button")

            SettingsSubMenuEnhancedTrackingProtectionExceptionsRobot(composeTestRule).interact()
            return Transition(composeTestRule)
        }
    }
}

private fun goBackButton() = onView(allOf(withContentDescription("Navigate up")))
