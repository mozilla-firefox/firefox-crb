"use strict";

const BASE = "https://example.com/browser/dom/base/test/";
const TARGET = `${BASE}file_pageload_prefetch_target.sjs`;

function isRequestFor(subject, url, { prefetch }) {
  const channel = subject.QueryInterface(Ci.nsIHttpChannel);
  if (channel.URI.spec !== url) {
    return false;
  }
  let purpose = "";
  try {
    purpose = channel.getRequestHeader("Sec-Purpose");
  } catch (e) {}
  return purpose.startsWith("prefetch") == prefetch;
}

function contentEncodingOf(tab) {
  return SpecialPowers.spawn(tab.linkedBrowser, [], () =>
    content.docShell.currentDocumentChannel
      .QueryInterface(Ci.nsIHttpChannel)
      .getResponseHeader("Content-Encoding")
  );
}

// Navigates to a prefetched target whose server holds back the end of the
// body, and calls aCheck once the target has started rendering. release()
// lets the body end.
async function navigateDuringBody(
  name,
  {
    noStore = false,
    contentLength = false,
    abort = false,
    bigEnd = false,
    gzip = false,
    encoding = "",
    redirect = false,
    redirectElsewhere = false,
    navigateBeforeHead = false,
    loadFlags = 0,
    beforeNavigate = null,
    title = "prefetch target",
  },
  aCheck
) {
  const token = `${name}-${Date.now()}`;
  const target =
    `${TARGET}?v=${token}&held=1` +
    (noStore ? "&nostore=1" : "") +
    (contentLength ? "&length=1" : "") +
    (abort ? "&abort=1" : "") +
    (bigEnd ? "&bigend=1" : "") +
    (gzip ? "&gzip=1" : "") +
    (encoding ? `&encoding=${encoding}` : "");
  const other = `${TARGET}?v=${token}-other`;
  let navigated = target;
  if (redirect) {
    navigated = `${TARGET}?redirectto=${encodeURIComponent(target)}&r=${token}`;
  } else if (redirectElsewhere) {
    navigated =
      `${TARGET}?redirectonce=${encodeURIComponent(target)}` +
      `&then=${encodeURIComponent(other)}&r=${token}`;
  }
  const source = `${BASE}file_pageload_prefetch_source.html?target=${encodeURIComponent(navigated)}`;
  const release = () => fetch(`${TARGET}?release=${token}`);

  const headArrived = TestUtils.topicObserved(
    "http-on-examine-response",
    subject => isRequestFor(subject, target, { prefetch: true })
  );

  const tab = await BrowserTestUtils.openNewForegroundTab({
    gBrowser,
    url: source,
    waitForLoad: true,
  });
  try {
    if (navigateBeforeHead) {
      // Wait for a round trip to the content process; the parent process has
      // the prefetch record by the time it returns.
      await SpecialPowers.spawn(
        tab.linkedBrowser,
        [],
        () => new Promise(resolve => content.setTimeout(resolve, 0))
      );
    } else {
      await headArrived;
    }

    await beforeNavigate?.({ tab, target, release });

    // The title is in the first part of the body, which is sent with the
    // headers. It can only appear before release() is called if the
    // navigation is not waiting for the end of the body.
    const titled = BrowserTestUtils.waitForEvent(
      tab.linkedBrowser,
      "pagetitlechanged",
      false,
      () => tab.linkedBrowser.contentTitle == title
    );
    if (loadFlags) {
      tab.linkedBrowser.loadURI(Services.io.newURI(navigated), {
        triggeringPrincipal:
          Services.scriptSecurityManager.getSystemPrincipal(),
        loadFlags,
      });
    } else {
      BrowserTestUtils.startLoadingURIString(tab.linkedBrowser, navigated);
    }
    await titled;
    Assert.ok(true, "The navigation rendered while the body was still held.");

    await aCheck({ tab, target, other, token, release, headArrived });
  } finally {
    await release();
    if (tab.isConnected) {
      await BrowserTestUtils.removeTab(tab);
    }
  }
}

// Checks that the navigation loads the whole body, and that it was served by
// the prefetch. With aServedByPrefetch false, checks instead that the
// navigation fetched the target itself.
async function checkLoaded(
  { tab, target, token, release },
  aServedByPrefetch = true
) {
  const loaded = BrowserTestUtils.browserLoaded(
    tab.linkedBrowser,
    false,
    target
  );
  await release();
  await loaded;
  const { complete, hits, deliveryType } = await SpecialPowers.spawn(
    tab.linkedBrowser,
    [`${TARGET}?count=${token}`],
    async countURL => ({
      complete: !!content.document.getElementById("end"),
      hits: await (await content.fetch(countURL)).text(),
      deliveryType:
        content.performance.getEntriesByType("navigation")[0].deliveryType,
    })
  );
  Assert.ok(complete, "The navigation received the whole body.");
  Assert.equal(
    hits,
    aServedByPrefetch ? "1" : "2",
    "The target was requested the expected number of times."
  );
  Assert.equal(
    deliveryType,
    aServedByPrefetch ? "navigational-prefetch" : "",
    "The navigation's delivery type says whether the prefetch served it."
  );
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["dom.speculation_rules.enabled", true],
      ["dom.performance.deliverytype.enabled", true],
    ],
  });
});

add_task(async function test_navigation_after_head() {
  await navigateDuringBody("afterhead", {}, checkLoaded);
});

add_task(async function test_navigation_waiting_for_head() {
  await navigateDuringBody(
    "waiting",
    { navigateBeforeHead: true },
    checkLoaded
  );
});

add_task(async function test_no_store() {
  await navigateDuringBody("nostore", { noStore: true }, checkLoaded);
});

add_task(async function test_content_length() {
  await navigateDuringBody("length", { contentLength: true }, checkLoaded);
});

// The body cap must not cut off a response that a navigation is reading,
// including one that the navigation reaches through a redirect.
add_task(async function test_over_body_cap() {
  await SpecialPowers.pushPrefEnv({
    set: [["dom.speculation_rules.max_body_bytes", 50]],
  });
  try {
    await navigateDuringBody("overcap", {}, checkLoaded);
    await navigateDuringBody(
      "overcap-redirect",
      { redirect: true },
      checkLoaded
    );
  } finally {
    await SpecialPowers.popPrefEnv();
  }
});

// A response that declares a length over the body cap is never served from
// the prefetch; the navigation fetches the target itself.
add_task(async function test_declared_length_over_body_cap() {
  await SpecialPowers.pushPrefEnv({
    set: [["dom.speculation_rules.max_body_bytes", 50]],
  });
  try {
    await navigateDuringBody("overcap-length", { contentLength: true }, args =>
      checkLoaded(args, false)
    );
  } finally {
    await SpecialPowers.popPrefEnv();
  }
});

async function checkNavigationFails({ target, release }) {
  const stopped = TestUtils.topicObserved("http-on-stop-request", subject =>
    isRequestFor(subject, target, { prefetch: false })
  );
  await release();
  const [subject] = await stopped;
  Assert.equal(
    subject.QueryInterface(Ci.nsIRequest).status,
    Cr.NS_ERROR_NET_PARTIAL_TRANSFER,
    "The navigation does not pass off a truncated response as complete."
  );
}

add_task(async function test_prefetch_fails_mid_body() {
  await navigateDuringBody("abort", { abort: true }, checkNavigationFails);
});

add_task(async function test_close_tab_cancels_streaming_prefetch() {
  await navigateDuringBody("close-tab", {}, async ({ tab, target }) => {
    const stopped = TestUtils.topicObserved("http-on-stop-request", subject =>
      isRequestFor(subject, target, { prefetch: true })
    );
    await BrowserTestUtils.removeTab(tab);
    const [channel] = await stopped;
    Assert.ok(
      !Components.isSuccessCode(channel.QueryInterface(Ci.nsIRequest).status),
      "Closing the tab cancels the prefetch while the server still holds the body."
    );
  });
});

// The cache stops storing a response that outgrows its entry size limit. The
// navigation reads the prefetch's body stream, not the cache entry, so it
// still gets the whole response.
add_task(async function test_response_outgrows_cache_entry() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.cache.disk.max_entry_size", 1],
      ["browser.cache.memory.max_entry_size", 1],
    ],
  });
  try {
    await navigateDuringBody("toobig", { bigEnd: true }, checkLoaded);
    await navigateDuringBody(
      "toobig-nostore",
      { bigEnd: true, noStore: true },
      checkLoaded
    );
  } finally {
    await SpecialPowers.popPrefEnv();
  }
});

add_task(async function test_suspended_navigation_drains_full_pipe() {
  await SpecialPowers.pushPrefEnv({
    set: [["dom.speculation_rules.max_body_bytes", 50]],
  });
  try {
    let examined;
    await navigateDuringBody(
      "full-pipe",
      {
        bigEnd: true,
        beforeNavigate: ({ target }) => {
          examined = TestUtils.topicObserved(
            "http-on-examine-cached-response",
            subject => isRequestFor(subject, target, { prefetch: false })
          );
        },
      },
      async args => {
        const [prefetch] = await args.headArrived;
        const channel = prefetch.QueryInterface(Ci.nsIHttpChannel);
        const [navigation] = await examined;
        await checkLoaded({
          ...args,
          release: async () => {
            navigation.QueryInterface(Ci.nsIRequest).suspend();
            const received = channel.encodedBodySize;
            try {
              await args.release();
              // This body cap gives the pipe two 64 KiB segments.
              await TestUtils.waitForCondition(
                () => channel.encodedBodySize > received + 128 * 1024,
                "The producer has received more than the suspended navigation's pipe can hold."
              );
            } finally {
              navigation.resume();
            }
          },
        });
        Assert.ok(
          await SpecialPowers.spawn(
            args.tab.linkedBrowser,
            [],
            () =>
              content.document.getElementById("padding").textContent ===
              "0123456789abcdef".repeat(32768)
          ),
          "The navigation received every byte in order after resuming."
        );
      }
    );
  } finally {
    await SpecialPowers.popPrefEnv();
  }
});

// Reads, in the navigated document, how often the target of aToken was
// requested and the navigation's delivery type.
function readHitsAndDeliveryType(tab, aToken) {
  return SpecialPowers.spawn(
    tab.linkedBrowser,
    [`${TARGET}?count=${aToken}`],
    async countURL => ({
      hits: await (await content.fetch(countURL)).text(),
      deliveryType:
        content.performance.getEntriesByType("navigation")[0].deliveryType,
    })
  );
}

// A cache-bypassing load wants a new response, so it is not served from the
// prefetch.
add_task(async function test_cache_bypassing_load() {
  await navigateDuringBody(
    "bypass",
    { loadFlags: Ci.nsIWebNavigation.LOAD_FLAGS_BYPASS_CACHE },
    args => checkLoaded(args, false)
  );
});

// The navigation replays the prefetch's redirects, from the cache if it can.
// Here it has to request the redirect again, which leads somewhere else: it
// gets that URL's response and not the prefetched one.
add_task(async function test_redirect_leads_elsewhere() {
  await navigateDuringBody(
    "elsewhere",
    { redirectElsewhere: true, beforeNavigate: () => Services.cache2.clear() },
    async ({ tab, other, token }) => {
      await TestUtils.waitForCondition(
        () => tab.linkedBrowser.currentURI.spec == other,
        "The navigation ends at the URL it was redirected to."
      );
      const { hits, deliveryType } = await readHitsAndDeliveryType(
        tab,
        `${token}-other`
      );
      Assert.equal(hits, "1", "The navigation fetched that URL itself.");
      Assert.equal(deliveryType, "", "The prefetch did not serve it.");
    }
  );
});

// Registers the test's service worker, in aMode "" or "?passthrough", for the
// target and waits for it to control the scope.
function registerWorker(tab, aMode) {
  return SpecialPowers.spawn(
    tab.linkedBrowser,
    [`${BASE}file_prefetch_slow_body_sw.js${aMode}`, TARGET],
    async (script, scope) => {
      const registration = await content.navigator.serviceWorker.register(
        script,
        { scope }
      );
      const installing = registration.installing;
      if (installing && installing.state != "activated") {
        await new Promise(resolve => {
          installing.addEventListener("statechange", () => {
            if (installing.state == "activated") {
              resolve();
            }
          });
        });
      }
    }
  );
}

// A service worker that responds to the navigation takes precedence over a
// prefetch whose body is still arriving.
add_task(async function test_service_worker_takes_precedence() {
  try {
    await navigateDuringBody(
      "worker",
      {
        title: "from service worker",
        beforeNavigate: ({ tab }) => registerWorker(tab, ""),
      },
      async ({ tab, token }) => {
        const { hits, deliveryType } = await readHitsAndDeliveryType(
          tab,
          token
        );
        Assert.equal(hits, "1", "Only the prefetch requested the target.");
        Assert.equal(deliveryType, "", "The prefetch did not serve it.");
      }
    );
  } finally {
    await SpecialPowers.removeAllServiceWorkerData();
  }
});

// The same holds for a prefetch that has finished.
add_task(async function test_service_worker_after_finished_prefetch() {
  try {
    await navigateDuringBody(
      "worker-finished",
      {
        title: "from service worker",
        beforeNavigate: async ({ tab, target, release }) => {
          const finished = TestUtils.topicObserved(
            "http-on-stop-request",
            subject => isRequestFor(subject, target, { prefetch: true })
          );
          await release();
          await finished;
          await registerWorker(tab, "");
        },
      },
      async ({ tab, token }) => {
        const { hits, deliveryType } = await readHitsAndDeliveryType(
          tab,
          token
        );
        Assert.equal(hits, "1", "Only the prefetch requested the target.");
        Assert.equal(deliveryType, "", "The prefetch did not serve it.");
      }
    );
  } finally {
    await SpecialPowers.removeAllServiceWorkerData();
  }
});

// A service worker that gets the navigation and does not respond leaves it to
// the prefetch.
add_task(async function test_service_worker_does_not_respond() {
  try {
    await navigateDuringBody(
      "passthrough",
      { beforeNavigate: ({ tab }) => registerWorker(tab, "?passthrough") },
      checkLoaded
    );
  } finally {
    await SpecialPowers.removeAllServiceWorkerData();
  }
});

// The prefetch leaves the body encoded, and the navigation decodes it.
add_task(async function test_compressed_response() {
  await navigateDuringBody(
    "gzip",
    { gzip: true, contentLength: true },
    async args => {
      await checkLoaded(args);
      Assert.equal(await contentEncodingOf(args.tab), "gzip");
    }
  );
});

// Observers are told of the navigation's response, as they are for one served
// from the cache, and one that suspends the navigation there loses none of
// the body.
add_task(async function test_observers_examine_response() {
  let examined;
  await navigateDuringBody(
    "examined",
    {
      beforeNavigate: ({ target }) => {
        examined = TestUtils.topicObserved(
          "http-on-examine-cached-response",
          subject => {
            if (!isRequestFor(subject, target, { prefetch: false })) {
              return false;
            }
            const channel = subject.QueryInterface(Ci.nsIHttpChannel);
            channel.suspend();
            Services.tm.dispatchToMainThread(() => channel.resume());
            return true;
          }
        );
      },
    },
    async args => {
      const [subject] = await examined;
      Assert.equal(
        subject.QueryInterface(Ci.nsIHttpChannel).responseStatus,
        200,
        "The observer was given the prefetch's response."
      );
      Assert.ok(
        subject.QueryInterface(Ci.nsIHttpChannelInternal).remoteAddress,
        "The navigation's channel knows where the response came from."
      );
      await checkLoaded(args);
    }
  );
});

// The navigation is told of an encoding that it does not know, as it would
// be had it fetched the body itself.
add_task(async function test_unknown_content_encoding() {
  await navigateDuringBody(
    "unknown-encoding",
    { encoding: "x-unknown" },
    async args => {
      await checkLoaded(args);
      Assert.equal(await contentEncodingOf(args.tab), "x-unknown");
    }
  );
});

// A second navigation to the target, started after a first one has taken the
// prefetch's body stream, waits for the prefetch to finish and is then served
// from its cache entry.
add_task(async function test_second_navigation() {
  const token = `second-${Date.now()}`;
  const target = `${TARGET}?v=${token}&held=1`;
  const source = `${BASE}file_pageload_prefetch_source.html?target=${encodeURIComponent(target)}`;
  const release = () => fetch(`${TARGET}?release=${token}`);

  const headArrived = TestUtils.topicObserved(
    "http-on-examine-response",
    subject => isRequestFor(subject, target, { prefetch: true })
  );
  const tab = await BrowserTestUtils.openNewForegroundTab({
    gBrowser,
    url: source,
    waitForLoad: true,
  });
  try {
    await headArrived;

    // Hold the first navigation before it commits, while the source document
    // and its prefetch records are still current.
    const firstExamined = TestUtils.topicObserved(
      "http-on-examine-cached-response",
      subject => {
        if (!isRequestFor(subject, target, { prefetch: false })) {
          return false;
        }
        subject.QueryInterface(Ci.nsIRequest).suspend();
        return true;
      }
    );
    BrowserTestUtils.startLoadingURIString(tab.linkedBrowser, target);
    const [first] = await firstExamined;
    first.QueryInterface(Ci.nsIRequest);

    const loaded = BrowserTestUtils.browserLoaded(
      tab.linkedBrowser,
      false,
      target
    );
    BrowserTestUtils.startLoadingURIString(tab.linkedBrowser, target);
    await TestUtils.waitForCondition(
      () => !Components.isSuccessCode(first.status),
      "The second navigation cancels the first."
    );
    first.resume();
    // The second navigation has reached the parent process by the time a
    // round trip to the content process returns.
    await SpecialPowers.spawn(
      tab.linkedBrowser,
      [],
      () => new Promise(resolve => content.setTimeout(resolve, 0))
    );

    await release();
    await loaded;
    const { hits, deliveryType } = await readHitsAndDeliveryType(tab, token);
    Assert.equal(hits, "1", "Only the prefetch requested the target.");
    Assert.equal(
      deliveryType,
      "navigational-prefetch",
      "The prefetch served the second navigation."
    );
  } finally {
    await release();
    await BrowserTestUtils.removeTab(tab);
  }
});
