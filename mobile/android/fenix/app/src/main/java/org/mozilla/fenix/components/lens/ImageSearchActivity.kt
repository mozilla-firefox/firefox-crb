/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components.lens

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.result.ActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.VisibleForTesting
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import mozilla.components.feature.search.ext.waitForSelectedOrDefaultSearchEngine
import mozilla.components.support.utils.ext.getParcelableArrayListExtraCompat
import mozilla.components.support.utils.ext.getParcelableExtraCompat
import org.mozilla.fenix.ext.components
import org.mozilla.fenix.ext.isGoogleSearchEngine

@VisibleForTesting internal const val SOURCE_IMAGE_SHARE = "image_share"

/**
 * Searches an image shared to Firefox with Google Lens. [org.mozilla.fenix.IntentReceiverActivity] passes image shares
 * on to this activity, which hands the image to [LensCameraActivity] to upload behind the first-run opt-out sheet and
 * then opens the result in the browser. Vivo's drag-and-drop ("Drag & Go") delivers an image dropped onto Firefox as
 * one of these shares.
 *
 * The share comes from an untrusted app, so only an image the sender explicitly delegated read access to
 * ([hasDelegatedReadAccess]) and that is not our own ([isAcceptableExternalImage]) is uploaded.
 */
class ImageSearchActivity : AppCompatActivity() {

    private val lensLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult(), ::handleLensResult)

    private var lensLaunched = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // On recreation the in-flight result is still delivered to the re-registered launcher.
        lensLaunched = savedInstanceState?.getBoolean(STATE_LENS_LAUNCHED, false) == true
        if (lensLaunched) return

        val settings = components.settings
        if (!settings.googleLensIntegrationEnabled || !settings.googleLensIntegrationUserEnabled) {
            finish()
            return
        }

        // A share can start the process, and the search engines are still loading from disk then.
        components.core.store.waitForSelectedOrDefaultSearchEngine { engine ->
            lifecycleScope.launch(Dispatchers.Main) {
                if (engine.isGoogleSearchEngine()) {
                    searchSharedImage()
                } else {
                    finish()
                }
            }
        }
    }

    private suspend fun searchSharedImage() {
        val imageUri = intent.extractImageUri()
        if (imageUri == null || !intent.hasDelegatedReadAccess() || !imageUri.isAcceptableExternalImage(this)) {
            // Recorded as a failed search, so the data shows how often a share carries nothing we can use.
            runLensUpload(SOURCE_IMAGE_SHARE) { null }
            finish()
            return
        }

        lensLaunched = true
        lensLauncher.launch(LensCameraActivity.newImageSearchIntent(this, imageUri, SOURCE_IMAGE_SHARE))
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(STATE_LENS_LAUNCHED, lensLaunched)
    }

    @VisibleForTesting
    internal fun handleLensResult(result: ActivityResult) {
        val resultUrl = result.data?.getStringExtra(LensCameraActivity.EXTRA_LENS_RESULT_URL)
        if (result.resultCode == RESULT_OK && resultUrl != null) {
            forwardLensResultToBrowser(resultUrl)
        }
        finish()
    }

    private companion object {
        const val STATE_LENS_LAUNCHED = "lens_launched"
    }
}

/**
 * Pulls the shared image out of the clip data or `EXTRA_STREAM`, single- or list-valued. A list is taken at its first
 * entry, because Lens searches one image.
 *
 * The clip data is tried first: `IntentReceiverActivity` sanitizes the intent, which drops every extra when one of them
 * fails to unparcel, and the clip data is not an extra. For a well-formed share the framework has already copied
 * `EXTRA_STREAM` into the clip data, so the two agree.
 */
@VisibleForTesting
internal fun Intent.extractImageUri(): Uri? =
    clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.uri
        ?: getParcelableExtraCompat(Intent.EXTRA_STREAM, Uri::class.java)
        ?: getParcelableArrayListExtraCompat(Intent.EXTRA_STREAM, Uri::class.java)?.firstOrNull()

/**
 * Whether the sender handed us read access to the URI it shared, rather than expecting us to open it under our own
 * identity. Without this an app holding no permissions of its own could name any image we can read and have us upload
 * it to Lens on its behalf.
 */
@VisibleForTesting
internal fun Intent.hasDelegatedReadAccess(): Boolean = flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0

/**
 * Rejects anything that could make us read our own storage on a caller's behalf: only `content://` is accepted, and not
 * from a provider of this app, whatever its authority is named.
 */
@VisibleForTesting
internal fun Uri.isAcceptableExternalImage(context: Context): Boolean {
    val authority = authority ?: return false
    if (scheme != ContentResolver.SCHEME_CONTENT) return false
    @Suppress("DEPRECATION") val provider = context.packageManager.resolveContentProvider(authority, 0)
    return provider?.packageName != context.packageName
}
