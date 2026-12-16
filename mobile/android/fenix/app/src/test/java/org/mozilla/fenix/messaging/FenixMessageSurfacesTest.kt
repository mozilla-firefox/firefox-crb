/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.messaging

import mozilla.components.service.nimbus.messaging.BottomSheetOptions
import mozilla.components.service.nimbus.messaging.DialogOptions
import mozilla.components.service.nimbus.messaging.Message
import mozilla.components.service.nimbus.messaging.MessageContentType
import mozilla.components.service.nimbus.messaging.MessageContentType.DEFAULT
import mozilla.components.service.nimbus.messaging.MessageContentType.HOMESCREEN_CARD
import mozilla.components.service.nimbus.messaging.MessageContentType.MICROSURVEY
import mozilla.components.service.nimbus.messaging.MessageContentType.NOTIFICATION
import mozilla.components.service.nimbus.messaging.MessageContentType.SETTINGS_VPN_CARD
import mozilla.components.service.nimbus.messaging.MessageData
import mozilla.components.service.nimbus.messaging.MessageSurfaceId
import mozilla.components.service.nimbus.messaging.MicrosurveyAnswer
import mozilla.components.service.nimbus.messaging.MicrosurveyConfig
import mozilla.components.service.nimbus.messaging.SurfaceBottomSheetOptions
import mozilla.components.service.nimbus.messaging.SurfaceDialogOptions
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.experiments.nimbus.NullVariables
import org.mozilla.experiments.nimbus.StringHolder
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class FenixMessageSurfacesTest {
    @Before
    fun setup() {
        NullVariables.instance.setContext(testContext)
    }

    @Test
    fun `WHEN each surface decodes each content type THEN return the content types that the surface shows`() {
        val actual =
            FenixMessageSurfaces.all.mapValues { (id, key) ->
                MessageContentType.entries.filter { key.decoder.decode(createMessage(id, it)) != null }
            }

        assertEquals(
            mapOf(
                "notification" to listOf(DEFAULT, NOTIFICATION),
                "homescreen" to listOf(DEFAULT, HOMESCREEN_CARD),
                "survey" to listOf(DEFAULT, HOMESCREEN_CARD),
                "microsurvey" to listOf(DEFAULT, MICROSURVEY),
                "settings_vpn" to listOf(DEFAULT, SETTINGS_VPN_CARD),
                "homescreen_bottom_sheet" to listOf(DEFAULT, HOMESCREEN_CARD),
                "homescreen_dialog" to listOf(DEFAULT, HOMESCREEN_CARD),
                "browser_bottom_sheet" to listOf(DEFAULT, HOMESCREEN_CARD),
                "browser_dialog" to listOf(DEFAULT, HOMESCREEN_CARD),
            ),
            actual,
        )
    }

    @Test
    fun `WHEN a bottom sheet message is decoded THEN return its options, or the default options`() {
        val options = listOf(null, SurfaceBottomSheetOptions(dismissOnOutsideClick = false))

        assertEquals(
            listOf(BottomSheetOptions(dismissOnOutsideClick = true), BottomSheetOptions(dismissOnOutsideClick = false)),
            options.map {
                FenixMessageSurfaces.HOMESCREEN_BOTTOM_SHEET.decoder
                    .decode(createMessage("homescreen_bottom_sheet", HOMESCREEN_CARD, surfaceBottomSheetOptions = it))
                    ?.surfaceOptions
            },
        )
    }

    @Test
    fun `WHEN a dialog message is decoded THEN return its options, or the default options`() {
        val options = listOf(null, SurfaceDialogOptions(fullScreen = true, dismissOnOutsideClick = true))

        assertEquals(
            listOf(
                DialogOptions(fullScreen = false, dismissOnOutsideClick = false),
                DialogOptions(fullScreen = true, dismissOnOutsideClick = true),
            ),
            options.map {
                FenixMessageSurfaces.BROWSER_DIALOG.decoder
                    .decode(createMessage("browser_dialog", HOMESCREEN_CARD, surfaceDialogOptions = it))
                    ?.surfaceOptions
            },
        )
    }

    private fun createMessage(
        surface: MessageSurfaceId,
        content: MessageContentType,
        surfaceBottomSheetOptions: SurfaceBottomSheetOptions? = null,
        surfaceDialogOptions: SurfaceDialogOptions? = null,
    ) =
        Message(
            id = "$surface-$content",
            data =
                MessageData(
                    surface = surface,
                    content = content,
                    title = StringHolder(null, "Title"),
                    microsurveyConfig = MicrosurveyConfig(answers = listOf(MicrosurveyAnswer())),
                    surfaceBottomSheetOptions = surfaceBottomSheetOptions,
                    surfaceDialogOptions = surfaceDialogOptions,
                ),
            metadata = Message.Metadata(id = "$surface-$content"),
        )
}
