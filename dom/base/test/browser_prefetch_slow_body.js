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

// Navigates to a prefetched target whose server holds back the end of the
// body, and calls aCheck({ tab, target, token, release }) once the target has
// started rendering. release() lets the body end.
async function navigateDuringBody(
  name,
  {
    noStore = false,
    contentLength = false,
    abort = false,
    bigEnd = false,
    redirect = false,
    navigateBeforeHead = false,
  },
  aCheck
) {
  const token = `${name}-${Date.now()}`;
  const target =
    `${TARGET}?v=${token}&held=1` +
    (noStore ? "&nostore=1" : "") +
    (contentLength ? "&length=1" : "") +
    (abort ? "&abort=1" : "") +
    (bigEnd ? "&bigend=1" : "");
  const navigated = redirect
    ? `${TARGET}?redirectto=${encodeURIComponent(target)}&r=${token}`
    : target;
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

    // The title is in the first part of the body, which is sent with the
    // headers. It can only appear before release() is called if the
    // navigation is not waiting for the end of the body.
    const titled = BrowserTestUtils.waitForEvent(
      tab.linkedBrowser,
      "pagetitlechanged",
      false,
      () => tab.linkedBrowser.contentTitle == "prefetch target"
    );
    BrowserTestUtils.startLoadingURIString(tab.linkedBrowser, navigated);
    await titled;
    Assert.ok(true, "The target rendered while its body was still held back.");

    await aCheck({ tab, target, token, release });
  } finally {
    await release();
    await BrowserTestUtils.removeTab(tab);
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

// The cache stops storing a response that outgrows its entry size limit,
// while the prefetch keeps downloading. The navigation, which reads from the
// cache, must fail and not show a truncated page as complete.
add_task(async function test_response_outgrows_cache_entry() {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.cache.disk.max_entry_size", 1],
      ["browser.cache.memory.max_entry_size", 1],
    ],
  });
  try {
    await navigateDuringBody("toobig", { bigEnd: true }, checkNavigationFails);
    await navigateDuringBody(
      "toobig-nostore",
      { bigEnd: true, noStore: true },
      checkNavigationFails
    );
  } finally {
    await SpecialPowers.popPrefEnv();
  }
});
