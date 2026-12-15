/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.translations.text

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewmodel.CreationExtras
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import mozilla.components.concept.engine.translate.PreparedTextTranslation
import mozilla.components.concept.engine.translate.TextTranslation
import mozilla.components.concept.engine.translate.TranslationError
import mozilla.components.concept.engine.translate.TranslationsRuntime
import mozilla.components.support.base.log.logger.Logger
import org.mozilla.fenix.GleanMetrics.Translations

/** State of the translation of text another app shared with [TranslateTextActivity]. */
sealed class TranslateTextState {
    /** The text is being translated. */
    data object Translating : TranslateTextState()

    /**
     * The language models for [preparedTranslation] have to be downloaded, and the user is asked first as the device
     * has a metered connection.
     */
    data class DownloadRequired(val preparedTranslation: PreparedTextTranslation) : TranslateTextState()

    /** The text was translated into [translation]. */
    data class Translated(val translation: TextTranslation) : TranslateTextState()

    /**
     * The text could not be translated.
     *
     * @property reason Why, as told to the user.
     * @property errorDetails The message of the underlying error, for debugging.
     */
    data class Failed(val reason: TranslateTextFailure, val errorDetails: String? = null) : TranslateTextState()
}

/** Why the text shared with [TranslateTextActivity] could not be translated, as told to the user. */
enum class TranslateTextFailure {
    /** The language of the text cannot be translated from. */
    LANGUAGE_NOT_SUPPORTED,

    /** The text is already in the language it would be translated to. */
    SAME_LANGUAGE,

    /** Translations are turned off in the AI controls settings. */
    TRANSLATIONS_TURNED_OFF,

    /** The device is offline, so the languages could not be downloaded. */
    NO_CONNECTION,

    /** Any other error. */
    OTHER,
}

/**
 * Translates [text] into the user's preferred language once created.
 *
 * @param translationsRuntime The runtime translating the text.
 * @param text The text to translate.
 * @param requestAction How the other app asked for the translation, recorded in telemetry: "process_text", "translate"
 *   or "send".
 * @param isOnline Returns whether the device has a working internet connection.
 * @param needsDownloadConsent Returns whether the user has to agree before language models are downloaded, as the
 *   device has a metered connection.
 * @param savedStateHandle Keeps the language the user picked, and whether the translation was already requested, when
 *   the process is recreated.
 */
@Suppress("LongParameterList")
class TranslateTextViewModel(
    private val translationsRuntime: TranslationsRuntime,
    private val text: String,
    private val requestAction: String,
    private val isOnline: () -> Boolean,
    private val needsDownloadConsent: () -> Boolean,
    private val savedStateHandle: SavedStateHandle,
) : ViewModel() {
    private val logger = Logger("TranslateTextViewModel")

    private var fromLanguage: String?
        get() = savedStateHandle[FROM_LANGUAGE_KEY]
        set(value) {
            savedStateHandle[FROM_LANGUAGE_KEY] = value
        }

    private val _state = MutableStateFlow<TranslateTextState>(TranslateTextState.Translating)
    val state: StateFlow<TranslateTextState> = _state.asStateFlow()

    init {
        val isRestored = savedStateHandle.get<Boolean>(REQUESTED_KEY) == true
        savedStateHandle[REQUESTED_KEY] = true
        translate(fromLanguage, recordRequest = !isRestored)
    }

    /** Translates the text again, from [fromLanguage] instead of its detected language. */
    fun translateFrom(fromLanguage: String) {
        translate(fromLanguage)
    }

    /** Translates the text again after a failure, from the same language as the last attempt. */
    fun retry() {
        translate(fromLanguage)
    }

    /** Downloads the language models the user agreed to in [TranslateTextState.DownloadRequired], then translates. */
    fun confirmDownload() {
        val preparedTranslation = (_state.value as? TranslateTextState.DownloadRequired)?.preparedTranslation ?: return
        _state.value = TranslateTextState.Translating
        translate(preparedTranslation)
    }

    private fun translate(fromLanguage: String?, recordRequest: Boolean = true) {
        this.fromLanguage = fromLanguage
        _state.value = TranslateTextState.Translating
        if (recordRequest) {
            Translations.textTranslationRequested.record(
                Translations.TextTranslationRequestedExtra(
                    action = requestAction,
                    sourceLanguageChosen = fromLanguage != null,
                )
            )
        }
        translationsRuntime.prepareTextTranslation(
            text = text,
            fromLanguage = fromLanguage,
            toLanguage = null,
            onSuccess = {
                if (it.downloadSize > 0 && needsDownloadConsent()) {
                    _state.value = TranslateTextState.DownloadRequired(it)
                } else {
                    translate(it)
                }
            },
            onError = ::onError,
        )
    }

    private fun translate(preparedTranslation: PreparedTextTranslation) {
        translationsRuntime.translateText(
            text = text,
            fromLanguage = preparedTranslation.fromLanguage,
            toLanguage = preparedTranslation.toLanguage,
            onSuccess = {
                Translations.textTranslationSuccess.record(
                    Translations.TextTranslationSuccessExtra(fromLanguage = it.fromLanguage, toLanguage = it.toLanguage)
                )
                _state.value = TranslateTextState.Translated(it)
            },
            onError = ::onError,
        )
    }

    private fun onError(error: Throwable) {
        logger.error("Could not translate the text.", error)
        Translations.textTranslationFailed.record(
            Translations.TextTranslationFailedExtra(error = (error as? TranslationError)?.errorName ?: "unknown")
        )
        _state.value =
            TranslateTextState.Failed(
                reason = failureReason(error),
                errorDetails =
                    generateSequence(error) { it.cause }.last().let { root -> root.message ?: root.toString() },
            )
    }

    private fun failureReason(error: Throwable): TranslateTextFailure =
        when {
            error is TranslationError.LanguageNotSupportedError -> TranslateTextFailure.LANGUAGE_NOT_SUPPORTED
            error is TranslationError.SameLanguageError -> TranslateTextFailure.SAME_LANGUAGE
            error is TranslationError.EngineDeactivatedError -> TranslateTextFailure.TRANSLATIONS_TURNED_OFF
            !isOnline() -> TranslateTextFailure.NO_CONNECTION
            else -> TranslateTextFailure.OTHER
        }

    /** Factory for [TranslateTextViewModel]. */
    class Factory(
        private val translationsRuntime: TranslationsRuntime,
        private val text: String,
        private val requestAction: String,
        private val isOnline: () -> Boolean,
        private val needsDownloadConsent: () -> Boolean,
    ) : ViewModelProvider.Factory {
        override fun <T : ViewModel> create(modelClass: Class<T>, extras: CreationExtras): T {
            @Suppress("UNCHECKED_CAST")
            return TranslateTextViewModel(
                translationsRuntime,
                text,
                requestAction,
                isOnline,
                needsDownloadConsent,
                extras.createSavedStateHandle(),
            )
                as T
        }
    }

    private companion object {
        const val FROM_LANGUAGE_KEY = "fromLanguage"
        const val REQUESTED_KEY = "requested"
    }
}
