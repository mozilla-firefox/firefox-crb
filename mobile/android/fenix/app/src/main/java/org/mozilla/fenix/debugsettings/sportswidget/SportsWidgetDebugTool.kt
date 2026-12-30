/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.debugsettings.sportswidget

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.tooling.preview.PreviewLightDark
import androidx.compose.ui.tooling.preview.PreviewParameter
import androidx.compose.ui.tooling.preview.PreviewParameterProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import mozilla.components.compose.base.SelectableChip
import mozilla.components.compose.base.button.FilledButton
import mozilla.components.compose.base.button.OutlinedButton
import org.mozilla.fenix.R
import org.mozilla.fenix.components.AppStore
import org.mozilla.fenix.components.appstate.AppAction.SportsWidgetAction
import org.mozilla.fenix.components.appstate.sports.SportsWidgetState
import org.mozilla.fenix.components.components
import org.mozilla.fenix.compose.rememberModalSheetState
import org.mozilla.fenix.home.sports.SportCardErrorState
import org.mozilla.fenix.home.sports.fake.FakeMatchCardScenario
import org.mozilla.fenix.theme.FirefoxTheme

/**
 * Debug tool for the Homepage Wrexham Widget, used to show fake match data and error states on the homepage.
 *
 * @param state Current [SportsWidgetState] to display.
 * @param appStore [AppStore] used to dispatch [SportsWidgetAction] actions.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SportsWidgetDebugTool(
    state: SportsWidgetState,
    appStore: AppStore,
) {
    val sheetState = rememberModalSheetState(skipPartiallyExpanded = false)

    ModalBottomSheet(
        onDismissRequest = {
            appStore.dispatch(SportsWidgetAction.DebugToolVisibilityChanged(isVisible = false))
        },
        sheetState = sheetState,
        containerColor = MaterialTheme.colorScheme.surface,
        scrimColor = Color.Transparent,
    ) {
        SportsWidgetDebugToolContent(state = state, appStore = appStore)
    }
}

@Composable
private fun SportsWidgetDebugToolContent(
    state: SportsWidgetState,
    appStore: AppStore,
) {
    Column(modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState())) {
        MockServerSection(appStore = appStore)

        HorizontalDivider()

        ScenariosSection(state = state, appStore = appStore)
    }
}

@Composable
private fun MockServerSection(appStore: AppStore) {
    val settings = components.settings
    val sports = components.sports
    val focusManager = LocalFocusManager.current
    val coroutineScope = rememberCoroutineScope()
    var host by remember { mutableStateOf(settings.wrexhamMockServerHost) }

    val applyHost = {
        settings.wrexhamMockServerHost = host.trim()
        sports.applyMockServerHost()
        coroutineScope.launch(Dispatchers.IO) {
            val fetched = sports.merinoSportsUseCases.refreshMatches()
            appStore.dispatch(SportsWidgetAction.ErrorStateChanged(if (fetched) null else SportCardErrorState.LoadFailed))
        }
        focusManager.clearFocus()
    }

    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = FirefoxTheme.layout.space.static200),
        verticalArrangement = Arrangement.spacedBy(FirefoxTheme.layout.space.static100),
    ) {
        OutlinedTextField(
            value = host,
            onValueChange = { host = it },
            label = { Text(stringResource(R.string.debug_drawer_wrexham_widget_tool_mock_server_host)) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { applyHost() }),
            modifier = Modifier.fillMaxWidth(),
        )

        Row(horizontalArrangement = Arrangement.spacedBy(FirefoxTheme.layout.space.static100)) {
            FilledButton(
                text = stringResource(R.string.debug_drawer_wrexham_widget_tool_apply_host),
                onClick = { applyHost() },
            )

            OutlinedButton(
                text = stringResource(R.string.debug_drawer_wrexham_widget_tool_reset_host),
                onClick = {
                    host = ""
                    applyHost()
                },
            )
        }
    }
}

@Composable
private fun ScenariosSection(
    state: SportsWidgetState,
    appStore: AppStore,
) {
    FlowRow(
        modifier = Modifier.fillMaxWidth().padding(horizontal = FirefoxTheme.layout.space.static200),
        horizontalArrangement = Arrangement.spacedBy(FirefoxTheme.layout.space.static50),
    ) {
        FakeMatchCardScenario.entries.forEach { scenario ->
            val matchCards = scenario.build()
            val isSelected = state.matchCards == matchCards
            SelectableChip(
                text = scenario.label,
                selected = isSelected,
                onClick = {
                    appStore.dispatch(
                        SportsWidgetAction.MatchCardsUpdated(matchCards = if (isSelected) emptyList() else matchCards)
                    )
                },
            )
        }

        SportCardErrorState.entries.forEach { errorState ->
            val isSelected = state.errorState == errorState
            SelectableChip(
                text = errorState.name,
                selected = isSelected,
                onClick = {
                    appStore.dispatch(
                        SportsWidgetAction.ErrorStateChanged(errorState = if (isSelected) null else errorState)
                    )
                },
            )
        }
    }
}

private class SportsWidgetDebugToolPreviewProvider : PreviewParameterProvider<SportsWidgetState> {
    override val values =
        sequenceOf(
            SportsWidgetState(),
            SportsWidgetState(matchCards = FakeMatchCardScenario.Live.build()),
            SportsWidgetState(errorState = SportCardErrorState.LoadFailed),
        )
}

@PreviewLightDark
@Composable
private fun SportsWidgetDebugToolPreview(
    @PreviewParameter(SportsWidgetDebugToolPreviewProvider::class) state: SportsWidgetState
) {
    FirefoxTheme {
        Surface {
            SportsWidgetDebugToolContent(
                state = state,
                appStore = AppStore(),
            )
        }
    }
}
