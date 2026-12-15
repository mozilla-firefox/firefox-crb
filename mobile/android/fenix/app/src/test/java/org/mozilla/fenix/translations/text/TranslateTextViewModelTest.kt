/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.translations.text

import androidx.lifecycle.SavedStateHandle
import mozilla.components.concept.engine.translate.PreparedTextTranslation
import mozilla.components.concept.engine.translate.TextTranslation
import mozilla.components.concept.engine.translate.TranslationError
import mozilla.components.concept.engine.translate.TranslationsRuntime
import mozilla.components.support.test.robolectric.testContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.fenix.GleanMetrics.Translations
import org.mozilla.fenix.helpers.FenixGleanTestRule
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class TranslateTextViewModelTest {

    @get:Rule val gleanTestRule = FenixGleanTestRule(testContext)

    /**
     * Prepares translations from [preparedFromLanguage] (or the requested language) to "en", needing [downloadSize]
     * bytes, unless [prepareError] is set.
     */
    private class FakeTranslationsRuntime(
        var downloadSize: Long = 0L,
        var prepareError: Throwable? = null,
        val preparedFromLanguage: String = "es",
    ) : TranslationsRuntime {
        var preparedCount = 0
        var requestedText: String? = null
        var requestedFromLanguage: String? = null
        var requestedToLanguage: String? = null
        var onSuccess: ((TextTranslation) -> Unit)? = null
        var onError: ((Throwable) -> Unit)? = null

        override fun prepareTextTranslation(
            text: String,
            fromLanguage: String?,
            toLanguage: String?,
            onSuccess: (PreparedTextTranslation) -> Unit,
            onError: (Throwable) -> Unit,
        ) {
            preparedCount++
            requestedText = text
            requestedFromLanguage = fromLanguage
            requestedToLanguage = null
            this.onSuccess = null
            this.onError = onError
            prepareError?.let {
                onError(it)
                return
            }
            onSuccess(PreparedTextTranslation(fromLanguage ?: preparedFromLanguage, "en", downloadSize))
        }

        override fun translateText(
            text: String,
            fromLanguage: String?,
            toLanguage: String?,
            onSuccess: (TextTranslation) -> Unit,
            onError: (Throwable) -> Unit,
        ) {
            requestedText = text
            requestedFromLanguage = fromLanguage
            requestedToLanguage = toLanguage
            this.onSuccess = onSuccess
            this.onError = onError
        }
    }

    @Test
    fun `WHEN created THEN the text is being translated`() {
        val runtime = FakeTranslationsRuntime()
        val viewModel =
            TranslateTextViewModel(
                runtime,
                "hola",
                "process_text",
                isOnline = { true },
                needsDownloadConsent = { false },
                savedStateHandle = SavedStateHandle(),
            )

        assertEquals("hola", runtime.requestedText)
        assertEquals("es", runtime.requestedFromLanguage)
        assertEquals("en", runtime.requestedToLanguage)
        assertEquals(TranslateTextState.Translating, viewModel.state.value)
        val event = Translations.textTranslationRequested.testGetValue()!!.single()
        assertEquals("process_text", event.extra?.get("action"))
        assertEquals("false", event.extra?.get("source_language_chosen"))
    }

    @Test
    fun `WHEN the translation succeeds THEN the state holds it`() {
        val runtime = FakeTranslationsRuntime()
        val viewModel =
            TranslateTextViewModel(
                runtime,
                "hola",
                "process_text",
                isOnline = { true },
                needsDownloadConsent = { false },
                savedStateHandle = SavedStateHandle(),
            )
        val translation = TextTranslation(fromLanguage = "es", toLanguage = "en", translatedText = "hello")

        runtime.onSuccess!!.invoke(translation)

        assertEquals(TranslateTextState.Translated(translation), viewModel.state.value)
        val event = Translations.textTranslationSuccess.testGetValue()!!.single()
        assertEquals("es", event.extra?.get("from_language"))
        assertEquals("en", event.extra?.get("to_language"))
    }

    @Test
    fun `WHEN the language is not supported THEN the state says so`() {
        val runtime = FakeTranslationsRuntime()
        val viewModel =
            TranslateTextViewModel(
                runtime,
                "hola",
                "process_text",
                isOnline = { true },
                needsDownloadConsent = { false },
                savedStateHandle = SavedStateHandle(),
            )

        runtime.onError!!.invoke(TranslationError.LanguageNotSupportedError(null))

        assertEquals(TranslateTextFailure.LANGUAGE_NOT_SUPPORTED, viewModel.failure.reason)
        val event = Translations.textTranslationFailed.testGetValue()!!.single()
        assertEquals("language-not-supported", event.extra?.get("error"))
    }

    @Test
    fun `WHEN the translation fails THEN the state is a generic failure`() {
        val runtime = FakeTranslationsRuntime()
        val viewModel =
            TranslateTextViewModel(
                runtime,
                "hola",
                "process_text",
                isOnline = { true },
                needsDownloadConsent = { false },
                savedStateHandle = SavedStateHandle(),
            )

        runtime.onError!!.invoke(TranslationError.CouldNotTranslateError(null))

        assertEquals(TranslateTextFailure.OTHER, viewModel.failure.reason)
        assertEquals(
            "could-not-translate",
            Translations.textTranslationFailed.testGetValue()!!.single().extra?.get("error"),
        )
    }

    @Test
    fun `WHEN the translation fails THEN the state holds the message of the underlying error`() {
        val runtime = FakeTranslationsRuntime()
        val viewModel =
            TranslateTextViewModel(
                runtime,
                "hola",
                "process_text",
                isOnline = { true },
                needsDownloadConsent = { false },
                savedStateHandle = SavedStateHandle(),
            )

        runtime.onError!!.invoke(TranslationError.CouldNotTranslateError(Exception("COULD_NOT_TRANSLATE - boom")))

        assertEquals("COULD_NOT_TRANSLATE - boom", viewModel.failure.errorDetails)
    }

    @Test
    fun `WHEN translations are turned off THEN the state says so`() {
        val runtime = FakeTranslationsRuntime()
        val viewModel =
            TranslateTextViewModel(
                runtime,
                "hola",
                "process_text",
                isOnline = { true },
                needsDownloadConsent = { false },
                savedStateHandle = SavedStateHandle(),
            )

        runtime.onError!!.invoke(TranslationError.EngineDeactivatedError(null))

        assertEquals(TranslateTextFailure.TRANSLATIONS_TURNED_OFF, viewModel.failure.reason)
    }

    @Test
    fun `WHEN the translation fails while offline THEN the state says there is no connection`() {
        val runtime = FakeTranslationsRuntime()
        val viewModel =
            TranslateTextViewModel(
                runtime,
                "hola",
                "process_text",
                isOnline = { false },
                needsDownloadConsent = { false },
                savedStateHandle = SavedStateHandle(),
            )

        runtime.onError!!.invoke(TranslationError.CouldNotTranslateError(null))

        assertEquals(TranslateTextFailure.NO_CONNECTION, viewModel.failure.reason)
    }

    @Test
    fun `WHEN retrying THEN the text is translated again from the same language`() {
        val runtime = FakeTranslationsRuntime()
        val viewModel =
            TranslateTextViewModel(
                runtime,
                "quelque",
                "translate",
                isOnline = { true },
                needsDownloadConsent = { false },
                savedStateHandle = SavedStateHandle(),
            )
        viewModel.translateFrom("fr")
        runtime.onError!!.invoke(TranslationError.CouldNotTranslateError(null))

        viewModel.retry()

        assertEquals("fr", runtime.requestedFromLanguage)
        assertEquals(TranslateTextState.Translating, viewModel.state.value)
    }

    @Test
    fun `WHEN translating from a picked language THEN the text is translated again from it`() {
        val runtime = FakeTranslationsRuntime()
        val viewModel =
            TranslateTextViewModel(
                runtime,
                "quelque",
                "translate",
                isOnline = { true },
                needsDownloadConsent = { false },
                savedStateHandle = SavedStateHandle(),
            )
        runtime.onError!!.invoke(TranslationError.LanguageNotSupportedError(null))

        viewModel.translateFrom("fr")

        assertEquals("quelque", runtime.requestedText)
        assertEquals("fr", runtime.requestedFromLanguage)
        assertEquals(TranslateTextState.Translating, viewModel.state.value)
        val events = Translations.textTranslationRequested.testGetValue()!!
        assertEquals(listOf("false", "true"), events.map { it.extra?.get("source_language_chosen") })
    }

    @Test
    fun `WHEN the text is already in the user's language THEN the state says so`() {
        val runtime = FakeTranslationsRuntime(prepareError = TranslationError.SameLanguageError(null))
        val viewModel =
            TranslateTextViewModel(
                runtime,
                "hello",
                "process_text",
                isOnline = { true },
                needsDownloadConsent = { false },
                savedStateHandle = SavedStateHandle(),
            )

        assertEquals(TranslateTextFailure.SAME_LANGUAGE, viewModel.failure.reason)
        assertEquals("same-language", Translations.textTranslationFailed.testGetValue()!!.single().extra?.get("error"))
    }

    @Test
    fun `GIVEN a metered connection WHEN models have to be downloaded THEN the user is asked first`() {
        val runtime = FakeTranslationsRuntime(downloadSize = 1234L)
        val viewModel =
            TranslateTextViewModel(
                runtime,
                "hola",
                "process_text",
                isOnline = { true },
                needsDownloadConsent = { true },
                savedStateHandle = SavedStateHandle(),
            )

        assertEquals(
            TranslateTextState.DownloadRequired(PreparedTextTranslation("es", "en", 1234L)),
            viewModel.state.value,
        )
        assertNull(runtime.onSuccess)

        viewModel.confirmDownload()

        assertEquals(TranslateTextState.Translating, viewModel.state.value)
        assertEquals("es", runtime.requestedFromLanguage)
        assertEquals("en", runtime.requestedToLanguage)
    }

    @Test
    fun `GIVEN a metered connection WHEN no model has to be downloaded THEN the text is translated right away`() {
        val runtime = FakeTranslationsRuntime(downloadSize = 0L)
        val viewModel =
            TranslateTextViewModel(
                runtime,
                "hola",
                "process_text",
                isOnline = { true },
                needsDownloadConsent = { true },
                savedStateHandle = SavedStateHandle(),
            )

        assertEquals(TranslateTextState.Translating, viewModel.state.value)
        assertEquals("en", runtime.requestedToLanguage)
    }

    @Test
    fun `WHEN translating after a successful translation THEN the text is translated again from the picked language`() {
        val runtime = FakeTranslationsRuntime()
        val viewModel =
            TranslateTextViewModel(
                runtime,
                "olá",
                "process_text",
                isOnline = { true },
                needsDownloadConsent = { false },
                savedStateHandle = SavedStateHandle(),
            )
        runtime.onSuccess!!.invoke(TextTranslation("es", "en", "hello"))

        viewModel.translateFrom("pt")

        assertEquals("pt", runtime.requestedFromLanguage)
        assertEquals(TranslateTextState.Translating, viewModel.state.value)
    }

    @Test
    fun `WHEN recreated after the process was killed THEN the picked language is kept and the request is not recorded again`() {
        val savedStateHandle = SavedStateHandle()
        val runtime = FakeTranslationsRuntime()
        val viewModel = TranslateTextViewModel(runtime, "quelque", "translate", { true }, { false }, savedStateHandle)
        viewModel.translateFrom("fr")

        val restoredRuntime = FakeTranslationsRuntime()
        TranslateTextViewModel(restoredRuntime, "quelque", "translate", { true }, { false }, savedStateHandle)

        assertEquals("fr", restoredRuntime.requestedFromLanguage)
        assertEquals(2, Translations.textTranslationRequested.testGetValue()!!.size)
    }

    private val TranslateTextViewModel.failure
        get() = state.value as TranslateTextState.Failed
}
