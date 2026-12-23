/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

function builderURL(origin, html) {
  return `${origin}/document-builder.sjs?html=${encodeURIComponent(html)}`;
}

function isChannelFor(subject, url) {
  return subject.QueryInterface(Ci.nsIChannel).URI.spec == url;
}

async function navigateFrame(frameBC, url) {
  await SpecialPowers.spawn(frameBC, [url], aURL => {
    content.location = aURL;
  });
}

// Returns a function to test whether topic was fired
function observeFlag(topic, condition) {
  let fired = false;
  let observer = {
    observe(subject) {
      if (condition(subject)) {
        fired = true;
      }
    },
  };
  Services.obs.addObserver(observer, topic);
  registerCleanupFunction(() => Services.obs.removeObserver(observer, topic));
  return () => fired;
}

// Process switch a subframe into a process which is still unloading the
// subframe's previous document, and put the top-level page into BFCache
// while the switch is waiting for that unload to finish.
add_task(async function test_subframe_process_switch_into_bfcache() {
  // Otherwise the busy pagehide handler gets terminated on navigation.
  await SpecialPowers.pushPrefEnv({
    set: [["dom.ipc.cancel_content_js_when_navigating", false]],
  });

  const BUSY_PAGEHIDE_MS = 3000;
  const busyPagehideUrlA = builderURL(
    "https://example.org",
    `<script>
    addEventListener("pagehide", () => {
      let end = Date.now() + ${BUSY_PAGEHIDE_MS};
      while (Date.now() < end);
    });
  </script>`
  );

  // A second BC in process A to keep it alive.
  const otherUrlA = builderURL("https://example.org", "keep A alive");
  const topUrlC = builderURL(
    "https://example.com",
    `<script>
      addEventListener("pageshow", e => (window.persisted = e.persisted));
    </script>
    <iframe src="${busyPagehideUrlA}"></iframe>
    <iframe src="${otherUrlA}"></iframe>`
  );

  await BrowserTestUtils.withNewTab(topUrlC, async browser => {
    let oldTop = browser.browsingContext;
    let [frameBC, keeperFrameBC] = oldTop.children;
    let busyProcess = frameBC.currentWindowGlobal.domProcess;
    is(
      busyProcess.remoteType,
      "webIsolated=https://example.org",
      "frame starts in process A"
    );

    info("Switch frame away, busy pagehide keeps frame in A unloading");
    const otherUrlB = builderURL("https://example.net", "other");
    let frameNavigatedAway = BrowserTestUtils.browserLoaded(browser, {
      includeSubFrames: true,
      wantLoad: otherUrlB,
    });
    await navigateFrame(frameBC, otherUrlB);
    await frameNavigatedAway;
    isnot(
      frameBC.currentWindowGlobal.domProcess,
      busyProcess,
      "frame left process A"
    );

    info("Start switching frame back to process A while A is busy");
    const switchBackUrlA = builderURL("https://example.org", "back");
    let switchedBack = observeFlag(
      "window-global-created",
      wgp => wgp.browsingContext == frameBC && wgp.domProcess == busyProcess
    );
    let switchBackStopped = observeFlag("http-on-stop-request", channel =>
      isChannelFor(channel, switchBackUrlA)
    );
    let switchBackResponse = TestUtils.topicObserved(
      "http-on-examine-response",
      channel => isChannelFor(channel, switchBackUrlA)
    );
    await navigateFrame(frameBC, switchBackUrlA);

    // OnStartRequest runs in the same task as http-on-examine-response and
    // tells process B that the navigation continues elsewhere.
    await switchBackResponse;
    await TestUtils.waitForTick();

    // The switchBackUrlA request in process B would block BFCache.
    // Stopping removes it without cancelling the pending switch.
    await SpecialPowers.spawn(frameBC, [], () => {
      content.stop();
    });

    info("Navigate top-level page into BFCache");
    const nextTopUrlC = builderURL("https://example.com", "next");
    let topNavigated = BrowserTestUtils.browserLoaded(browser, {
      wantLoad: nextTopUrlC,
    });
    BrowserTestUtils.startLoadingURIString(browser, nextTopUrlC);
    await topNavigated;
    ok(frameBC.isInBFCache, "frame is in BFCache");
    ok(
      !switchedBack() && !switchBackStopped(),
      "frame process switch is still pending"
    );

    // Process A only responds once the busy pagehide handler is done. It
    // should not crash when the pending switch resumes while top is in bfcache.
    info("Waiting for process A to finish unloading old frame");
    await SpecialPowers.spawn(keeperFrameBC, [], () => {});

    // The page should not be restored from BFCache, as the frame's navigation
    // was aborted and would be lost.
    await TestUtils.waitForCondition(
      () => oldTop.isDiscarded,
      "page was evicted from BFCache"
    );
    let pageShown = BrowserTestUtils.waitForContentEvent(
      browser,
      "pageshow",
      true,
      event => !event.target.defaultView.browsingContext.parent
    );
    browser.goBack();
    await pageShown;
    is(
      await SpecialPowers.spawn(
        browser,
        [],
        () => content.wrappedJSObject.persisted
      ),
      false,
      "page was reloaded instead of restored from BFCache"
    );
  });
});
