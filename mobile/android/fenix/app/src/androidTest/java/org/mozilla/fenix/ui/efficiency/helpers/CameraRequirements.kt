/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.ui.efficiency.helpers

import android.hardware.camera2.CameraAccessException
import org.mozilla.fenix.ui.efficiency.core.EffInapplicable
import org.mozilla.fenix.ui.efficiency.core.EffInfraException

internal fun requireUsableCamera(hasCameraFeature: Boolean, cameraIds: () -> Array<String>?) {
    if (!hasCameraFeature) {
        throw EffInapplicable("camera_unavailable", "This test requires a camera on the device")
    }

    val message = "The device advertises a camera, but the camera service could not enumerate one"
    val failure =
        try {
            if (cameraIds().isNullOrEmpty()) EffInfraException("camera_service_unavailable", message) else null
        } catch (e: CameraAccessException) {
            if (e.reason == CameraAccessException.CAMERA_DISCONNECTED) {
                EffInfraException("camera_service_unavailable", message, e)
            } else {
                e
            }
        }
    if (failure != null) throw failure
}
