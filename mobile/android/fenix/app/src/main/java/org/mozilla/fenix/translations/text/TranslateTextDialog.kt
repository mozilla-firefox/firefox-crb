/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.translations.text

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.tooling.preview.PreviewParameter
import androidx.compose.ui.unit.dp
import mozilla.components.compose.base.Dropdown
import mozilla.components.compose.base.button.TextButton
import mozilla.components.compose.base.menu.MenuItem.CheckableItem
import mozilla.components.compose.base.text.Text
import mozilla.components.compose.base.theme.PreviewThemeProvider
import mozilla.components.compose.base.theme.Theme
import mozilla.components.concept.engine.translate.Language
import mozilla.components.concept.engine.translate.PreparedTextTranslation
import mozilla.components.concept.engine.translate.TextTranslation
import mozilla.components.feature.downloads.DefaultFileSizeFormatter
import mozilla.components.feature.downloads.FileSizeFormatter
import org.mozilla.fenix.R
import org.mozilla.fenix.theme.FirefoxTheme
import org.mozilla.fenix.translations.preferences.downloadlanguages.DownloadLanguageFileDialog
import org.mozilla.fenix.translations.preferences.downloadlanguages.DownloadLanguageFileDialogType

/**
 * Dialog showing the translation of text another app shared with [TranslateTextActivity].
 *
 * @param state The state of the translation.
 * @param canReplace Whether the other app accepts the translated text in place of the shared text.
 * @param showErrorDetails Whether to show the message of the underlying error when the translation fails.
 * @param fromLanguages The languages the user can pick to translate from, when the detected one is wrong or not
 *   supported.
 * @param languageName Returns the name to display for a BCP 47 language tag.
 * @param onFromLanguageSelected Invoked with the language the user picked to translate from.
 * @param onRetry Invoked when the user tries the translation again after a failure.
 * @param onConfirmDownload Invoked when the user agrees to download the language models on a metered connection, with
 *   whether to stop asking.
 * @param onCopy Invoked with the translated text when the user copies it.
 * @param onReplace Invoked with the translated text when the user replaces the shared text with it.
 * @param onDismiss Invoked when the dialog is closed.
 * @param fileSizeFormatter Formats the size of the language models to download.
 */
@Suppress("LongParameterList")
@Composable
fun TranslateTextDialog(
    state: TranslateTextState,
    canReplace: Boolean,
    showErrorDetails: Boolean,
    fromLanguages: List<Language>?,
    languageName: (String) -> String,
    onFromLanguageSelected: (Language) -> Unit,
    onRetry: () -> Unit,
    onConfirmDownload: (alwaysDownload: Boolean) -> Unit,
    onCopy: (String) -> Unit,
    onReplace: (String) -> Unit,
    onDismiss: () -> Unit,
    fileSizeFormatter: FileSizeFormatter = DefaultFileSizeFormatter(LocalContext.current),
) {
    if (state is TranslateTextState.DownloadRequired) {
        DownloadRequiredDialog(
            preparedTranslation = state.preparedTranslation,
            fileSizeFormatter = fileSizeFormatter,
            onConfirmDownload = onConfirmDownload,
            onCancel = onDismiss,
        )
        return
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title =
            if (state is TranslateTextState.Translated) {
                {
                    Text(
                        text =
                            stringResource(
                                R.string.translate_text_dialog_title,
                                languageName(state.translation.fromLanguage),
                                languageName(state.translation.toLanguage),
                            ),
                        style = FirefoxTheme.typography.headline7,
                    )
                }
            } else {
                null
            },
        text = {
            when (state) {
                TranslateTextState.Translating,
                is TranslateTextState.DownloadRequired -> TranslatingContent()
                is TranslateTextState.Translated ->
                    TranslatedContent(
                        translation = state.translation,
                        fromLanguages = fromLanguages,
                        onFromLanguageSelected = onFromLanguageSelected,
                    )
                is TranslateTextState.Failed ->
                    FailedContent(
                        reason = state.reason,
                        errorDetails = state.errorDetails.takeIf { showErrorDetails },
                        fromLanguages = fromLanguages,
                        onFromLanguageSelected = onFromLanguageSelected,
                    )
            }
        },
        confirmButton = {
            ConfirmButtons(
                state = state,
                canReplace = canReplace,
                onRetry = onRetry,
                onCopy = onCopy,
                onReplace = onReplace,
            )
        },
        dismissButton = {
            TextButton(
                text = stringResource(R.string.translate_text_dialog_close),
                onClick = onDismiss,
            )
        },
    )
}

@Composable
private fun ConfirmButtons(
    state: TranslateTextState,
    canReplace: Boolean,
    onRetry: () -> Unit,
    onCopy: (String) -> Unit,
    onReplace: (String) -> Unit,
) {
    if (state is TranslateTextState.Failed && state.reason.canRetry()) {
        TextButton(
            text = stringResource(R.string.translations_bottom_sheet_positive_button_error),
            onClick = onRetry,
        )
    } else if (state is TranslateTextState.Translated) {
        Row {
            if (canReplace) {
                TextButton(
                    text = stringResource(R.string.translate_text_dialog_replace),
                    onClick = { onReplace(state.translation.translatedText) },
                )
            }
            TextButton(
                text = stringResource(R.string.translate_text_dialog_copy),
                onClick = { onCopy(state.translation.translatedText) },
            )
        }
    }
}

@Composable
private fun TranslatingContent() {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        CircularProgressIndicator(modifier = Modifier.size(24.dp))
        Text(
            text = stringResource(R.string.translation_in_progress_snackbar),
            style = FirefoxTheme.typography.body2,
        )
    }
}

@Composable
private fun DownloadRequiredDialog(
    preparedTranslation: PreparedTextTranslation,
    fileSizeFormatter: FileSizeFormatter,
    onConfirmDownload: (alwaysDownload: Boolean) -> Unit,
    onCancel: () -> Unit,
) {
    var alwaysDownload by remember { mutableStateOf(false) }
    DownloadLanguageFileDialog(
        downloadLanguageDialogType = DownloadLanguageFileDialogType.TranslationRequest,
        fileSizeFormatter = fileSizeFormatter,
        fileSize = preparedTranslation.downloadSize,
        isCheckBoxEnabled = alwaysDownload,
        onSavingModeStateChange = { alwaysDownload = it },
        onConfirmDownload = { onConfirmDownload(alwaysDownload) },
        onCancel = onCancel,
    )
}

@Composable
private fun TranslatedContent(
    translation: TextTranslation,
    fromLanguages: List<Language>?,
    onFromLanguageSelected: (Language) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        if (!fromLanguages.isNullOrEmpty()) {
            FromLanguageDropdown(
                label = stringResource(R.string.translations_bottom_sheet_translate_from),
                fromLanguages = fromLanguages,
                selectedLanguage = translation.fromLanguage,
                onFromLanguageSelected = onFromLanguageSelected,
            )
        }

        SelectionContainer {
            Text(
                text = translation.translatedText,
                style = FirefoxTheme.typography.body1,
                modifier = Modifier.verticalScroll(rememberScrollState()),
            )
        }
    }
}

@Composable
private fun FromLanguageDropdown(
    label: String,
    fromLanguages: List<Language>,
    selectedLanguage: String?,
    onFromLanguageSelected: (Language) -> Unit,
) {
    Dropdown(
        label = label,
        placeholder =
            fromLanguages.firstOrNull { it.code == selectedLanguage }?.localizedDisplayName
                ?: stringResource(R.string.translations_bottom_sheet_default_dropdown_selection),
        dropdownItems =
            fromLanguages.mapNotNull { language ->
                language.localizedDisplayName?.let {
                    CheckableItem(
                        text = Text.String(it),
                        isChecked = language.code == selectedLanguage,
                        onClick = { onFromLanguageSelected(language) },
                    )
                }
            },
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
private fun FailedContent(
    reason: TranslateTextFailure,
    errorDetails: String?,
    fromLanguages: List<Language>?,
    onFromLanguageSelected: (Language) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(
            text =
                stringResource(
                    when (reason) {
                        TranslateTextFailure.LANGUAGE_NOT_SUPPORTED ->
                            R.string.translate_text_dialog_language_not_supported
                        TranslateTextFailure.SAME_LANGUAGE -> R.string.translate_text_dialog_same_language
                        TranslateTextFailure.TRANSLATIONS_TURNED_OFF -> R.string.translate_text_dialog_turned_off
                        TranslateTextFailure.NO_CONNECTION ->
                            R.string.translation_error_could_not_load_languages_warning_text
                        TranslateTextFailure.OTHER -> R.string.translation_error_could_not_translate_warning_text
                    }
                ),
            style = FirefoxTheme.typography.body2,
        )

        if (errorDetails != null) {
            SelectionContainer {
                Text(
                    text = errorDetails,
                    style = FirefoxTheme.typography.caption,
                    modifier = Modifier.heightIn(max = 160.dp).verticalScroll(rememberScrollState()),
                )
            }
        }

        if (
            (reason == TranslateTextFailure.LANGUAGE_NOT_SUPPORTED || reason == TranslateTextFailure.SAME_LANGUAGE) &&
                !fromLanguages.isNullOrEmpty()
        ) {
            FromLanguageDropdown(
                label = stringResource(R.string.translations_bottom_sheet_translate_from_unsupported_language),
                fromLanguages = fromLanguages,
                selectedLanguage = null,
                onFromLanguageSelected = onFromLanguageSelected,
            )
        }
    }
}

private fun TranslateTextFailure.canRetry() =
    this == TranslateTextFailure.NO_CONNECTION || this == TranslateTextFailure.OTHER

@Preview
@Composable
private fun TranslateTextDialogPreview(@PreviewParameter(PreviewThemeProvider::class) theme: Theme) {
    FirefoxTheme(theme) {
        TranslateTextDialog(
            state =
                TranslateTextState.Translated(
                    TextTranslation(fromLanguage = "es", toLanguage = "en", translatedText = "Hello, world")
                ),
            canReplace = true,
            showErrorDetails = false,
            fromLanguages = listOf(Language(code = "es", localizedDisplayName = "Spanish")),
            languageName = { it },
            onFromLanguageSelected = {},
            onRetry = {},
            onConfirmDownload = {},
            onCopy = {},
            onReplace = {},
            onDismiss = {},
        )
    }
}

@Preview
@Composable
private fun TranslateTextDialogTranslatingPreview(@PreviewParameter(PreviewThemeProvider::class) theme: Theme) {
    FirefoxTheme(theme) {
        TranslateTextDialog(
            state = TranslateTextState.Translating,
            canReplace = false,
            showErrorDetails = false,
            fromLanguages = null,
            languageName = { it },
            onFromLanguageSelected = {},
            onRetry = {},
            onConfirmDownload = {},
            onCopy = {},
            onReplace = {},
            onDismiss = {},
        )
    }
}

@Preview
@Composable
private fun TranslateTextDialogLanguageNotSupportedPreview(
    @PreviewParameter(PreviewThemeProvider::class) theme: Theme
) {
    FirefoxTheme(theme) {
        TranslateTextDialog(
            state = TranslateTextState.Failed(TranslateTextFailure.LANGUAGE_NOT_SUPPORTED),
            canReplace = false,
            showErrorDetails = false,
            fromLanguages = listOf(Language(code = "fr", localizedDisplayName = "French")),
            languageName = { it },
            onFromLanguageSelected = {},
            onRetry = {},
            onConfirmDownload = {},
            onCopy = {},
            onReplace = {},
            onDismiss = {},
        )
    }
}

@Preview
@Composable
private fun TranslateTextDialogErrorDetailsPreview(@PreviewParameter(PreviewThemeProvider::class) theme: Theme) {
    FirefoxTheme(theme) {
        TranslateTextDialog(
            state =
                TranslateTextState.Failed(
                    reason = TranslateTextFailure.OTHER,
                    errorDetails = "COULD_NOT_TRANSLATE - Could not translate: Error: Could not download the models.",
                ),
            canReplace = false,
            showErrorDetails = true,
            fromLanguages = null,
            languageName = { it },
            onFromLanguageSelected = {},
            onRetry = {},
            onConfirmDownload = {},
            onCopy = {},
            onReplace = {},
            onDismiss = {},
        )
    }
}
