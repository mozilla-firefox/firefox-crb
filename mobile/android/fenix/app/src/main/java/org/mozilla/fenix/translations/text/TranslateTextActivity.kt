/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.translations.text

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.runtime.getValue
import androidx.core.content.getSystemService
import androidx.core.net.ConnectivityManagerCompat.RESTRICT_BACKGROUND_STATUS_DISABLED
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.util.Locale
import mozilla.components.browser.state.action.TranslationsAction
import mozilla.components.concept.engine.translate.findLanguage
import mozilla.components.lib.state.ext.observeAsComposableState
import mozilla.components.support.utils.toSafeIntent
import org.mozilla.fenix.Config
import org.mozilla.fenix.GleanMetrics.Translations
import org.mozilla.fenix.ext.components
import org.mozilla.fenix.ext.isOnline
import org.mozilla.fenix.nimbus.FxNimbus
import org.mozilla.fenix.theme.FirefoxTheme

/**
 * Translates text selected in another app, from the menu Android shows for selected text
 * ([Intent.ACTION_PROCESS_TEXT]), from an [Intent.ACTION_TRANSLATE] request, or shared with [Intent.ACTION_SEND] for
 * the apps whose text selection menu leaves out other apps' actions. Enabled by [TranslateTextActivityToggle].
 */
class TranslateTextActivity : AppCompatActivity() {

    private var isDialogShown = false
    private var isActionRecorded = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // The activity stays enabled until HomeActivity runs TranslateTextActivityToggle again.
        if (!FxNimbus.features.translationsTextAction.value().enabled) {
            setTranslateTextActivityEnabled(this, isEnabled = false)
            finish()
            return
        }

        val safeIntent = intent.toSafeIntent()
        val text =
            when (safeIntent.action) {
                    Intent.ACTION_PROCESS_TEXT -> safeIntent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)
                    Intent.ACTION_TRANSLATE,
                    Intent.ACTION_SEND -> safeIntent.getCharSequenceExtra(Intent.EXTRA_TEXT)
                    else -> null
                }
                ?.toString()
                ?.withoutObjectReplacementCharacters()
        if (text.isNullOrBlank()) {
            finish()
            return
        }

        // Only a PROCESS_TEXT caller can receive the translation back in place of the selected text.
        val canReplace =
            safeIntent.action == Intent.ACTION_PROCESS_TEXT &&
                !safeIntent.getBooleanExtra(Intent.EXTRA_PROCESS_TEXT_READONLY, false)

        val viewModel: TranslateTextViewModel by viewModels {
            TranslateTextViewModel.Factory(
                translationsRuntime = components.core.engine,
                text = text,
                requestAction = requestAction(safeIntent.action),
                isOnline = { getSystemService<ConnectivityManager>()?.isOnline() == true },
                needsDownloadConsent = ::needsDownloadConsent,
            )
        }

        val store = components.core.store
        if (!store.state.translationsInitialized) {
            store.dispatch(TranslationsAction.InitTranslationsBrowserState)
        }

        isDialogShown = true
        setContent {
            FirefoxTheme {
                val state by viewModel.state.collectAsStateWithLifecycle()
                val fromLanguages by store.observeAsComposableState {
                    it.translationEngine.supportedLanguages?.fromLanguages
                }
                TranslateTextDialog(
                    state = state,
                    canReplace = canReplace,
                    showErrorDetails = Config.channel.isDebug,
                    fromLanguages = fromLanguages,
                    languageName = ::languageName,
                    onFromLanguageSelected = { viewModel.translateFrom(it.code) },
                    onRetry = viewModel::retry,
                    onConfirmDownload = { alwaysDownload -> confirmDownload(viewModel, alwaysDownload) },
                    onCopy = {
                        recordAction("copy")
                        getSystemService<ClipboardManager>()?.setPrimaryClip(ClipData.newPlainText(null, it))
                        finish()
                    },
                    onReplace = {
                        recordAction("replace")
                        setResult(RESULT_OK, Intent().putExtra(Intent.EXTRA_PROCESS_TEXT, it))
                        finish()
                    },
                    onDismiss = ::finish,
                )
            }
        }
    }

    override fun onDestroy() {
        // Records closing the dialog with the Close button, the back button, or by tapping outside it.
        if (isDialogShown && isFinishing && !isActionRecorded) {
            recordAction("close")
        }
        super.onDestroy()
    }

    private fun requestAction(action: String?): String =
        when (action) {
            Intent.ACTION_PROCESS_TEXT -> "process_text"
            Intent.ACTION_SEND -> "send"
            else -> "translate"
        }

    private fun confirmDownload(viewModel: TranslateTextViewModel, alwaysDownload: Boolean) {
        if (alwaysDownload) {
            components.settings.ignoreTranslationsDataSaverWarning = true
        }
        viewModel.confirmDownload()
    }

    private fun recordAction(item: String) {
        isActionRecorded = true
        Translations.textTranslationAction.record(Translations.TextTranslationActionExtra(item))
    }

    private fun needsDownloadConsent(): Boolean {
        if (components.settings.ignoreTranslationsDataSaverWarning) {
            return false
        }
        val connectivityManager = getSystemService<ConnectivityManager>() ?: return false
        val isDataSaverEnabled = connectivityManager.restrictBackgroundStatus != RESTRICT_BACKGROUND_STATUS_DISABLED
        val isOnWifi =
            connectivityManager
                .getNetworkCapabilities(connectivityManager.activeNetwork)
                ?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
        return isDataSaverEnabled && !isOnWifi
    }

    private fun languageName(langTag: String): String =
        components.core.store.state.translationEngine.supportedLanguages?.findLanguage(langTag)?.localizedDisplayName
            ?: Locale.forLanguageTag(langTag).displayLanguage
}

private const val OBJECT_REPLACEMENT_CHARACTER = '\uFFFC'

/**
 * Removes the placeholders apps put in selected text for images and other embedded objects, along with the lines that
 * only held them, as the translation would keep them.
 */
internal fun String.withoutObjectReplacementCharacters(): String =
    lines()
        .filterNot {
            OBJECT_REPLACEMENT_CHARACTER in it && it.replace(OBJECT_REPLACEMENT_CHARACTER.toString(), "").isBlank()
        }
        .joinToString("\n") { it.replace(OBJECT_REPLACEMENT_CHARACTER.toString(), "") }
