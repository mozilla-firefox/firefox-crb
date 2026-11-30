/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.pwa.db

import androidx.room.Room
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.test.runTest
import mozilla.components.concept.engine.manifest.WebAppManifest
import mozilla.components.support.test.robolectric.testContext
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ManifestDaoTest {
    private lateinit var database: ManifestDatabase
    private lateinit var dao: ManifestDao

    @Before
    fun setUp() {
        database =
            Room.inMemoryDatabaseBuilder(testContext, ManifestDatabase::class.java).allowMainThreadQueries().build()
        dao = database.manifestDao()
    }

    @After
    fun tearDown() {
        database.close()
    }

    private suspend fun save(startUrl: String, scope: String, usedAt: Long) {
        val manifest = WebAppManifest(name = startUrl, startUrl = startUrl, scope = scope)
        dao.insertManifest(ManifestEntity(manifest).copy(usedAt = usedAt))
    }

    private suspend fun recentStartUrls(url: String, thresholdMs: Long = 1000) =
        dao.getRecentManifestsByScope(url, thresholdMs).map { it.startUrl }

    @Test
    fun `recent manifests exclude manifests not used after the threshold`() = runTest {
        save("https://example.com/stale", "https://example.com/", usedAt = 1000)
        save("https://example.com/recent", "https://example.com/", usedAt = 1001)

        assertEquals(listOf("https://example.com/recent"), recentStartUrls("https://example.com/page"))
    }

    @Test
    fun `recent manifests exclude manifests whose scope does not cover the url`() = runTest {
        save("https://example.com/app/start", "https://example.com/app/", usedAt = 2000)

        assertTrue(recentStartUrls("https://example.com/other").isEmpty())
    }

    @Test
    fun `a stale manifest with a longer scope does not hide a recent one with a broader scope`() = runTest {
        save("https://example.com/app/start", "https://example.com/app/", usedAt = 1000)
        save("https://example.com/", "https://example.com/", usedAt = 2000)

        assertEquals(listOf("https://example.com/"), recentStartUrls("https://example.com/app/sw.js"))
    }

    @Test
    fun `recent manifests are ordered by longest scope first`() = runTest {
        save("https://example.com/", "https://example.com/", usedAt = 3000)
        save("https://example.com/app/start", "https://example.com/app/", usedAt = 2000)

        assertEquals(
            listOf("https://example.com/app/start", "https://example.com/"),
            recentStartUrls("https://example.com/app/sw.js"),
        )
    }

    @Test
    fun `manifests with the same scope are ordered by most recently used first`() = runTest {
        save("https://example.com/first", "https://example.com/", usedAt = 2000)
        save("https://example.com/second", "https://example.com/", usedAt = 3000)

        assertEquals(
            listOf("https://example.com/second", "https://example.com/first"),
            recentStartUrls("https://example.com/page"),
        )
    }
}
