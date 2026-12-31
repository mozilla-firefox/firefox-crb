/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.components

import mozilla.appservices.adsclient.MozAdsNimbusConfig
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.mozilla.fenix.nimbus.AdsClientStartup
import org.mozilla.fenix.nimbus.FxNimbus

class AdsTest {

    @Test
    fun `WHEN calling getCoenrollingFeatureIds THEN adsClientStartup is included`() {
        assertTrue(FxNimbus.getCoenrollingFeatureIds().contains("adsClientStartup"))
    }

    @Test
    fun `WHEN the feature has no value THEN the Nimbus config is empty`() {
        assertEquals(MozAdsNimbusConfig(), AdsClientStartup().toMozAdsNimbusConfig())
    }

    @Test
    fun `WHEN the feature has flags THEN they are all passed to the Nimbus config`() {
        val feature =
            AdsClientStartup(
                booleanFlags = mapOf("ohttp" to true, "unknown" to false),
                integerFlags = mapOf("cacheTtlSeconds" to 900),
                stringFlags = mapOf("cacheMode" to "networkFirst"),
            )

        assertEquals(
            MozAdsNimbusConfig(
                booleanFlags = mapOf("ohttp" to true, "unknown" to false),
                integerFlags = mapOf("cacheTtlSeconds" to 900L),
                stringFlags = mapOf("cacheMode" to "networkFirst"),
            ),
            feature.toMozAdsNimbusConfig(),
        )
    }
}
