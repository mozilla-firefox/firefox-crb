/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.focus.settings

import android.net.Uri
import android.util.Log
import androidx.activity.compose.LocalActivity
import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.google.android.material.snackbar.Snackbar
import java.io.IOException
import java.net.MalformedURLException
import java.net.URL
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import mozilla.components.browser.icons.IconRequest
import mozilla.components.browser.state.search.SearchEngine
import mozilla.components.browser.state.state.searchEngines
import mozilla.components.concept.fetch.Client
import mozilla.components.concept.fetch.Request
import mozilla.components.concept.fetch.Request.Redirect.FOLLOW
import mozilla.components.feature.search.ext.createSearchEngine
import mozilla.components.support.ktx.android.view.hideKeyboard
import mozilla.components.support.ktx.util.UrlStringUtils
import mozilla.telemetry.glean.private.NoExtras
import org.mozilla.focus.GleanMetrics.SearchEngines
import org.mozilla.focus.R
import org.mozilla.focus.ext.components
import org.mozilla.focus.ext.settings
import org.mozilla.focus.settings.ManualAddSearchEngineSettingsFragment.Companion.SEARCH_QUERY_VALIDATION_TIMEOUT_MILLIS
import org.mozilla.focus.settings.ManualAddSearchEngineSettingsFragment.Companion.VALID_RESPONSE_CODE_UPPER_BOUND
import org.mozilla.focus.settings.ManualAddSearchEngineSettingsFragment.Companion.isValidSearchQueryURL
import org.mozilla.focus.state.AppAction
import org.mozilla.focus.utils.SupportUtils
import org.mozilla.focus.utils.ViewUtils

/**
 * A fragment that provides a user interface for manually adding a custom search engine.
 *
 * @see ManualAddSearchEnginePage
 */
class ManualAddSearchEngineSettingsFragment : BaseComposeFragment() {
    override val titleRes: Int = R.string.action_option_add_search_engine

    @Composable override fun Content() = ManualAddSearchEnginePage()

    companion object {
        private const val LOGTAG = "ManualAddSearchEngine"
        private const val SEARCH_QUERY_VALIDATION_TIMEOUT_MILLIS = 4000
        private const val VALID_RESPONSE_CODE_UPPER_BOUND = 300

        /**
         * Checks if a given search query URL is valid.
         *
         * A URL is considered valid if the network request is successful and returns a status code less than
         * [VALID_RESPONSE_CODE_UPPER_BOUND] (typically meaning a success or redirect, but not an error).
         *
         * @param client The [Client] to use for making the network request.
         * @param query The search query URL string to validate. This string should contain "%s" as a placeholder for
         *   the search term.
         * @param ioDispatcher The [CoroutineDispatcher] on which to perform the network operation. Defaults to
         *   [Dispatchers.IO].
         * @return `true` if the search query URL is valid, `false` otherwise (e.g., malformed URL, network error, etc).
         * @see UrlStringUtils.toNormalizedURL
         * @see SEARCH_QUERY_VALIDATION_TIMEOUT_MILLIS
         * @see VALID_RESPONSE_CODE_UPPER_BOUND
         */
        suspend fun isValidSearchQueryURL(
            client: Client,
            query: String,
            ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
        ): Boolean =
            withContext(ioDispatcher) {
                // we should share the code to substitute and normalize the search string
                // (see SearchEngine.buildSearchUrl).
                val encodedTestQuery = Uri.encode("testSearchEngineValidation")

                val normalizedHttpsSearchURLStr = UrlStringUtils.toNormalizedURL(query)
                val searchURLStr = normalizedHttpsSearchURLStr.replace("%s".toRegex(), encodedTestQuery)

                try {
                    URL(searchURLStr)
                } catch (e: MalformedURLException) {
                    // Don't log exception to avoid leaking URL.
                    Log.d(LOGTAG, "Failure to get response code from server: returning invalid search query")
                    return@withContext false
                }

                val request =
                    Request(
                        url = searchURLStr,
                        connectTimeout = SEARCH_QUERY_VALIDATION_TIMEOUT_MILLIS.toLong() to TimeUnit.MILLISECONDS,
                        readTimeout = SEARCH_QUERY_VALIDATION_TIMEOUT_MILLIS.toLong() to TimeUnit.MILLISECONDS,
                        redirect = FOLLOW,
                        private = true,
                    )

                return@withContext try {
                    val response = client.fetch(request)
                    // Close the response stream to ensure the body is closed correctly. See
                    // https://bugzilla.mozilla.org/show_bug.cgi?id=1603114.
                    response.close()

                    response.status < VALID_RESPONSE_CODE_UPPER_BOUND
                } catch (e: IOException) {
                    Log.d(LOGTAG, "Failure to get response code from server: returning invalid search query")
                    false
                }
            }
    }
}

/**
 * Settings page for manually adding a custom search engine.
 *
 * The user enters a display name and a search query URL (using `%s` as a placeholder), which are validated:
 * 1. Checks if the engine name is unique and non-empty.
 * 2. Validates the search query format.
 * 3. Asynchronously attempts to ping the provided URL to ensure it is reachable and valid.
 *
 * If validation is successful, the search engine is saved to the application's search store and set as the default
 * search engine.
 *
 * @see ManualAddSearchEngineScreen
 */
@Composable
fun ManualAddSearchEnginePage() {
    val context = LocalContext.current
    val activity = LocalActivity.current as? FragmentActivity
    val view = LocalView.current
    val components = context.components
    val scope = rememberCoroutineScope()
    val createStateHolder = { engineName: String, searchQuery: String ->
        ManualAddSearchEngineStateHolder(
            initialEngineName = engineName,
            initialSearchQuery = searchQuery,
            scope = scope,
            installedSearchEngines = { components.store.state.search.searchEngines },
            isValidSearchQueryUrl = { isValidSearchQueryURL(components.client, it) },
            addSearchEngine = { name, query ->
                val icon = components.icons.loadIcon(IconRequest(query, isPrivate = true)).await().bitmap
                components.searchUseCases.addSearchEngine(createSearchEngine(name, query.toSearchUrl(), icon))
                context.settings.setDefaultSearchEngineByName(name)
            },
            hideKeyboard = { view.hideKeyboard() },
            onSearchEngineAdded = {
                ViewUtils.showBrandedSnackbar(view, R.string.search_add_confirmation, Snackbar.LENGTH_SHORT)
                components.appStore.dispatch(AppAction.NavigateUp(components.store.state.selectedTabId))
            },
        )
    }
    val stateHolder =
        rememberSaveable(
            saver =
                listSaver<ManualAddSearchEngineStateHolder, String>(
                    save = { listOf(it.state.engineName, it.state.searchQuery) },
                    restore = { createStateHolder(it[0], it[1]) },
                )
        ) {
            createStateHolder("", "")
        }

    ExcludeFromAutofill()
    LifecycleResumeEffect(Unit) { onPauseOrDispose { stateHolder.cancelValidation() } }
    DisposableEffect(Unit) { onDispose { view.hideKeyboard() } }
    PageTopBarActions {
        ManualAddSearchEngineActions(
            enabled = !stateHolder.state.isValidating,
            onLearnMoreClick = { activity?.let { openLearnMore(it) } },
            onSaveClick = stateHolder::saveSearchEngine,
        )
    }

    ManualAddSearchEngineScreen(
        state = stateHolder.state,
        onEngineNameChange = stateHolder::onEngineNameChange,
        onSearchQueryChange = stateHolder::onSearchQueryChange,
    )
}

/**
 * Holds the state of the page manually adding a search engine and validates and saves the new search engine.
 *
 * @param initialEngineName The search engine name entered when the page is shown.
 * @param initialSearchQuery The search string entered when the page is shown.
 * @param scope The [CoroutineScope] of the page, in which the search string is checked.
 * @param installedSearchEngines Returns the installed search engines, whose names can't be reused.
 * @param isValidSearchQueryUrl Checks whether the search string loads successfully.
 * @param addSearchEngine Saves the new search engine with the given name and search string, and makes it the default.
 * @param hideKeyboard Hides the keyboard once the search string starts being checked.
 * @param onSearchEngineAdded Invoked once the new search engine is saved.
 */
@Suppress("LongParameterList")
class ManualAddSearchEngineStateHolder(
    initialEngineName: String,
    initialSearchQuery: String,
    private val scope: CoroutineScope,
    private val installedSearchEngines: () -> List<SearchEngine>,
    private val isValidSearchQueryUrl: suspend (searchQuery: String) -> Boolean,
    private val addSearchEngine: suspend (engineName: String, searchQuery: String) -> Unit,
    private val hideKeyboard: () -> Unit,
    private val onSearchEngineAdded: () -> Unit,
) {
    /** The current state of the page. */
    var state by
        mutableStateOf(ManualAddSearchEngineUiState(engineName = initialEngineName, searchQuery = initialSearchQuery))
        private set

    private var progressJob: Job? = null
    private var validationJob: Job? = null

    /** Updates the entered search engine name and clears its error. */
    fun onEngineNameChange(engineName: String) {
        state = state.copy(engineName = engineName, engineNameError = null)
    }

    /** Updates the entered search string and clears its error. */
    fun onSearchQueryChange(searchQuery: String) {
        state = state.copy(searchQuery = searchQuery, searchQueryError = null)
    }

    /** Validates the entered search engine and saves it once its search string loads successfully. */
    fun saveSearchEngine() {
        if (state.isValidating) return

        val engineName = state.engineName
        val searchQuery = state.searchQuery
        val engineNameError = validateEngineName(engineName, installedSearchEngines())
        val searchQueryError = validateSearchQuery(searchQuery)
        state = state.copy(engineNameError = engineNameError, searchQueryError = searchQueryError)

        if (engineNameError == null && searchQueryError == null) {
            hideKeyboard()
            setValidating(true)

            validationJob = scope.launch { validateSearchEngine(engineName, searchQuery) }
        } else {
            SearchEngines.saveEngineTapped.record(SearchEngines.SaveEngineTappedExtra(false))
        }
    }

    /** Stops checking the search string, when the page is paused. */
    fun cancelValidation() {
        validationJob?.cancel()
        validationJob = null
        setValidating(false)
    }

    private suspend fun validateSearchEngine(engineName: String, searchQuery: String) {
        val isValidSearchQuery = isValidSearchQueryUrl(searchQuery)

        if (!currentCoroutineContext().isActive) return

        if (isValidSearchQuery) {
            addSearchEngine(engineName, searchQuery)
            SearchEngines.saveEngineTapped.record(SearchEngines.SaveEngineTappedExtra(true))
            onSearchEngineAdded()
        } else {
            state = state.copy(searchQueryError = R.string.error_hostLookup_title)
            SearchEngines.saveEngineTapped.record(SearchEngines.SaveEngineTappedExtra(false))
        }

        setValidating(false)
    }

    private fun setValidating(isValidating: Boolean) {
        progressJob?.cancel()
        progressJob = null
        state = state.copy(isValidating = isValidating, showProgress = false)

        if (isValidating) {
            // Delay showing the loading indicator to prevent it flashing on the screen
            progressJob = scope.launch {
                delay(LOADING_INDICATOR_DELAY)
                state = state.copy(showProgress = true)
            }
        }
    }

    internal companion object {
        const val LOADING_INDICATOR_DELAY: Long = 1000
    }
}

private fun openLearnMore(activity: FragmentActivity) {
    val learnMoreUrl =
        SupportUtils.getSumoURLForTopic(
            SupportUtils.getAppVersion(activity),
            SupportUtils.SumoTopic.ADD_SEARCH_ENGINE,
        )
    SupportUtils.openUrlInCustomTab(activity, learnMoreUrl)
    SearchEngines.learnMoreTapped.record(NoExtras())
}

/**
 * Validates the name of a search engine to add.
 *
 * @param engineName The name to validate.
 * @param existingEngines The installed search engines, whose names can't be reused (ignoring case).
 * @return The error message of an invalid [engineName], or `null` when it is valid.
 */
@StringRes
internal fun validateEngineName(engineName: String, existingEngines: List<SearchEngine>): Int? =
    when {
        engineName.isEmpty() -> R.string.search_add_error_empty_name
        existingEngines.any { it.name.equals(engineName, ignoreCase = true) } ->
            R.string.search_add_error_duplicate_name
        else -> null
    }

/**
 * Validates the search string of a search engine to add.
 *
 * @param searchQuery The search string to validate.
 * @return The error message of an invalid [searchQuery], or `null` when it is valid.
 */
@StringRes
internal fun validateSearchQuery(searchQuery: String): Int? =
    when {
        searchQuery.isEmpty() -> R.string.search_add_error_empty_search
        !UrlStringUtils.isValidSearchQueryUrl(searchQuery) -> R.string.search_add_error_format
        else -> null
    }

private fun String.toSearchUrl(): String {
    return replace("%s", "{searchTerms}")
}
