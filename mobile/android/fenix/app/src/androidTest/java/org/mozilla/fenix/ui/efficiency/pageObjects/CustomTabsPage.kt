/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.ui.efficiency.pageObjects

import android.content.Intent
import android.os.SystemClock
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.core.net.toUri
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import org.mozilla.fenix.IntentReceiverActivity
import org.mozilla.fenix.ext.components
import org.mozilla.fenix.helpers.DataGenerationHelper.createCustomTabIntent
import org.mozilla.fenix.helpers.HomeActivityIntentTestRule
import org.mozilla.fenix.helpers.TestAssetHelper.waitingTime
import org.mozilla.fenix.helpers.TestAssetHelper.waitingTimeLong
import org.mozilla.fenix.helpers.TestHelper.appContext
import org.mozilla.fenix.ui.efficiency.helpers.BasePage
import org.mozilla.fenix.ui.efficiency.helpers.PageStateTracker
import org.mozilla.fenix.ui.efficiency.navigation.NavigationGraph
import org.mozilla.fenix.ui.efficiency.navigation.NavigationOptions
import org.mozilla.fenix.ui.efficiency.navigation.NavigationRoutePurpose
import org.mozilla.fenix.ui.efficiency.navigation.NavigationStep
import org.mozilla.fenix.ui.efficiency.selectors.BrowserPageSelectors
import org.mozilla.fenix.ui.efficiency.selectors.CustomTabsSelectors

class CustomTabsPage(composeRule: AndroidComposeTestRule<HomeActivityIntentTestRule, *>) : BasePage(composeRule) {
    override val pageName = "CustomTabsPage"

    internal override fun registerNavigation(builder: NavigationGraph.Builder) {
        builder.register(
            from = "AppEntry",
            to = pageName,
            steps = listOf(NavigationStep.LaunchCustomTab("about:blank")),
            purpose = NavigationRoutePurpose.COVERAGE,
        )

        // "Open in Firefox" hands the current tab to the full browser. The menu taps live on the edge, not in the
        // test, so navigateToPage() checks the custom-tab source anchor (CLOSE_BUTTON) while it is still present,
        // then runs the taps; arriving on BrowserPage is observed by polling its readiness, which absorbs the
        // CustomTabActivity -> HomeActivity transition.
        builder.register(
            from = pageName,
            to = "BrowserPage",
            steps =
                listOf(
                    NavigationStep.Click(CustomTabsSelectors.MAIN_MENU_BUTTON),
                    NavigationStep.Click(CustomTabsSelectors.MENU_OPEN_IN_APP),
                ),
        )
    }

    override fun navigateToPage(
        url: String,
        forceNavigation: Boolean,
        navigationOptions: NavigationOptions,
    ): CustomTabsPage {
        super.navigateToPage(url, forceNavigation, navigationOptions)
        return this
    }

    fun launchCustomTab(url: String, customMenuItemLabel: String = ""): CustomTabsPage {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val intent =
            createCustomTabIntent(url, customMenuItemLabel).apply {
                setClass(context, IntentReceiverActivity::class.java)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        context.startActivity(intent)
        mozVerify(CustomTabsSelectors.MAIN_MENU_BUTTON) // wait for the custom-tab toolbar to settle
        PageStateTracker.currentPageName = pageName
        return this
    }

    fun openMainMenu(): CustomTabsPage {
        mozClick(CustomTabsSelectors.MAIN_MENU_BUTTON)
        return this
    }

    /**
     * Leave the custom tab the way an external app would: an ACTION_VIEW intent scoped to Firefox, which opens the URL
     * in the full browser. Distinct from the custom tab's own "Open in Firefox" menu item (MENU_OPEN_IN_APP), which
     * hands over the existing tab — a test that means to exercise the external entry point cannot substitute one for
     * the other.
     *
     * This direct test helper is not a setup route. It sets the page state to BrowserPage, since that is where it
     * lands; the caller should then assert on `on.browserPage` rather than continuing to chain off the custom tab.
     */
    fun openUrlFromExternalLink(url: String) {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val intent =
            Intent(Intent.ACTION_VIEW, url.toUri()).apply {
                `package` = context.packageName
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        context.startActivity(intent)
        PageStateTracker.currentPageName = "BrowserPage"
    }

    // Web content is rendered by GeckoView and matched device-wide (UIAutomator text), so the BrowserPage
    // page-content locator works inside a custom tab too. Wait for the content to render before tapping:
    // mozClick resolves once with no polling, and GeckoView's accessibility node for freshly-loaded text
    // can lag the toolbar settling, so an immediate tap intermittently misses it (element not found).
    fun clickWebContent(text: String): CustomTabsPage {
        mozVerify(BrowserPageSelectors.PAGE_CONTENT(text), timeout = waitingTime)
        mozClick(BrowserPageSelectors.PAGE_CONTENT(text))
        return this
    }

    fun verifyWebContent(text: String): CustomTabsPage {
        mozVerify(BrowserPageSelectors.PAGE_CONTENT(text))
        return this
    }

    /**
     * Reload the displayed custom tab until the engine's tracking-protection log reports a blocked tracker, or
     * [timeout] elapses.
     *
     * The trust panel's "N trackers blocked on this site" banner is driven by trackingProtectionUseCases.
     * fetchTrackingLogs, which reads the engine's per-session content-blocking log. That log is only written once the
     * engine has processed the page's trackers --- the panel even fetches it immediately on open --- and a single live
     * load of a tracker-heavy page does not reliably populate it --- the panel then fetches an empty log, shows
     * "protected, none blocked" and, because it only refetches on a store change, never updates. Reloading reprocesses
     * the page and writes the log; this is the custom-tab equivalent of the reload-between-attempts the browser
     * tracking-protection tests rely on. Call this after the custom tab has loaded and before opening the trust panel.
     */
    fun reloadUntilTrackersBlocked(host: String, timeout: Long = waitingTimeLong): CustomTabsPage {
        val store = appContext.components.core.store
        val reload = appContext.components.useCases.sessionUseCases.reload
        val deadline = SystemClock.elapsedRealtime() + timeout
        var nextReloadAt = 0L
        while (SystemClock.elapsedRealtime() < deadline) {
            val tab = store.state.customTabs.lastOrNull { it.content.url.toUri().host == host }
            if (tab != null) {
                if (hasBlockedTrackers(tab.id)) return this
                if (SystemClock.elapsedRealtime() >= nextReloadAt) {
                    reload(tab.id)
                    nextReloadAt = SystemClock.elapsedRealtime() + RELOAD_INTERVAL_MS
                }
            }
            SystemClock.sleep(POLL_INTERVAL_MS)
        }
        throw AssertionError(
            "Custom tab for '$host' did not report blocked trackers within ${timeout}ms; " +
                "the trust panel would show 'protected, none blocked'."
        )
    }

    // fetchTrackingLogs is asynchronous and calls back on the main thread, so dispatch it there and block the test
    // thread on a latch for the result. A tab has blocked trackers when any log entry has a non-empty blocked category.
    private fun hasBlockedTrackers(tabId: String): Boolean {
        val latch = CountDownLatch(1)
        val blocked = AtomicBoolean(false)
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            appContext.components.useCases.trackingProtectionUseCases.fetchTrackingLogs(
                tabId = tabId,
                onSuccess = { logs ->
                    blocked.set(logs.any { it.blockedCategories.isNotEmpty() })
                    latch.countDown()
                },
                onError = { latch.countDown() },
            )
        }
        latch.await(FETCH_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        return blocked.get()
    }

    // The custom-tab toolbar renders the page's host, not the full URL (as the legacy verifyCustomTabUrl
    // asserted), so match on the host extracted from the URL.
    fun verifyUrl(url: String): CustomTabsPage {
        val host = url.toUri().host ?: url
        mozVerify(CustomTabsSelectors.TOOLBAR_URL(host))
        return this
    }

    // Long-press the toolbar URL box to raise its contextual menu, then tap "Copy" to put the URL on the
    // clipboard. Ports CustomTabRobot.longClickAndCopyToolbarUrl.
    fun longClickAndCopyToolbarUrl(): CustomTabsPage {
        mozLongClick(CustomTabsSelectors.TOOLBAR_URL_BOX)
        mozClick(CustomTabsSelectors.LONG_PRESS_COPY)
        return this
    }

    override val selectorCatalog = CustomTabsSelectors

    private companion object {
        const val POLL_INTERVAL_MS = 250L
        const val RELOAD_INTERVAL_MS = 3_000L
        const val FETCH_TIMEOUT_MS = 2_000L
    }
}
