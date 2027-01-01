/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.feature.pwa

import android.content.Context
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.util.Base64
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.graphics.createBitmap
import androidx.core.graphics.drawable.IconCompat
import androidx.core.net.toUri
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.test.runTest
import mozilla.components.browser.icons.BrowserIcons
import mozilla.components.browser.state.state.SecurityInfo
import mozilla.components.browser.state.state.SessionState
import mozilla.components.browser.state.state.createTab
import mozilla.components.concept.engine.manifest.Size
import mozilla.components.concept.engine.manifest.WebAppManifest
import mozilla.components.concept.fetch.Client
import mozilla.components.feature.pwa.WebAppLauncherActivity.Companion.ACTION_PWA_LAUNCHER
import mozilla.components.support.test.any
import mozilla.components.support.test.mock
import mozilla.components.support.test.robolectric.testContext
import mozilla.components.support.test.whenever
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.Mock
import org.mockito.Mockito.doReturn
import org.mockito.Mockito.never
import org.mockito.Mockito.spy
import org.mockito.Mockito.verify
import org.mockito.Mockito.`when`
import org.mockito.MockitoAnnotations.openMocks
import org.robolectric.annotation.GraphicsMode

@RunWith(AndroidJUnit4::class)
class WebAppShortcutManagerTest {
    private lateinit var context: Context

    @Mock private lateinit var httpClient: Client

    @Mock private lateinit var shortcutManager: ShortcutManager

    @Mock private lateinit var storage: ManifestStorage

    @Mock private lateinit var icons: BrowserIcons
    private lateinit var manager: WebAppShortcutManager
    private val baseManifest =
        WebAppManifest(
            name = "Demo",
            startUrl = "https://example.com",
        )

    @Before
    fun setup() {
        openMocks(this)
        context = spy(testContext)

        doReturn(shortcutManager).`when`(context).getSystemService(ShortcutManager::class.java)
        doReturn("").`when`(context).getString(R.string.mozac_feature_pwa_default_shortcut_label)

        manager = spy(WebAppShortcutManager(context, httpClient, storage))
        doReturn(icons).`when`(manager).icons
    }

    @Test
    fun `requestPinShortcut no-op if pinning unsupported`() = runTest {
        val manifest =
            baseManifest.copy(
                display = WebAppManifest.DisplayMode.STANDALONE,
                icons =
                    listOf(
                        WebAppManifest.Icon(
                            src = "https://example.com/icon.png",
                            sizes = listOf(Size(192, 192)),
                        )
                    ),
            )
        val session = buildInstallableSession(manifest)
        `when`(shortcutManager.isRequestPinShortcutSupported).thenReturn(false)

        manager.requestPinShortcut(context, session)
        verify(manager, never()).buildWebAppShortcut(context, manifest)
    }

    @Test
    fun `requestPinShortcut won't make a PWA icon if the session is not installable`() = runTest {
        val manifest =
            baseManifest.copy(
                display = WebAppManifest.DisplayMode.STANDALONE,
                icons = emptyList(), // no icons
            )
        val session = buildInstallableSession(manifest)
        val shortcutCompat: ShortcutInfoCompat = mock()
        `when`(shortcutManager.isRequestPinShortcutSupported).thenReturn(true)
        doReturn(shortcutCompat).`when`(manager).buildBasicShortcut(context, session)

        manager.requestPinShortcut(context, session)
        verify(manager, never()).buildWebAppShortcut(context, manifest)
        verify(manager).buildBasicShortcut(context, session)
    }

    @Test
    fun `requestPinShortcut pins PWA shortcut`() = runTest {
        val manifest =
            baseManifest.copy(
                display = WebAppManifest.DisplayMode.STANDALONE,
                icons =
                    listOf(
                        WebAppManifest.Icon(
                            src = "https://example.com/icon.png",
                            sizes = listOf(Size(192, 192)),
                        )
                    ),
            )

        val session = buildInstallableSession(manifest)

        val shortcutCompat: ShortcutInfoCompat = mock()
        `when`(shortcutManager.isRequestPinShortcutSupported).thenReturn(true)
        doReturn(shortcutCompat).`when`(manager).buildWebAppShortcut(context, manifest)

        manager.requestPinShortcut(context, session)
        verify(manager).buildWebAppShortcut(context, manifest)
        verify(shortcutManager).requestPinShortcut(any(), any())
    }

    @Test
    fun `requestPinShortcut pins basic shortcut`() = runTest {
        val session = buildInstallableSession()

        val shortcutCompat: ShortcutInfoCompat = mock()
        `when`(shortcutManager.isRequestPinShortcutSupported).thenReturn(true)
        doReturn(shortcutCompat).`when`(manager).buildBasicShortcut(context, session)

        manager.requestPinShortcut(context, session)
        verify(manager).buildBasicShortcut(context, session)
        verify(shortcutManager).requestPinShortcut(any(), any())
    }

    @Test
    fun `requestPinShortcut does not crash if the system throws IllegalStateException`() = runTest {
        val session = buildInstallableSession()
        val shortcutCompat: ShortcutInfoCompat = mock()
        `when`(shortcutManager.isRequestPinShortcutSupported).thenReturn(true)
        `when`(shortcutManager.requestPinShortcut(any(), any())).thenThrow(IllegalStateException())
        doReturn(shortcutCompat).`when`(manager).buildBasicShortcut(context, session)

        manager.requestPinShortcut(context, session)
        verify(shortcutManager).requestPinShortcut(any(), any())
    }

    @Test
    fun `buildBasicShortcut uses manifest short name as label by default`() = runTest {
        val session =
            createTab("https://www.mozilla.org", title = "Internet for people, not profit — Mozilla").let {
                it.copy(
                    content =
                        it.content.copy(
                            webAppManifest =
                                WebAppManifest(
                                    name = "Mozilla",
                                    shortName = "Moz",
                                    startUrl = "https://mozilla.org",
                                )
                        )
                )
            }

        val shortcut = manager.buildBasicShortcut(context, session)

        assertEquals("Moz", shortcut.shortLabel)
    }

    @Test
    fun `buildBasicShortcut uses manifest name as label by default`() = runTest {
        val session =
            createTab("https://www.mozilla.org", title = "Internet for people, not profit — Mozilla").let {
                it.copy(
                    content =
                        it.content.copy(
                            webAppManifest =
                                WebAppManifest(
                                    name = "Mozilla",
                                    startUrl = "https://mozilla.org",
                                )
                        )
                )
            }

        val shortcut = manager.buildBasicShortcut(context, session)

        assertEquals("Mozilla", shortcut.shortLabel)
    }

    @Test
    fun `buildBasicShortcut uses session title as label if there is no manifest`() = runTest {
        val expectedTitle = "Internet for people, not profit — Mozilla"

        val session = createTab("https://mozilla.org", title = expectedTitle)

        val shortcut = manager.buildBasicShortcut(context, session)

        assertEquals(expectedTitle, shortcut.shortLabel)
    }

    @Test
    fun `buildBasicShortcut can create a shortcut with a custom name`() = runTest {
        val title = "Internet for people, not profit — Mozilla"
        val expectedName = "Mozilla"

        val session = createTab("https://mozilla.org", title = title)

        val shortcut = manager.buildBasicShortcut(context, session, expectedName)

        assertEquals(expectedName, shortcut.shortLabel)
    }

    @Test
    fun `updateShortcuts skips manifests with no buildable shortcut`() = runTest {
        val manifests = listOf(baseManifest)
        doReturn(null).`when`(manager).buildWebAppShortcut(context, manifests[0])

        manager.updateShortcuts(context, manifests)
        verify(shortcutManager).updateShortcuts(emptyList())
    }

    @Test
    fun `updateShortcuts updates list of existing shortcuts`() = runTest {
        val manifests = listOf(baseManifest)
        val shortcutCompat: ShortcutInfoCompat = mock()
        val shortcut: ShortcutInfo = mock()
        doReturn(shortcutCompat).`when`(manager).buildWebAppShortcut(context, manifests[0])
        doReturn(shortcut).`when`(shortcutCompat).toShortcutInfo()

        manager.updateShortcuts(context, manifests)
        verify(shortcutManager).updateShortcuts(listOf(shortcut))
    }

    @Test
    fun `buildWebAppShortcut builds shortcut and saves manifest`() = runTest {
        doReturn(mock<IconCompat>()).`when`(manager).buildIconFromManifest(baseManifest)

        val shortcut = manager.buildWebAppShortcut(context, baseManifest)!!
        val intent = shortcut.intent

        verify(storage).saveManifest(baseManifest)

        assertEquals("https://example.com", shortcut.id)
        assertEquals("Demo", shortcut.longLabel)
        assertEquals("Demo", shortcut.shortLabel)
        assertEquals(ACTION_PWA_LAUNCHER, intent.action)
        assertEquals("https://example.com".toUri(), intent.data)
    }

    @Test
    fun `buildWebAppShortcut builds shortcut with short name`() = runTest {
        val manifest = WebAppManifest(name = "Demo Demo", shortName = "DD", startUrl = "https://example.com")
        doReturn(mock<IconCompat>()).`when`(manager).buildIconFromManifest(manifest)

        val shortcut = manager.buildWebAppShortcut(context, manifest)!!

        assertEquals("https://example.com", shortcut.id)
        assertEquals("Demo Demo", shortcut.longLabel)
        assertEquals("DD", shortcut.shortLabel)
    }

    @Test
    fun `requestPinShortcut passes the page icon as fallback for PWA shortcuts`() = runTest {
        val manifest =
            baseManifest.copy(
                display = WebAppManifest.DisplayMode.STANDALONE,
                icons =
                    listOf(
                        WebAppManifest.Icon(
                            src = "https://example.com/icon.png",
                            sizes = listOf(Size(192, 192)),
                        )
                    ),
            )
        val pageIcon = createBitmap(32, 32)
        val session = buildInstallableSession(manifest, pageIcon)
        `when`(shortcutManager.isRequestPinShortcutSupported).thenReturn(true)
        doReturn(mock<ShortcutInfoCompat>()).`when`(manager).buildWebAppShortcut(context, manifest, pageIcon)

        manager.requestPinShortcut(context, session)
        verify(manager).buildWebAppShortcut(context, manifest, pageIcon)
    }

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun `buildIconFromManifest uses the fallback icon if the manifest icon is not an image`() = runTest {
        val manifest = manifestWithIconData("<!DOCTYPE html><html></html>".toByteArray())

        assertEquals(
            IconCompat.TYPE_BITMAP,
            manager.buildIconFromManifest(manifest, createBitmap(32, 32))!!.type,
        )
    }

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun `buildIconFromManifest uses a generated icon if there is no usable fallback icon`() = runTest {
        val manifest = manifestWithIconData("<!DOCTYPE html><html></html>".toByteArray())
        val recycledIcon = createBitmap(32, 32).apply { recycle() }

        assertEquals(IconCompat.TYPE_ADAPTIVE_BITMAP, manager.buildIconFromManifest(manifest)!!.type)
        assertEquals(IconCompat.TYPE_ADAPTIVE_BITMAP, manager.buildIconFromManifest(manifest, recycledIcon)!!.type)
    }

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun `buildIconFromManifest prefers the manifest icon over the fallback icon`() = runTest {
        val png =
            ByteArrayOutputStream().use {
                createBitmap(192, 192).compress(Bitmap.CompressFormat.PNG, 100, it)
                it.toByteArray()
            }
        val manifest = manifestWithIconData(png)

        assertEquals(
            IconCompat.TYPE_ADAPTIVE_BITMAP,
            manager.buildIconFromManifest(manifest, createBitmap(32, 32))!!.type,
        )
    }

    @Test
    fun `findShortcut returns shortcut`() {
        assertNull(manager.findShortcut(context, "https://mozilla.org"))

        val exampleShortcut =
            mock<ShortcutInfo>().apply {
                `when`(id).thenReturn("https://example.com")
            }
        `when`(shortcutManager.pinnedShortcuts).thenReturn(listOf(exampleShortcut))

        assertNull(manager.findShortcut(context, "https://mozilla.org"))

        val mozShortcut =
            mock<ShortcutInfo>().apply {
                `when`(id).thenReturn("https://mozilla.org")
            }
        `when`(shortcutManager.pinnedShortcuts).thenReturn(listOf(mozShortcut, exampleShortcut))

        assertEquals(mozShortcut, manager.findShortcut(context, "https://mozilla.org"))
    }

    @Test
    fun `getWebAppInstallState returns NotInstalled for unknown url`() = runTest {
        val url = "https://mozilla.org"
        val currentTime = System.currentTimeMillis()

        whenever(storage.hasRecentManifest(url, currentTime)).thenReturn(false)

        assertEquals(
            WebAppShortcutManager.WebAppInstallState.NotInstalled,
            manager.getWebAppInstallState(url, currentTime),
        )
    }

    @Test
    fun `getWebAppInstallState returns Installed for known url`() = runTest {
        val url = "https://mozilla.org/pwa/"
        val currentTime = System.currentTimeMillis()

        whenever(storage.hasRecentManifest(url, currentTime)).thenReturn(true)

        assertEquals(
            WebAppShortcutManager.WebAppInstallState.Installed,
            manager.getWebAppInstallState(url, currentTime),
        )
    }

    private fun manifestWithIconData(data: ByteArray): WebAppManifest {
        val src = "data:image/png;base64,${Base64.encodeToString(data, Base64.NO_WRAP)}"
        return baseManifest.copy(icons = listOf(WebAppManifest.Icon(src = src, sizes = listOf(Size(192, 192)))))
    }

    private fun buildInstallableSession(manifest: WebAppManifest? = null, icon: Bitmap? = null): SessionState {
        val tab = createTab(manifest?.startUrl ?: "https://www.mozilla.org")

        return tab.copy(
            content =
                tab.content.copy(
                    webAppManifest = manifest,
                    icon = icon,
                    securityInfo = SecurityInfo.Secure(),
                )
        )
    }
}
