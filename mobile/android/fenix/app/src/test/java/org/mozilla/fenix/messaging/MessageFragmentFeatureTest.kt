/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.messaging

import androidx.fragment.app.DialogFragment
import androidx.fragment.app.FragmentActivity
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import mozilla.components.service.nimbus.messaging.Message
import mozilla.components.service.nimbus.messaging.MessageContent
import mozilla.components.service.nimbus.messaging.MessageData
import mozilla.components.service.nimbus.messaging.MessageSurfaceId
import mozilla.components.service.nimbus.messaging.MessageSurfaceKey
import mozilla.components.service.nimbus.messaging.NoSurfaceOptions
import mozilla.components.service.nimbus.messaging.TypedMessage
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.components.AppStore
import org.mozilla.fenix.components.appstate.AppAction.MessagingAction.ConsumeMessageToShow
import org.mozilla.fenix.components.appstate.AppAction.MessagingAction.UpdateMessageToShow
import org.mozilla.fenix.messaging.MessageFragmentFeature.Companion.findMessageToShow
import org.mozilla.fenix.messaging.MessageFragmentFeature.Companion.getMessageIdFromArgs
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class MessageFragmentFeatureTest {
    private data object TestContent : MessageContent

    private val surveyKey =
        MessageSurfaceKey(FenixMessageSurfaceId.SURVEY) { TypedMessage(it.id, NoSurfaceOptions, TestContent) }

    private val homescreenKey =
        MessageSurfaceKey(FenixMessageSurfaceId.HOMESCREEN) { message ->
            TypedMessage(message.id, NoSurfaceOptions, TestContent).takeUnless { message.id.startsWith("unshowable") }
        }

    private val testDispatcher = StandardTestDispatcher()
    private lateinit var activity: FragmentActivity
    private lateinit var appStore: AppStore
    private lateinit var feature: MessageFragmentFeature

    @Before
    fun setup() {
        activity = Robolectric.buildActivity(FragmentActivity::class.java).create().start().resume().get()
        appStore = AppStore()
        feature =
            MessageFragmentFeature(
                appStore = appStore,
                fragmentManager = activity.supportFragmentManager,
                createFragments = mapOf(surveyKey to { DialogFragment() }, homescreenKey to { DialogFragment() }),
                mainDispatcher = testDispatcher,
            )
    }

    @Test
    fun `GIVEN no message to show WHEN started THEN no dialog is shown`() =
        runTest(testDispatcher) {
            feature.start()
            settle()

            assertEquals(emptyList<String?>(), shownMessageIds())
        }

    @Test
    fun `GIVEN a message to show WHEN started THEN a dialog for the message is shown`() =
        runTest(testDispatcher) {
            appStore.dispatch(UpdateMessageToShow(createMessage("survey-1")))
            settle()

            feature.start()
            settle()

            assertEquals(listOf("survey-1"), shownMessageIds())
        }

    @Test
    fun `GIVEN started WHEN a message to show is added THEN a dialog for the message is shown`() =
        runTest(testDispatcher) {
            feature.start()
            settle()

            appStore.dispatch(UpdateMessageToShow(createMessage("survey-1")))
            settle()

            assertEquals(listOf("survey-1"), shownMessageIds())
        }

    @Test
    fun `GIVEN a shown dialog WHEN the message to show is consumed THEN the dialog is dismissed`() =
        runTest(testDispatcher) {
            feature.start()
            settle()
            appStore.dispatch(UpdateMessageToShow(createMessage("survey-1")))
            settle()

            appStore.dispatch(ConsumeMessageToShow(FenixMessageSurfaceId.SURVEY))
            settle()

            assertEquals(emptyList<String?>(), shownMessageIds())
        }

    @Test
    fun `GIVEN a shown dialog WHEN the message to show is replaced THEN the dialog is replaced`() =
        runTest(testDispatcher) {
            feature.start()
            settle()
            appStore.dispatch(UpdateMessageToShow(createMessage("survey-1")))
            settle()

            appStore.dispatch(UpdateMessageToShow(createMessage("survey-2")))
            settle()

            assertEquals(listOf("survey-2"), shownMessageIds())
        }

    @Test
    fun `GIVEN a shown dialog WHEN the message to show is updated THEN the dialog is kept`() =
        runTest(testDispatcher) {
            feature.start()
            settle()
            appStore.dispatch(UpdateMessageToShow(createMessage("survey-1")))
            settle()
            val shown = activity.supportFragmentManager.fragments.single()

            appStore.dispatch(UpdateMessageToShow(createMessage("survey-1", text = "updated")))
            settle()

            assertEquals(listOf(shown), activity.supportFragmentManager.fragments)
        }

    @Test
    fun `GIVEN started WHEN a message for a surface without a fragment is added THEN no dialog is shown`() =
        runTest(testDispatcher) {
            feature.start()
            settle()

            appStore.dispatch(UpdateMessageToShow(createMessage("microsurvey-1", FenixMessageSurfaceId.MICROSURVEY)))
            settle()

            assertEquals(emptyList<String?>(), shownMessageIds())
        }

    @Test
    fun `GIVEN started WHEN a message that the surface cannot show is added THEN no dialog is shown`() =
        runTest(testDispatcher) {
            feature.start()
            settle()

            appStore.dispatch(UpdateMessageToShow(createMessage("unshowable-1", FenixMessageSurfaceId.HOMESCREEN)))
            settle()

            assertEquals(emptyList<String?>(), shownMessageIds())
        }

    @Test
    fun `GIVEN a shown dialog WHEN the message to show is replaced by a message that the surface cannot show THEN the dialog is dismissed`() =
        runTest(testDispatcher) {
            feature.start()
            settle()
            appStore.dispatch(UpdateMessageToShow(createMessage("homescreen-1", FenixMessageSurfaceId.HOMESCREEN)))
            settle()

            appStore.dispatch(UpdateMessageToShow(createMessage("unshowable-1", FenixMessageSurfaceId.HOMESCREEN)))
            settle()

            assertEquals(emptyList<String?>(), shownMessageIds())
        }

    @Test
    fun `GIVEN messages for two surfaces WHEN started THEN a dialog for each message is shown`() =
        runTest(testDispatcher) {
            appStore.dispatch(UpdateMessageToShow(createMessage("survey-1")))
            appStore.dispatch(UpdateMessageToShow(createMessage("homescreen-1", FenixMessageSurfaceId.HOMESCREEN)))
            settle()

            feature.start()
            settle()

            assertEquals(listOf("homescreen-1", "survey-1"), shownMessageIds().sortedBy { it })
        }

    @Test
    fun `GIVEN dialogs for two surfaces WHEN the message to show for one surface is consumed THEN only its dialog is dismissed`() =
        runTest(testDispatcher) {
            feature.start()
            settle()
            appStore.dispatch(UpdateMessageToShow(createMessage("survey-1")))
            appStore.dispatch(UpdateMessageToShow(createMessage("homescreen-1", FenixMessageSurfaceId.HOMESCREEN)))
            settle()

            appStore.dispatch(ConsumeMessageToShow(FenixMessageSurfaceId.SURVEY))
            settle()

            assertEquals(listOf("homescreen-1"), shownMessageIds())
        }

    @Test
    fun `GIVEN a shown dialog THEN the dialog finds its message to show`() =
        runTest(testDispatcher) {
            feature.start()
            settle()
            appStore.dispatch(UpdateMessageToShow(createMessage("survey-1")))
            settle()

            val found =
                activity.supportFragmentManager.fragments.map { it.findMessageToShow(appStore, surveyKey.decoder)?.id }

            assertEquals(listOf("survey-1"), found)
        }

    @Test
    fun `GIVEN a shown dialog WHEN the message to show is consumed while stopped THEN the dialog does not find its message`() =
        runTest(testDispatcher) {
            feature.start()
            settle()
            appStore.dispatch(UpdateMessageToShow(createMessage("survey-1")))
            settle()
            feature.stop()

            appStore.dispatch(ConsumeMessageToShow(FenixMessageSurfaceId.SURVEY))
            settle()

            val found =
                activity.supportFragmentManager.fragments.map { it.findMessageToShow(appStore, surveyKey.decoder)?.id }

            assertEquals(listOf<String?>(null), found)
        }

    @Test
    fun `GIVEN a shown dialog WHEN the message to show is consumed while stopped THEN the dialog is dismissed on start`() =
        runTest(testDispatcher) {
            feature.start()
            settle()
            appStore.dispatch(UpdateMessageToShow(createMessage("survey-1")))
            settle()
            feature.stop()

            appStore.dispatch(ConsumeMessageToShow(FenixMessageSurfaceId.SURVEY))
            settle()

            assertEquals(listOf("survey-1"), shownMessageIds())

            feature.start()
            settle()

            assertEquals(emptyList<String?>(), shownMessageIds())
        }

    private fun TestScope.settle() = testScheduler.advanceUntilIdle()

    private fun shownMessageIds(): List<String?> =
        activity.supportFragmentManager.fragments.filterIsInstance<DialogFragment>().map { it.getMessageIdFromArgs() }

    private fun createMessage(
        id: String,
        surface: MessageSurfaceId = FenixMessageSurfaceId.SURVEY,
        text: String = "text",
    ): Message {
        val data: MessageData =
            mockk(relaxed = true) {
                every { this@mockk.surface } returns surface
                every { this@mockk.text } returns text
            }
        return Message(
            id = id,
            data = data,
            metadata = Message.Metadata(id = id),
        )
    }
}
