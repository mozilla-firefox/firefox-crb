/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components

import android.content.Context
import mozilla.appservices.adsclient.MozAdsNimbusConfig
import mozilla.components.service.mars.MozAdsClientProvider
import org.mozilla.fenix.nimbus.AdsClientStartup
import org.mozilla.fenix.nimbus.FxNimbus

/** Provides access to Mozilla Ads related components. */
class Ads(private val context: Context) {

    val lazyAdsClientProvider = lazy {
        MozAdsClientProvider.also {
            it.initialize(
                context = context,
                nimbusConfig = FxNimbus.features.adsClientStartup.value().toMozAdsNimbusConfig(),
            )
        }
    }
}

internal fun AdsClientStartup.toMozAdsNimbusConfig() =
    MozAdsNimbusConfig(
        booleanFlags = booleanFlags,
        integerFlags = integerFlags.mapValues { it.value.toLong() },
        stringFlags = stringFlags,
    )
