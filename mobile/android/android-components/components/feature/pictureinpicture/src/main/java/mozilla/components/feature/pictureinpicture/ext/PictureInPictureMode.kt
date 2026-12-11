/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.pictureinpicture.ext

import android.app.Activity
import android.app.PictureInPictureParams
import android.os.Build
import android.util.Rational
import mozilla.components.concept.base.crash.CrashReporting
import mozilla.components.support.base.log.logger.Logger

private val logger = Logger("PictureInPicture")

// https://developer.android.com/reference/android/app/PictureInPictureParams.Builder#setAspectRatio(android.util.Rational)
private const val MAX_ASPECT_RATIO = 2.39

/**
 * Puts the activity in picture-in-picture mode, returning whether it went into it. Some devices refuse with an
 * [IllegalStateException] even when picture-in-picture is supported, and the system refuses some aspect ratios with an
 * [IllegalArgumentException]; both are logged and reported instead of thrown.
 *
 * @param params The parameters of the picture-in-picture window, or null to not enter it.
 * @param crashReporter Reports the exception when picture-in-picture mode is refused.
 */
fun Activity.tryEnterPictureInPictureMode(
    params: PictureInPictureParams?,
    crashReporter: CrashReporting?,
): Boolean {
    params ?: return false
    return try {
        enterPictureInPictureMode(params)
    } catch (e: IllegalStateException) {
        logger.warn("Entering picture-in-picture mode failed", e)
        crashReporter?.submitCaughtException(e)
        false
    } catch (e: IllegalArgumentException) {
        // https://cs.android.com/android/platform/superproject/main/+/main:frameworks/base/services/core/java/com/android/server/wm/ActivityClientController.java;drc=2567782fb32058a912e3cdf752d612ede280cc38;l=1076
        logger.warn("Aspect ratio refused, not entering picture-in-picture mode", e)
        crashReporter?.submitCaughtException(e)
        false
    }
}

/**
 * Updates the picture-in-picture parameters of the activity, keeping the current ones if the system refuses the aspect
 * ratio with an [IllegalArgumentException], which is logged and reported instead of thrown.
 *
 * @param params The new parameters of the picture-in-picture window.
 * @param crashReporter Reports the exception when the parameters are refused.
 */
internal fun Activity.trySetPictureInPictureParams(params: PictureInPictureParams, crashReporter: CrashReporting?) {
    try {
        setPictureInPictureParams(params)
    } catch (e: IllegalArgumentException) {
        logger.warn("Aspect ratio refused, keeping the current picture-in-picture parameters", e)
        crashReporter?.submitCaughtException(e)
    }
}

/**
 * Returns the parameters of a picture-in-picture window fitting a [width] by [height] video.
 *
 * @param width The width of the video, or null if unknown.
 * @param height The height of the video, or null if unknown.
 * @param autoEnter Whether the activity enters picture-in-picture mode by itself when the user leaves it, or null to
 *   leave it unset. Ignored before Android 12.
 */
internal fun pictureInPictureParams(
    width: Int?,
    height: Int?,
    autoEnter: Boolean? = null,
): PictureInPictureParams {
    val aspectRatio = if (width != null && height != null) aspectRatioFor(width, height) else null
    val builder = PictureInPictureParams.Builder().setAspectRatio(aspectRatio)
    if (autoEnter != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        builder.setAutoEnterEnabled(autoEnter)
    }
    return builder.build()
}

/**
 * Returns the aspect ratio of a [width] by [height] video, clamped to the range Android accepts for a
 * picture-in-picture window, or null if the size is unknown.
 */
internal fun aspectRatioFor(width: Int, height: Int): Rational? =
    if (width <= 0 || height <= 0) {
        null
    } else {
        Rational(
            minOf(width, (height * MAX_ASPECT_RATIO).toInt()),
            minOf(height, (width * MAX_ASPECT_RATIO).toInt()),
        )
    }
