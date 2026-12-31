/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.edit
import androidx.preference.PreferenceManager
import mozilla.components.concept.engine.DefaultSettings
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.focus.R
import org.mozilla.focus.TestFocusApplication
import org.mozilla.focus.ext.settings
import org.mozilla.focus.locale.screen.LanguageStorage.Companion.LOCALE_SYSTEM_DEFAULT
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = TestFocusApplication::class, qualifiers = "en")
class GeneralSettingsStateHolderTest {

    private val systemDefault = testContext.getString(R.string.preference_language_systemdefault)
    private var reloadCount = 0
    private var recreateCount = 0
    private val nativeNames = mutableMapOf<String, String>()

    private fun createStateHolder() =
        GeneralSettingsStateHolder(
            context = testContext,
            settings = testContext.settings,
            engineSettings = DefaultSettings(),
            reloadPage = { reloadCount++ },
            recreateActivity = { recreateCount++ },
            localeNativeName = { nativeNames[it] },
        )

    private fun setLocale(value: String?) {
        PreferenceManager.getDefaultSharedPreferences(testContext).edit {
            putString(testContext.getString(R.string.pref_key_locale), value)
        }
    }

    @Test
    fun `getLocaleSummary returns system default when value is null or empty`() {
        setLocale(null)
        assertEquals(systemDefault, createStateHolder().getLocaleSummary())

        setLocale("")
        assertEquals(systemDefault, createStateHolder().getLocaleSummary())
    }

    @Test
    fun `getLocaleSummary returns system default when value is LOCALE_SYSTEM_DEFAULT`() {
        setLocale(LOCALE_SYSTEM_DEFAULT)

        assertEquals(systemDefault, createStateHolder().getLocaleSummary())
    }

    @Test
    fun `getLocaleSummary returns native name when value is not null`() {
        nativeNames["en"] = "English"
        setLocale("en")

        assertEquals("English", createStateHolder().getLocaleSummary())
    }

    @Test
    fun `getLocaleSummary returns system default when native name is null`() {
        setLocale("en")

        assertEquals(systemDefault, createStateHolder().getLocaleSummary())
    }

    @Test
    fun `WHEN the language changes on its page THEN refresh shows it`() {
        val stateHolder = createStateHolder()
        nativeNames["de"] = "Deutsch"

        setLocale("de")
        stateHolder.refresh()

        assertEquals("Deutsch", stateHolder.state.localeSummary)
    }

    @Test
    fun `WHEN a new theme is selected THEN it is saved and applied`() {
        AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_NO)
        val stateHolder = createStateHolder()

        stateHolder.onThemeSelected(ThemeOption.Dark)

        assertEquals(ThemeOption.Dark, stateHolder.state.selectedTheme)
        assertEquals(ThemeOption.Dark, createStateHolder().state.selectedTheme)
        assertEquals(AppCompatDelegate.MODE_NIGHT_YES, AppCompatDelegate.getDefaultNightMode())
        assertEquals(1, recreateCount)
        assertEquals(1, reloadCount)
    }
}
