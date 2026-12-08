/* Any copyright is dedicated to the Public Domain.
http://creativecommons.org/publicdomain/zero/1.0/ */

package org.mozilla.geckoview.test

import android.content.pm.ActivityInfo
import android.content.res.Configuration
import androidx.test.ext.junit.rules.ActivityScenarioRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.MediumTest
import androidx.test.platform.app.InstrumentationRegistry
import org.hamcrest.Matchers.equalTo
import org.hamcrest.Matchers.not
import org.junit.Assume.assumeThat
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSession.ContentDelegate
import org.mozilla.geckoview.OrientationController
import org.mozilla.geckoview.test.rule.GeckoSessionTestRule
import org.mozilla.geckoview.test.rule.GeckoSessionTestRule.AssertCalled
import org.mozilla.geckoview.test.rule.GeckoSessionTestRule.IgnoreCrash
import org.mozilla.geckoview.test.rule.GeckoSessionTestRule.WithDisplay
import org.mozilla.geckoview.test.util.TestServer

private const val COOP_PORT = GeckoSessionTestRule.TEST_PORT + 1

@RunWith(AndroidJUnit4::class)
@MediumTest
class OrientationDelegateTest : BaseSessionTest() {
    val activityRule = ActivityScenarioRule(GeckoViewTestActivity::class.java)

    private val iframeOrientation = "document.querySelector('iframe').contentWindow.screen.orientation"

    @get:Rule override val rules: RuleChain = RuleChain.outerRule(activityRule).around(sessionRule)

    @Before
    fun setup() {
        sessionRule.setPrefsUntilTestEnd(mapOf("dom.screenorientation.allow-lock" to true))
    }

    private fun goFullscreen() {
        mainSession.loadTestPath(FULLSCREEN_PATH)
        mainSession.waitForPageStop()
        enterFullscreen()
    }

    private fun enterFullscreen(doc: String = "document") {
        sessionRule.setPrefsUntilTestEnd(mapOf("full-screen-api.allow-trusted-requests-only" to false))
        val promise = mainSession.evaluatePromiseJS("$doc.querySelector('#fullscreen').requestFullscreen()")
        sessionRule.waitUntilCalled(
            object : ContentDelegate {
                @AssertCalled(count = 1)
                override fun onFullScreen(session: GeckoSession, fullScreen: Boolean) {
                    assertThat("Div went fullscreen", fullScreen, equalTo(true))
                }
            }
        )
        promise.value
    }

    private fun goFullscreenInIframe() {
        mainSession.loadTestPath(FULLSCREEN_PATH)
        mainSession.waitForPageStop()
        mainSession
            .evaluatePromiseJS(
                """
                new Promise(resolve => {
                    const iframe = document.createElement('iframe');
                    iframe.allowFullscreen = true;
                    iframe.onload = resolve;
                    iframe.src = '$FULLSCREEN_PATH';
                    document.body.append(iframe);
                })
                """
                    .trimIndent()
            )
            .value
        enterFullscreen("document.querySelector('iframe').contentDocument")
    }

    private fun loadWithNonFullscreenLock() {
        sessionRule.setPrefsUntilTestEnd(mapOf("dom.screenorientation.testing.non_fullscreen_lock_allow" to true))
        mainSession.loadTestPath(HELLO_HTML_PATH)
        mainSession.waitForPageStop()
    }

    private fun addIframes(count: Int, src: String = HELLO_HTML_PATH) {
        mainSession
            .evaluatePromiseJS(
                """
                Promise.all(Array.from({ length: $count }, () => new Promise(resolve => {
                    const iframe = document.createElement('iframe');
                    iframe.onload = resolve;
                    iframe.src = '$src';
                    document.body.append(iframe);
                })))
                """
                    .trimIndent()
            )
            .value
    }

    // Returns the pid of the iframe's process.
    private fun loadWithOutOfProcessIframe(): Int {
        assumeThat(sessionRule.env.isFission, equalTo(true))
        sessionRule.setPrefsUntilTestEnd(mapOf("dom.ipc.processCount.webIsolated" to 1))
        val iframeUrl = "http://127.0.0.1:${GeckoSessionTestRule.TEST_PORT}/assets/www/orientation_lock_frame.html"
        val iframeProcessSession = sessionRule.createOpenSession()
        iframeProcessSession.loadUri(iframeUrl)
        iframeProcessSession.waitForPageStop()
        val iframePid = sessionRule.getSessionPid(iframeProcessSession)
        mainSession.setActive(true)
        loadWithNonFullscreenLock()
        assertThat(
            "The iframe process should differ from the top process",
            iframePid,
            not(equalTo(sessionRule.getSessionPid(mainSession))),
        )
        addIframes(1, iframeUrl)
        return iframePid
    }

    private fun lockOutOfProcessIframe(type: String) {
        mainSession.evaluateJS("document.querySelector('iframe').contentWindow.postMessage('$type', '*'); true")
    }

    private fun abortWithRemovedIframeLock() {
        mainSession.evaluateJS(
            "$iframeOrientation.lock('portrait-primary').catch(() => {}); document.querySelector('iframe').remove()"
        )
    }

    private fun assertRelockedOnActivation(orientation: Int) {
        applyNextLock()
        mainSession.setActive(false)
        mainSession.setActive(true)
        waitForLock(orientation)
    }

    private fun assertNotRelockedOnActivation() {
        mainSession.setActive(false)
        mainSession.setActive(true)
        sessionRule.waitUntilCalled(
            object : OrientationController.OrientationDelegate {
                @AssertCalled(false)
                override fun onOrientationLock(aOrientation: Int): GeckoResult<AllowOrDeny> = GeckoResult.allow()

                @AssertCalled(count = 1) override fun onOrientationUnlock() {}
            }
        )
    }

    private fun exitFullscreenAndWaitForUnlock(doc: String = "document") {
        val promise = mainSession.evaluatePromiseJS("$doc.exitFullscreen()")
        sessionRule.waitUntilCalled(
            object : ContentDelegate, OrientationController.OrientationDelegate {
                @AssertCalled(count = 1)
                override fun onFullScreen(session: GeckoSession, fullScreen: Boolean) {
                    assertThat("Exited fullscreen", fullScreen, equalTo(false))
                }

                @AssertCalled(count = 1)
                override fun onOrientationUnlock() {
                    activityRule.scenario.onActivity { activity ->
                        activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    }
                }
            }
        )
        promise.value
    }

    private fun waitForUnlock() {
        sessionRule.waitUntilCalled(
            object : OrientationController.OrientationDelegate {
                @AssertCalled(count = 1)
                override fun onOrientationUnlock() {
                    activityRule.scenario.onActivity { activity ->
                        activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    }
                }
            }
        )
    }

    private fun lock(type: String, expected: Int, configuration: Int, orientation: String = "screen.orientation") {
        sessionRule.delegateDuringNextWait(
            object : OrientationController.OrientationDelegate {
                @AssertCalled(count = 1)
                override fun onOrientationLock(aOrientation: Int): GeckoResult<AllowOrDeny> {
                    assertThat("The orientation should be $type", aOrientation, equalTo(expected))
                    activityRule.scenario.onActivity { activity ->
                        activity.requestedOrientation = aOrientation
                    }
                    return GeckoResult.allow()
                }
            }
        )
        val promise = mainSession.evaluatePromiseJS("$orientation.lock('$type')")
        sessionRule.waitUntilCalled(OrientationController.OrientationDelegate::class, "onOrientationLock")
        sessionRule.runtime.orientationChanged(configuration)
        promise.value
    }

    private fun waitForLock(orientation: Int) {
        sessionRule.waitUntilCalled(
            object : OrientationController.OrientationDelegate {
                @AssertCalled(count = 1)
                override fun onOrientationLock(aOrientation: Int): GeckoResult<AllowOrDeny> {
                    assertThat("The recorded lock should be applied", aOrientation, equalTo(orientation))
                    return GeckoResult.allow()
                }
            }
        )
    }

    private fun holdNextLock(trigger: () -> Unit): GeckoResult<AllowOrDeny> {
        val deviceResult = GeckoResult<AllowOrDeny>()
        sessionRule.delegateDuringNextWait(
            object : OrientationController.OrientationDelegate {
                @AssertCalled(count = 1)
                override fun onOrientationLock(aOrientation: Int): GeckoResult<AllowOrDeny> = deviceResult
            }
        )
        trigger()
        sessionRule.waitUntilCalled(OrientationController.OrientationDelegate::class, "onOrientationLock")
        return deviceResult
    }

    private fun lockLandscapeWithHeldResult(orientation: String = "screen.orientation") = holdNextLock {
        mainSession.evaluateJS(
            "window.heldLock = $orientation.lock('landscape-primary').then(() => 'resolved', e => e.name); true"
        )
    }

    private fun oppositeType(): String {
        val current = mainSession.evaluateJS("screen.orientation.type") as String
        return if (current.startsWith("portrait")) "landscape-primary" else "portrait-primary"
    }

    private fun rotateTo(type: String) =
        sessionRule.runtime.orientationChanged(
            if (type.startsWith("landscape")) Configuration.ORIENTATION_LANDSCAPE
            else Configuration.ORIENTATION_PORTRAIT
        )

    private fun sendLockThenRotateCalling(listenerCall: String): Int {
        loadWithNonFullscreenLock()
        val type = oppositeType()
        applyNextLock()
        mainSession.evaluateJS(
            """
            window.sentLock = screen.orientation.lock('$type').then(() => 'resolved', e => e.name);
            screen.orientation.addEventListener('change', () => $listenerCall, { once: true });
            true;
            """
                .trimIndent()
        )
        sessionRule.waitUntilCalled(OrientationController.OrientationDelegate::class, "onOrientationLock")
        rotateTo(type)
        return if (type.startsWith("landscape")) ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    }

    private fun assertSentLockResolved() {
        assertThat(
            "A change listener's call should not abort a sent lock",
            mainSession.evaluatePromiseJS("sentLock").value as String,
            equalTo("resolved"),
        )
    }

    private fun lockTrackingEvents(type: String, changeListenerCall: String = "") {
        mainSession.evaluateJS(
            """
            window.events = [];
            window.rotated = new Promise(resolve => {
                screen.addEventListener('mozorientationchange', resolve, { once: true });
            });
            screen.orientation.addEventListener('change', () => {
                events.push('change');
                $changeListenerCall
            }, { once: true });
            window.heldLock = screen.orientation
                .lock('$type')
                .then(() => events.push('resolved'), e => events.push(e.name))
                .then(() => events.join());
            true;
            """
                .trimIndent()
        )
    }

    private fun assertTrackedLock(expected: String) {
        assertThat(
            "The lock should settle after the change event",
            mainSession.evaluatePromiseJS("heldLock").value as String,
            equalTo(expected),
        )
    }

    private fun assertHeldLockAborted() {
        assertThat(
            "The held lock should be aborted",
            mainSession.evaluateJS("heldLock") as String,
            equalTo("AbortError"),
        )
    }

    private fun applyNextLock() =
        sessionRule.delegateDuringNextWait(
            object : OrientationController.OrientationDelegate {
                @AssertCalled(count = 1)
                override fun onOrientationLock(aOrientation: Int): GeckoResult<AllowOrDeny> {
                    activityRule.scenario.onActivity { it.requestedOrientation = aOrientation }
                    return GeckoResult.allow()
                }
            }
        )

    private fun lockPortrait(orientation: String = "screen.orientation") =
        lock(
            "portrait-primary",
            ActivityInfo.SCREEN_ORIENTATION_PORTRAIT,
            Configuration.ORIENTATION_PORTRAIT,
            orientation,
        )

    private fun lockLandscape(orientation: String = "screen.orientation") =
        lock(
            "landscape-primary",
            ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE,
            Configuration.ORIENTATION_LANDSCAPE,
            orientation,
        )

    @Test
    fun orientationLock() {
        goFullscreen()
        activityRule.scenario.onActivity { activity ->
            // If the orientation is landscape, lock to portrait and wait for delegate. If portrait, lock to landscape
            // instead.
            if (activity.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE) {
                lockPortrait()
            } else if (activity.resources.configuration.orientation == Configuration.ORIENTATION_PORTRAIT) {
                lockLandscape()
            }
        }
    }

    @Test
    fun orientationUnlock() {
        goFullscreen()
        mainSession.evaluateJS("screen.orientation.unlock()")
        waitForUnlock()
    }

    @Test
    fun orientationLockedAlready() {
        goFullscreen()
        // Lock to landscape twice to verify successful locking with existing lock
        lockLandscape()
        lockLandscape()
    }

    @Test
    fun orientationLockedExistingOrientation() {
        goFullscreen()

        val promise =
            mainSession.evaluatePromiseJS(
                """
                new Promise(resolve => {
                    if (screen.orientation.type == "landscape-primary") {
                        resolve();
                    }
                    screen.orientation.addEventListener("change", e => {
                        if (screen.orientation.type == "landscape-primary") {
                            resolve();
                        }
                    }, { once: true });
                })
                """
                    .trimIndent()
            )

        // Lock to landscape twice to verify successful locking to existing orientation
        activityRule.scenario.onActivity { activity ->
            activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        // Wait for orientation change by activity.requestedOrientation.
        promise.value
        lockLandscape()
    }

    @Test(expected = GeckoSessionTestRule.RejectedPromiseException::class)
    fun orientationLockNoFullscreen() {
        // Verify if fullscreen pre-lock conditions are not met, a rejected promise is returned.
        mainSession.loadTestPath(FULLSCREEN_PATH)
        mainSession.waitForPageStop()
        mainSession.evaluateJS("screen.orientation.lock('landscape-primary')")
    }

    @Test
    fun orientationLockUnlock() {
        goFullscreen()

        lockLandscape()

        // after locking to orientation landscape, unlock to default
        mainSession.evaluateJS("screen.orientation.unlock()")
        sessionRule.waitUntilCalled(
            object : OrientationController.OrientationDelegate {
                @AssertCalled(count = 1)
                override fun onOrientationUnlock() {
                    activityRule.scenario.onActivity { activity ->
                        activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    }
                }
            }
        )
    }

    @Test
    fun orientationLockUnsupported() {
        // If no delegate, orientation.lock must throws NotSupportedError
        goFullscreen()

        val promise =
            mainSession.evaluatePromiseJS(
                """
                new Promise(r => {
                  screen.orientation.lock('landscape-primary')
                  .then(() => r("successful"))
                  .catch(e => r(e.name))
                })
                """
                    .trimIndent()
            )

        assertThat(
            "The operation must throw NotSupportedError",
            promise.value,
            equalTo("NotSupportedError"),
        )

        val promise2 =
            mainSession.evaluatePromiseJS(
                """
                new Promise(r => {
                  screen.orientation.lock(screen.orientation.type)
                  .then(() => r("successful"))
                  .catch(e => r(e.name))
                })
                """
                    .trimIndent()
            )

        assertThat(
            "The operation must throw NotSupportedError even if same orientation",
            promise2.value,
            equalTo("NotSupportedError"),
        )
    }

    @WithDisplay(width = 300, height = 200)
    @Test
    fun orientationUnlockByExitFullscreen() {
        goFullscreen()
        activityRule.scenario.onActivity { activity ->
            // If the orientation is landscape, lock to portrait and wait for delegate. If portrait, lock to landscape
            // instead.
            if (activity.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE) {
                lockPortrait()
            } else if (activity.resources.configuration.orientation == Configuration.ORIENTATION_PORTRAIT) {
                lockLandscape()
            }
        }

        exitFullscreenAndWaitForUnlock()
    }

    @Test
    fun orientationUnlockByRemovingFullscreenIframe() {
        goFullscreenInIframe()
        lockLandscape(iframeOrientation)
        mainSession.evaluateJS("document.querySelector('iframe').remove()")
        waitForUnlock()
    }

    @Test
    fun orientationUnlockByNavigatingFullscreenIframe() {
        goFullscreenInIframe()
        lockLandscape(iframeOrientation)
        mainSession.evaluateJS("document.querySelector('iframe').src = '$HELLO_HTML_PATH'")
        waitForUnlock()
    }

    @Test
    fun orientationUnlockByNavigating() {
        loadWithNonFullscreenLock()
        lockLandscape()
        mainSession.loadTestPath(HELLO_HTML_PATH)
        waitForUnlock()
        assertNotRelockedOnActivation()
    }

    @Test
    fun orientationUnlockByNavigatingToNewBrowsingContext() {
        val coopServer =
            TestServer(
                InstrumentationRegistry.getInstrumentation().targetContext,
                mapOf("Cross-Origin-Opener-Policy" to "same-origin"),
            )
        coopServer.start(COOP_PORT)
        try {
            loadWithNonFullscreenLock()
            lockLandscape()
            val unlocked = GeckoResult<Void>()
            sessionRule.delegateUntilTestEnd(
                object : OrientationController.OrientationDelegate {
                    override fun onOrientationUnlock() {
                        activityRule.scenario.onActivity { activity ->
                            activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                        }
                        unlocked.complete(null)
                    }
                }
            )
            mainSession.evaluateJS("window.name = 'old'; location.href = 'http://localhost:$COOP_PORT$HELLO_HTML_PATH'")
            mainSession.waitForPageStop()
            sessionRule.waitForResult(unlocked)
            assertThat(
                "The browsing context should be replaced",
                mainSession.evaluateJS("window.name") as String,
                equalTo(""),
            )
        } finally {
            coopServer.stop()
        }
    }

    @WithDisplay(width = 300, height = 200)
    @Test
    fun orientationLockKeptWhenUnlockedIframeIsRemoved() {
        goFullscreenInIframe()
        lockLandscape(iframeOrientation)
        exitFullscreenAndWaitForUnlock("document.querySelector('iframe').contentDocument")

        enterFullscreen()
        lockPortrait()
        sessionRule.delegateDuringNextWait(
            object : OrientationController.OrientationDelegate {
                @AssertCalled(false) override fun onOrientationUnlock() {}
            }
        )
        mainSession.evaluateJS("document.querySelector('iframe').remove()")
        mainSession.waitForRoundTrip()

        exitFullscreenAndWaitForUnlock()
    }

    @WithDisplay(width = 300, height = 200)
    @Test
    fun iframeLockFromTopChangeEventLocksDevice() {
        goFullscreenInIframe()
        val type = oppositeType()
        applyNextLock()
        mainSession.evaluateJS(
            """
            $iframeOrientation.type;
            window.lockResult = new Promise(resolve => {
                screen.orientation.addEventListener('change', () => resolve($iframeOrientation.lock('$type')), {
                    once: true,
                });
            });
            true;
            """
                .trimIndent()
        )
        rotateTo(type)
        mainSession.evaluatePromiseJS("window.lockResult").value
        mainSession.waitForRoundTrip()

        exitFullscreenAndWaitForUnlock("document.querySelector('iframe').contentDocument")
    }

    @WithDisplay(width = 300, height = 200)
    @Test
    fun lockAcceptedAfterItsRotationResolves() {
        loadWithNonFullscreenLock()
        val type = oppositeType()
        val deviceResult = holdNextLock { lockTrackingEvents(type, "screen.orientation.unlock();") }
        rotateTo(type)
        mainSession.evaluatePromiseJS("window.rotated").value

        deviceResult.complete(AllowOrDeny.ALLOW)
        waitForUnlock()
        assertTrackedLock("change,resolved")
    }

    @WithDisplay(width = 300, height = 200)
    @Test
    fun newerLockAcceptedFirstResolvesAfterItsRotation() {
        loadWithNonFullscreenLock()
        val type = oppositeType()
        val olderResult = holdNextLock {
            mainSession.evaluateJS("screen.orientation.lock('$type').catch(() => {}); true")
        }
        val newerResult = holdNextLock { lockTrackingEvents(type) }
        newerResult.complete(AllowOrDeny.ALLOW)
        mainSession.waitForRoundTrip()
        rotateTo(type)
        mainSession.evaluatePromiseJS("window.rotated").value

        olderResult.complete(AllowOrDeny.ALLOW)
        assertTrackedLock("change,resolved")

        mainSession.evaluateJS("screen.orientation.unlock()")
        waitForUnlock()
    }

    @WithDisplay(width = 300, height = 200)
    @Test
    fun changeListenerLockKeepsSentLock() {
        waitForLock(sendLockThenRotateCalling("screen.orientation.lock(screen.orientation.type)"))
        assertSentLockResolved()

        mainSession.evaluateJS("screen.orientation.unlock()")
        waitForUnlock()
    }

    @WithDisplay(width = 300, height = 200)
    @Test
    fun changeListenerUnlockKeepsSentLock() {
        sendLockThenRotateCalling("screen.orientation.unlock()")
        waitForUnlock()
        assertSentLockResolved()
    }

    @Test
    fun orientationLockKeptWhenSupersededIframeIsRemoved() {
        loadWithNonFullscreenLock()
        addIframes(2)
        lockLandscape(iframeOrientation)
        lockPortrait("document.querySelectorAll('iframe')[1].contentWindow.screen.orientation")

        mainSession.evaluateJS("document.querySelector('iframe').remove()")
        assertRelockedOnActivation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT)

        mainSession.evaluateJS("document.querySelector('iframe').remove()")
        waitForUnlock()
    }

    @Test
    fun heldLockSettledByItsAnswerWhenLockOwnerIsRemoved() {
        loadWithNonFullscreenLock()
        addIframes(1)
        lockPortrait(iframeOrientation)
        val deviceResult = lockLandscapeWithHeldResult()

        sessionRule.delegateDuringNextWait(
            object : OrientationController.OrientationDelegate {
                @AssertCalled(false)
                override fun onOrientationLock(aOrientation: Int): GeckoResult<AllowOrDeny> = GeckoResult.allow()

                @AssertCalled(false) override fun onOrientationUnlock() {}
            }
        )
        mainSession.evaluateJS("document.querySelector('iframe').remove()")
        mainSession.waitForRoundTrip()

        deviceResult.complete(AllowOrDeny.DENY)
        waitForUnlock()
        assertNotRelockedOnActivation()
    }

    @Test
    fun iframeUnlockReleasesTopLock() {
        loadWithNonFullscreenLock()
        addIframes(1)
        lockLandscape()
        mainSession.evaluateJS("$iframeOrientation.unlock(); document.querySelector('iframe').remove()")
        waitForUnlock()

        assertNotRelockedOnActivation()
    }

    @Test
    fun unlockKeptWhenNextLockIsDenied() {
        loadWithNonFullscreenLock()
        lockLandscape()
        holdNextLock {
                mainSession.evaluateJS(
                    "screen.orientation.unlock(); screen.orientation.lock('portrait-primary').catch(() => {}); true"
                )
            }
            .complete(AllowOrDeny.DENY)
        waitForUnlock()

        assertNotRelockedOnActivation()
    }

    @Test
    fun lockReachingInactiveTopSettlesWithDeviceAnswer() {
        loadWithNonFullscreenLock()
        // The busy timer keeps the page visible to lock() until after the
        // session goes inactive, so the lock reaches an inactive top.
        mainSession.evaluateJS(
            """
            window.lockState = 'unsent';
            setTimeout(() => {
                const end = Date.now() + 1000;
                while (Date.now() < end) {}
                lockState = 'pending';
                window.heldLock = screen.orientation.lock('landscape-primary').then(
                    () => (lockState = 'resolved'),
                    e => (lockState = e.name),
                );
            });
            true
            """
                .trimIndent()
        )
        sessionRule.delegateDuringNextWait(
            object : OrientationController.OrientationDelegate {
                @AssertCalled(false)
                override fun onOrientationLock(aOrientation: Int): GeckoResult<AllowOrDeny> = GeckoResult.allow()
            }
        )
        mainSession.setActive(false)
        assertThat(
            "The lock should wait for its top to become active",
            mainSession.evaluateJS("lockState") as String,
            equalTo("pending"),
        )
        mainSession.waitForRoundTrip()

        holdNextLock { mainSession.setActive(true) }.complete(AllowOrDeny.DENY)
        waitForUnlock()
        assertHeldLockAborted()
    }

    @Test
    fun orientationLockKeptWhenAnotherLockAborts() {
        loadWithNonFullscreenLock()
        addIframes(1)
        lockLandscape()

        abortWithRemovedIframeLock()

        assertRelockedOnActivation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE)
    }

    @Test fun deniedOrientationLockReleasedAfterItsPromiseAborts() = assertAbortedLockReleasedAfter(AllowOrDeny.DENY)

    @Test fun acceptedOrientationLockReleasedAfterItsPromiseAborts() = assertAbortedLockReleasedAfter(AllowOrDeny.ALLOW)

    private fun assertAbortedLockReleasedAfter(answer: AllowOrDeny) {
        loadWithNonFullscreenLock()
        addIframes(1)
        val deviceResult = lockLandscapeWithHeldResult()

        abortWithRemovedIframeLock()
        assertHeldLockAborted()

        deviceResult.complete(answer)
        waitForUnlock()

        assertNotRelockedOnActivation()
    }

    @Test
    fun lateDenialOfAbortedLockKeepsNewerLock() {
        loadWithNonFullscreenLock()
        val firstResult = lockLandscapeWithHeldResult()
        val newerResult = holdNextLock {
            mainSession.evaluateJS("screen.orientation.lock('portrait-primary').catch(() => {}); true")
        }
        assertHeldLockAborted()

        firstResult.complete(AllowOrDeny.DENY)
        mainSession.waitForRoundTrip()
        newerResult.complete(AllowOrDeny.ALLOW)
        mainSession.waitForRoundTrip()

        assertRelockedOnActivation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT)
    }

    @Test
    fun lateDenialOfAbortedLockKeepsNewerOutOfProcessLock() {
        loadWithOutOfProcessIframe()
        val firstResult = lockLandscapeWithHeldResult()
        val newerResult = holdNextLock { lockOutOfProcessIframe("portrait-primary") }
        assertHeldLockAborted()

        firstResult.complete(AllowOrDeny.DENY)
        mainSession.waitForRoundTrip()
        newerResult.complete(AllowOrDeny.ALLOW)
        mainSession.waitForRoundTrip()

        assertRelockedOnActivation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT)
    }

    private fun reactivateWithHeldReapply() = holdNextLock {
        mainSession.setActive(false)
        mainSession.setActive(true)
    }

    private fun denyHeldLockAfterReactivation(firstResult: GeckoResult<AllowOrDeny>) {
        val resendResult = reactivateWithHeldReapply()
        firstResult.complete(AllowOrDeny.DENY)
        mainSession.waitForRoundTrip()
        resendResult.complete(AllowOrDeny.ALLOW)
        mainSession.waitForRoundTrip()
    }

    @Test
    fun resentLockSettledByResendAnswer() {
        loadWithNonFullscreenLock()
        denyHeldLockAfterReactivation(lockLandscapeWithHeldResult())
        sessionRule.runtime.orientationChanged(Configuration.ORIENTATION_LANDSCAPE)
        assertThat(
            "A resent lock should be settled by the answer to its resend",
            mainSession.evaluatePromiseJS("heldLock").value as String,
            equalTo("resolved"),
        )

        assertRelockedOnActivation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE)
    }

    @WithDisplay(width = 300, height = 200)
    @Test
    fun lateDenialAfterReactivationKeepsFullscreenExitUnlock() {
        goFullscreen()
        denyHeldLockAfterReactivation(lockLandscapeWithHeldResult())

        exitFullscreenAndWaitForUnlock()
    }

    @Test
    fun closingOtherSessionKeepsDeviceLock() {
        loadWithNonFullscreenLock()
        val otherSession = sessionRule.createOpenSession()
        otherSession.setActive(false)
        lockLandscape()
        sessionRule.delegateUntilTestEnd(
            object : OrientationController.OrientationDelegate {
                @AssertCalled(count = 1)
                override fun onOrientationUnlock() {
                    activityRule.scenario.onActivity { activity ->
                        activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    }
                }
            }
        )
        otherSession.close()
        mainSession.waitForRoundTrip()

        mainSession.evaluateJS("screen.orientation.unlock()")
        sessionRule.waitUntilCalled(OrientationController.OrientationDelegate::class, "onOrientationUnlock")
        mainSession.waitForRoundTrip()
    }

    private fun assertPendingLockUnlockedBy(trigger: () -> Unit) {
        loadWithNonFullscreenLock()
        lockLandscapeWithHeldResult()
        trigger()
        waitForUnlock()
    }

    @Test
    fun closingInactiveSessionUnlocksPendingLock() = assertPendingLockUnlockedBy {
        mainSession.setActive(false)
        mainSession.close()
    }

    @Test
    fun tabSwitchUnlocksPendingLock() = assertPendingLockUnlockedBy {
        mainSession.setActive(false)
        sessionRule.createOpenSession().setActive(true)
    }

    @WithDisplay(width = 300, height = 200)
    @Test
    fun fullscreenExitUnlocksPendingLock() {
        goFullscreen()
        lockLandscapeWithHeldResult()
        exitFullscreenAndWaitForUnlock()
        assertHeldLockAborted()
    }

    @Test
    fun pendingLockAbortedOnPageHide() {
        loadWithNonFullscreenLock()
        addIframes(1)
        lockLandscapeWithHeldResult(iframeOrientation)
        mainSession.evaluateJS("document.querySelector('iframe').remove()")
        waitForUnlock()
        assertHeldLockAborted()
    }

    @WithDisplay(width = 300, height = 200)
    @Test
    fun lockTaskAfterFullscreenExitAborts() {
        goFullscreen()
        sessionRule.delegateDuringNextWait(
            object : OrientationController.OrientationDelegate {
                @AssertCalled(false)
                override fun onOrientationLock(aOrientation: Int): GeckoResult<AllowOrDeny> = GeckoResult.allow()
            }
        )
        val lock =
            mainSession.evaluatePromiseJS(
                "(() => { const lock = screen.orientation.lock('landscape-primary').then(() => 'resolved', e => e.name); document.querySelector('#fullscreen').remove(); return lock; })()"
            )
        assertThat("The lock should be aborted", lock.value, equalTo("AbortError"))
        mainSession.waitForRoundTrip()
    }

    @Test
    fun deniedOrientationLockNotReappliedOnActivation() {
        loadWithNonFullscreenLock()
        lockLandscapeWithHeldResult().complete(AllowOrDeny.DENY)
        waitForUnlock()
        assertHeldLockAborted()

        assertNotRelockedOnActivation()
    }

    @WithDisplay(width = 300, height = 200)
    @Test
    fun canceledFullscreenOrientationLockNotReappliedOnActivation() {
        sessionRule.setPrefsUntilTestEnd(mapOf("full-screen-api.allow-trusted-requests-only" to false))
        mainSession.loadTestPath(FULLSCREEN_PATH)
        mainSession.waitForPageStop()

        val promise =
            mainSession.evaluatePromiseJS(
                """
                (() => {
                    const element = document.querySelector('#fullscreen');
                    element.requestFullscreen().catch(() => {});
                    const lock = screen.orientation.lock('landscape-primary').then(() => 'resolved', e => e.name);
                    element.remove();
                    return lock;
                })()
                """
                    .trimIndent()
            )
        assertThat("The lock should be rejected", promise.value, equalTo("SecurityError"))

        assertNotRelockedOnActivation()
    }

    @Test
    fun changeEventKeepsLockWaitingForFullscreenPending() {
        sessionRule.setPrefsUntilTestEnd(mapOf("full-screen-api.allow-trusted-requests-only" to false))
        mainSession.loadTestPath(FULLSCREEN_PATH)
        mainSession.waitForPageStop()
        val type = mainSession.evaluateJS("screen.orientation.type") as String
        mainSession.evaluateJS(
            """
            window.lockState = 'pending';
            window.fullscreenSettled = false;
            screen.addEventListener('mozorientationchange', () => {
                document.querySelector('#fullscreen').requestFullscreen().then(() => fullscreenSettled = true, () => fullscreenSettled = true);
                screen.orientation.lock('$type').then(() => lockState = 'resolved', e => lockState = e.name);
            }, { once: true });
            window.changed = new Promise(resolve =>
                screen.orientation.addEventListener('change', () => setTimeout(() => {
                    window.fullscreenPending = !fullscreenSettled;
                    resolve(lockState);
                }), { once: true }));
            true
            """
                .trimIndent()
        )
        rotateTo(oppositeType())
        val lockState = mainSession.evaluatePromiseJS("changed").value as String

        assertThat(
            "Fullscreen should still be pending",
            mainSession.evaluateJS("fullscreenPending") as Boolean,
            equalTo(true),
        )
        assertThat("A change event should not resolve a lock that was not sent yet", lockState, equalTo("pending"))
    }

    @Test
    fun orientationUnlockByClosingSession() {
        goFullscreen()
        lockLandscape()
        mainSession.close()
        waitForUnlock()
    }

    @IgnoreCrash
    @Test
    fun orientationUnlockByKillingIframeProcess() {
        val iframePid = loadWithOutOfProcessIframe()
        applyNextLock()
        lockOutOfProcessIframe("landscape-primary")
        sessionRule.waitUntilCalled(OrientationController.OrientationDelegate::class, "onOrientationLock")

        sessionRule.killContentProcess(iframePid)
        waitForUnlock()

        assertNotRelockedOnActivation()
    }

    @WithDisplay(width = 200, height = 300)
    @Test
    fun orientationNatural() {
        goFullscreen()

        // Set orientation to landscape since natural is portrait.
        var promise =
            mainSession.evaluatePromiseJS(
                """
                new Promise(resolve => {
                    if (screen.orientation.type == "landscape-primary") {
                        resolve();
                    }
                    screen.orientation.addEventListener("change", e => {
                        if (screen.orientation.type == "landscape-primary") {
                            resolve();
                        }
                    }, { once: true });
                })
                """
                    .trimIndent()
            )

        activityRule.scenario.onActivity { activity ->
            activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        // Wait for orientation change by activity.requestedOrientation.
        promise.value

        sessionRule.delegateDuringNextWait(
            object : OrientationController.OrientationDelegate {
                @AssertCalled(count = 1)
                override fun onOrientationLock(aOrientation: Int): GeckoResult<AllowOrDeny> {
                    assertThat(
                        "The orientation should be portrait",
                        aOrientation,
                        equalTo(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT),
                    )
                    activityRule.scenario.onActivity { activity ->
                        activity.requestedOrientation = aOrientation
                    }
                    return GeckoResult.allow()
                }
            }
        )
        promise = mainSession.evaluatePromiseJS("screen.orientation.lock('natural')")
        promise.value
        // Remove previous delegate
        mainSession.waitForRoundTrip()
    }
}
