/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.settings.settingssearch

import androidx.fragment.app.FragmentManager
import androidx.navigation.NavDestination
import androidx.navigation.NavGraph
import androidx.navigation.NavGraphNavigator
import androidx.navigation.NavInflater
import androidx.navigation.NavigatorProvider
import androidx.navigation.fragment.DialogFragmentNavigator
import androidx.navigation.fragment.FragmentNavigator
import androidx.test.ext.junit.runners.AndroidJUnit4
import io.mockk.mockk
import kotlin.test.assertNotNull
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.R
import org.mozilla.fenix.settings.logins.fragment.SavedLoginsSettingFragment
import org.mozilla.fenix.settings.search.DefaultSearchEngineFragment

@RunWith(AndroidJUnit4::class)
class PreferenceFileInformationNavigationTest {

    private lateinit var navGraph: NavGraph

    @Before
    fun setUp() {
        val fragmentManager: FragmentManager = mockk(relaxed = true)
        val navigatorProvider =
            NavigatorProvider().apply {
                addNavigator(NavGraphNavigator(this))
                addNavigator(FragmentNavigator(testContext, fragmentManager, 0))
                addNavigator(DialogFragmentNavigator(testContext, fragmentManager))
            }
        navGraph = NavInflater(testContext, navigatorProvider).inflate(R.navigation.nav_graph)
    }

    @Test
    fun `GIVEN every PreferenceFileInformation WHEN resolving its screen from outside of nested graphs THEN the screen can be navigated to`() {
        PreferenceFileInformation::class
            .sealedSubclasses
            .mapNotNull { it.objectInstance }
            .forEach { page ->
                val destination = resolve(page)

                assertNotNull(destination, "${page::class.simpleName} can't be navigated to")
            }
    }

    @Test
    fun `GIVEN the default search engine preferences WHEN resolving their screen THEN the default search engine screen is found`() {
        assertEquals(
            DefaultSearchEngineFragment::class.qualifiedName,
            fragmentClassName(PreferenceFileInformation.DefaultSearchEnginePreferences),
        )
    }

    @Test
    fun `GIVEN the save logins preferences WHEN resolving their screen THEN the save logins settings screen is found`() {
        assertEquals(
            SavedLoginsSettingFragment::class.qualifiedName,
            fragmentClassName(PreferenceFileInformation.SaveLoginsPreferences),
        )
    }

    /**
     * Mirrors how a [androidx.navigation.NavController] on a top-level destination looks up a destination id: only
     * direct children of the current graph are found, so each nested graph has to be entered first.
     */
    private fun resolve(page: PreferenceFileInformation): NavDestination? {
        val graph =
            page.destinationIds.dropLast(1).fold(navGraph) { parent, graphId ->
                parent.findNode(graphId)?.takeIf { it.parent == parent } as? NavGraph ?: return null
            }
        return graph.findNode(page.destinationIds.last())?.takeIf { it.parent == graph }
    }

    private fun fragmentClassName(page: PreferenceFileInformation): String? {
        val destination = resolve(page)
        val screen = if (destination is NavGraph) destination.findNode(destination.startDestinationId) else destination
        return (screen as? FragmentNavigator.Destination)?.className
    }
}
