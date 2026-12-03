/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components.lens

import android.app.Activity
import android.content.ClipData
import android.content.ComponentName
import android.content.Intent
import android.content.pm.ProviderInfo
import android.net.Uri
import android.os.Looper
import androidx.activity.result.ActivityResult
import io.mockk.every
import io.mockk.mockk
import kotlin.test.assertNotNull
import mozilla.components.browser.state.action.SearchAction
import mozilla.components.browser.state.search.RegionState
import mozilla.components.browser.state.search.SearchEngine
import mozilla.components.browser.state.state.BrowserState
import mozilla.components.browser.state.state.SearchState
import mozilla.components.browser.state.store.BrowserStore
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.GleanMetrics.GoogleLens
import org.mozilla.fenix.HomeActivity.Companion.LENS_RESULT_URL
import org.mozilla.fenix.HomeActivity.Companion.OPEN_TO_BROWSER_AND_LOAD
import org.mozilla.fenix.IntentReceiverActivity
import org.mozilla.fenix.ext.components
import org.mozilla.fenix.helpers.FenixGleanTestRule
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class ImageSearchActivityTest {

    @get:Rule val gleanTestRule = FenixGleanTestRule(testContext)

    private val imageUri: Uri = Uri.parse("content://media/external/images/media/1")
    private val otherUri: Uri = Uri.parse("content://media/external/images/media/2")

    @Before
    fun setUp() {
        enableLens()
    }

    @Test
    fun `GIVEN a shared image WHEN created THEN the image is handed to LensCameraActivity`() {
        val activity = createActivity(imageShareIntent(imageUri))

        val lensIntent = assertNotNull(shadowOf(activity).peekNextStartedActivity())
        assertEquals(ComponentName(activity, LensCameraActivity::class.java), lensIntent.component)
        assertEquals(imageUri, lensIntent.data)
        assertTrue(lensIntent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0)
        assertEquals(SOURCE_IMAGE_SHARE, lensIntent.getStringExtra(LensCameraActivity.EXTRA_IMAGE_SOURCE))
        assertFalse(activity.isFinishing)
    }

    @Test
    fun `GIVEN Lens returns a result WHEN handleLensResult is called THEN the result is forwarded to the browser`() {
        val activity = createActivity(imageShareIntent(imageUri))
        shadowOf(activity).nextStartedActivity

        activity.handleLensResult(
            ActivityResult(
                Activity.RESULT_OK,
                Intent().putExtra(LensCameraActivity.EXTRA_LENS_RESULT_URL, "https://lens.google.com/results"),
            )
        )

        val browserIntent = assertNotNull(shadowOf(activity).peekNextStartedActivity())
        assertEquals(ComponentName(activity, IntentReceiverActivity::class.java), browserIntent.component)
        assertTrue(browserIntent.getBooleanExtra(OPEN_TO_BROWSER_AND_LOAD, false))
        assertEquals("https://lens.google.com/results", browserIntent.getStringExtra(LENS_RESULT_URL))
        assertTrue(activity.isFinishing)
    }

    @Test
    fun `GIVEN Lens was cancelled WHEN handleLensResult is called THEN it finishes without forwarding`() {
        val activity = createActivity(imageShareIntent(imageUri))
        shadowOf(activity).nextStartedActivity

        activity.handleLensResult(ActivityResult(Activity.RESULT_CANCELED, null))

        assertNull(shadowOf(activity).peekNextStartedActivity())
        assertTrue(activity.isFinishing)
    }

    @Test
    fun `GIVEN the sender granted no read access WHEN created THEN it is recorded as a failure`() {
        val intent =
            Intent(Intent.ACTION_SEND).apply {
                type = "image/jpeg"
                putExtra(Intent.EXTRA_STREAM, imageUri)
            }

        assertRecordedAsFailure(createActivity(intent))
    }

    @Test
    fun `GIVEN a file uri WHEN created THEN it is recorded as a failure`() {
        assertRecordedAsFailure(createActivity(imageShareIntent(Uri.parse("file:///data/data/x/image.jpg"))))
    }

    @Test
    fun `GIVEN a content uri under our own authority WHEN created THEN it is recorded as a failure`() {
        val ownUri = Uri.parse("content://${testContext.packageName}.fileprovider/x.jpg")

        assertRecordedAsFailure(createActivity(imageShareIntent(ownUri)))
    }

    @Test
    fun `GIVEN no image uri WHEN created THEN it is recorded as a failure`() {
        assertRecordedAsFailure(createActivity(imageShareIntent(uri = null)))
    }

    @Test
    fun `GIVEN the lens integration is disabled WHEN created THEN it finishes without recording anything`() {
        every { testContext.components.settings.googleLensIntegrationEnabled } returns false

        assertSkippedSilently(createActivity(imageShareIntent(imageUri)))
    }

    @Test
    fun `GIVEN the lens user preference is off WHEN created THEN it finishes without recording anything`() {
        every { testContext.components.settings.googleLensIntegrationUserEnabled } returns false

        assertSkippedSilently(createActivity(imageShareIntent(imageUri)))
    }

    @Test
    fun `GIVEN a non-Google default engine WHEN created THEN it finishes without recording anything`() {
        enableLens(engineId = "ddg")

        assertSkippedSilently(createActivity(imageShareIntent(imageUri)))
    }

    @Test
    fun `GIVEN the search engines are still loading WHEN created THEN it waits instead of ignoring the image`() {
        enableLens(searchLoaded = false)

        val activity = createActivity(imageShareIntent(imageUri))

        assertNull(shadowOf(activity).peekNextStartedActivity())
        assertFalse(activity.isFinishing)
    }

    @Test
    fun `GIVEN the search engines are still loading WHEN the activity is recreated THEN the image is handed over once they load`() {
        enableLens(searchLoaded = false)
        val store = testContext.components.core.store
        val controller = Robolectric.buildActivity(ImageSearchActivity::class.java, imageShareIntent(imageUri)).setup()

        controller.recreate()
        store.dispatch(
            SearchAction.SetSearchEnginesAction(
                regionSearchEngines = store.state.search.regionSearchEngines,
                customSearchEngines = emptyList(),
                hiddenSearchEngines = emptyList(),
                disabledSearchEngineIds = emptyList(),
                additionalSearchEngines = emptyList(),
                additionalAvailableSearchEngines = emptyList(),
                userSelectedSearchEngineId = null,
                userSelectedSearchEngineName = null,
                userSelectedPrivateSearchEngineId = null,
                userSelectedPrivateSearchEngineName = null,
                regionDefaultSearchEngineId = store.state.search.regionDefaultSearchEngineId!!,
                regionSearchEnginesOrder = emptyList(),
                searchEnginesConfigurationId = null,
            )
        )
        shadowOf(Looper.getMainLooper()).idle()

        val activity = controller.get()
        val lensIntent = assertNotNull(shadowOf(activity).peekNextStartedActivity())
        assertEquals(ComponentName(activity, LensCameraActivity::class.java), lensIntent.component)
        assertFalse(activity.isFinishing)
    }

    @Test
    fun `GIVEN Lens was launched WHEN the activity is recreated THEN Lens is not launched again`() {
        val controller = Robolectric.buildActivity(ImageSearchActivity::class.java, imageShareIntent(imageUri)).setup()
        shadowOf(Looper.getMainLooper()).idle()
        shadowOf(controller.get()).nextStartedActivity

        controller.recreate()
        shadowOf(Looper.getMainLooper()).idle()

        assertNull(shadowOf(controller.get()).peekNextStartedActivity())
        assertFalse(controller.get().isFinishing)
    }

    @Test
    fun `GIVEN a content uri from one of our providers under a foreign-looking authority WHEN checked THEN it is rejected`() {
        val authority = "com.example.not.ours"
        shadowOf(testContext.packageManager)
            .addOrUpdateProvider(
                ProviderInfo().apply {
                    this.authority = authority
                    packageName = testContext.packageName
                    name = "TestProvider"
                }
            )

        assertFalse(Uri.parse("content://$authority/x.jpg").isAcceptableExternalImage(testContext))
    }

    @Test
    fun `GIVEN a content uri from another app WHEN checked THEN it is accepted`() {
        assertTrue(imageUri.isAcceptableExternalImage(testContext))
    }

    @Test
    fun `GIVEN clip data and a stream extra WHEN extracting the image uri THEN the clip data uri is used`() {
        val intent =
            Intent().apply {
                clipData = ClipData.newRawUri(null, imageUri)
                putExtra(Intent.EXTRA_STREAM, otherUri)
            }

        assertEquals(imageUri, intent.extractImageUri())
    }

    @Test
    fun `GIVEN only a stream extra WHEN extracting the image uri THEN it is used`() {
        val intent = Intent().apply { putExtra(Intent.EXTRA_STREAM, imageUri) }

        assertEquals(imageUri, intent.extractImageUri())
    }

    @Test
    fun `GIVEN a list of stream uris WHEN extracting the image uri THEN the first one is used`() {
        val intent =
            Intent().apply { putParcelableArrayListExtra(Intent.EXTRA_STREAM, arrayListOf(imageUri, otherUri)) }

        assertEquals(imageUri, intent.extractImageUri())
    }

    private fun assertNotHandedOff(activity: ImageSearchActivity) {
        assertNull(shadowOf(activity).peekNextStartedActivity())
        assertTrue(activity.isFinishing)
    }

    private fun assertSkippedSilently(activity: ImageSearchActivity) {
        assertNotHandedOff(activity)
        assertNull(GoogleLens.searchCompleted.testGetValue())
    }

    private fun assertRecordedAsFailure(activity: ImageSearchActivity) {
        assertNotHandedOff(activity)
        val event = assertNotNull(GoogleLens.searchCompleted.testGetValue()).single()
        assertEquals("false", event.extra?.get("succeeded"))
        assertEquals(SOURCE_IMAGE_SHARE, event.extra?.get("source"))
        assertNull(event.extra?.get("http_status_code"))
    }

    private fun imageShareIntent(uri: Uri?) =
        Intent(Intent.ACTION_SEND).apply {
            type = "image/jpeg"
            uri?.let { putExtra(Intent.EXTRA_STREAM, it) }
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }

    private fun enableLens(engineId: String = "google-b-1-m", searchLoaded: Boolean = true) {
        val searchState =
            SearchState(
                region = RegionState("US", "US"),
                regionSearchEngines =
                    listOf(SearchEngine(engineId, "Engine", mockk(), type = SearchEngine.Type.BUNDLED)),
                regionDefaultSearchEngineId = engineId,
                complete = searchLoaded,
            )
        every { testContext.components.settings.googleLensIntegrationEnabled } returns true
        every { testContext.components.settings.googleLensIntegrationUserEnabled } returns true
        every { testContext.components.core.store } returns BrowserStore(BrowserState(search = searchState))
    }

    private fun createActivity(intent: Intent): ImageSearchActivity {
        val activity = Robolectric.buildActivity(ImageSearchActivity::class.java, intent).setup().get()
        shadowOf(Looper.getMainLooper()).idle()
        return activity
    }
}
