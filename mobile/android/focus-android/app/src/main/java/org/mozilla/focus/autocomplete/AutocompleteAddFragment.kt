/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.autocomplete

import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.compose.LifecycleResumeEffect
import mozilla.components.browser.domains.CustomDomains
import mozilla.components.browser.domains.Domain
import mozilla.components.support.ktx.android.view.hideKeyboard
import org.mozilla.focus.GleanMetrics.Autocomplete
import org.mozilla.focus.R
import org.mozilla.focus.ext.components
import org.mozilla.focus.settings.BaseComposeFragment
import org.mozilla.focus.settings.ExcludeFromAutofill
import org.mozilla.focus.settings.PageTopBarActions
import org.mozilla.focus.state.AppAction
import org.mozilla.focus.utils.ViewUtils

/**
 * Fragment showing settings UI to add custom autocomplete domains.
 *
 * @see AutocompleteAddPage
 */
class AutocompleteAddFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.preference_autocomplete_title_add

    @Composable override fun Content() = AutocompleteAddPage()
}

/**
 * Settings page to add custom autocomplete domains.
 *
 * @see AutocompleteAddScreen
 */
@Composable
fun AutocompleteAddPage() {
    val context = LocalContext.current
    val view = LocalView.current
    val components = context.components
    val createStateHolder = { domain: String ->
        AutocompleteAddStateHolder(
            initialDomain = domain,
            loadDomains = { CustomDomains.load(context) },
            addDomain = { CustomDomains.add(context.applicationContext, it) },
            onDomainAdded = {
                ViewUtils.showBrandedSnackbar(view, R.string.preference_autocomplete_add_confirmation, 0)
                components.appStore.dispatch(AppAction.NavigateUp(components.store.state.selectedTabId))
            },
        )
    }
    val stateHolder =
        rememberSaveable(
            saver = Saver<AutocompleteAddStateHolder, String>(save = { it.state.domain }, restore = createStateHolder)
        ) {
            createStateHolder("")
        }

    ExcludeFromAutofill()
    LifecycleResumeEffect(Unit) { onPauseOrDispose { view.hideKeyboard() } }
    PageTopBarActions { AutocompleteAddActions(onSaveClick = stateHolder::saveDomain) }

    AutocompleteAddScreen(
        state = stateHolder.state,
        onDomainChange = stateHolder::onDomainChange,
        onSave = stateHolder::saveDomain,
    )
}

/**
 * Holds the state of the page adding a custom autocomplete domain and saves the new domain.
 *
 * @param initialDomain The domain entered when the page is shown.
 * @param loadDomains Returns the custom domains already saved.
 * @param addDomain Saves a new custom domain.
 * @param onDomainAdded Invoked once a new custom domain is saved.
 */
class AutocompleteAddStateHolder(
    initialDomain: String,
    private val loadDomains: () -> List<String>,
    private val addDomain: (String) -> Unit,
    private val onDomainAdded: () -> Unit,
) {
    /** The current state of the page. */
    var state by mutableStateOf(AutocompleteAddUiState(domain = initialDomain))
        private set

    /** Updates the entered domain and clears its error. */
    fun onDomainChange(domain: String) {
        state = state.copy(domain = domain, error = null)
    }

    /** Saves the entered domain, or shows why it can't be saved. */
    fun saveDomain() {
        val domain = state.domain.trim()
        val error = validateCustomDomain(domain, loadDomains())
        if (error != null) {
            state = state.copy(error = error)
            return
        }

        addDomain(domain)
        Autocomplete.domainAdded.add()
        onDomainAdded()
    }
}

/**
 * Validates a custom autocomplete URL to add.
 *
 * @param input The URL entered by the user. It is validated once trimmed.
 * @param existing The custom URLs already saved, which can't be added again (case-sensitive).
 * @return The error message of an invalid [input], or `null` when it is valid.
 */
@StringRes
internal fun validateCustomDomain(input: String, existing: List<String>): Int? {
    val domain = input.trim()
    return when {
        domain.isEmpty() || runCatching { Domain.create(domain) }.isFailure ->
            R.string.preference_autocomplete_add_error
        domain in existing -> R.string.preference_autocomplete_duplicate_url_error
        else -> null
    }
}
