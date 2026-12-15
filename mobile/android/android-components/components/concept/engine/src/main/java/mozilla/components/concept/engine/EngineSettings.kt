/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.concept.engine

import mozilla.components.concept.engine.EngineSession.SafeBrowsingPolicy
import mozilla.components.concept.engine.EngineSession.TrackingProtectionPolicy
import mozilla.components.concept.engine.request.RequestInterceptor
import mozilla.components.concept.settings.Settings
import mozilla.components.concept.settings.UnsupportedSetting

/**
 * Holds settings of an engine or session. Concrete engine implementations define how these settings are applied i.e.
 * whether a setting is applied on an engine or session instance.
 */
@Suppress("UnnecessaryAbstractClass")
abstract class EngineSettings : Settings() {
    /** Setting to control tracking protection. */
    open var trackingProtectionPolicy: TrackingProtectionPolicy? by UnsupportedSetting()

    /** Setting to control tracking protection. */
    open var safeBrowsingPolicy: Array<SafeBrowsingPolicy> by UnsupportedSetting()

    /** Setting to intercept and override requests. */
    open var requestInterceptor: RequestInterceptor? by UnsupportedSetting()

    /** Setting to provide a delegate for handling download requests initiated by the engine. */
    open var downloadDelegate: DownloadDelegate? by UnsupportedSetting()

    /** Setting to control the Firefox Relay feature state. */
    open var firefoxRelay: Engine.FirefoxRelayMode? by UnsupportedSetting()
}
