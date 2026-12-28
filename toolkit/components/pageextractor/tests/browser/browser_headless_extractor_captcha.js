/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// PageExtractor matches the test frame's URL through a hook;
// browser_captcha_urls.js checks real URLs.

const { PageExtractorParent } = ChromeUtils.importESModule(
  "resource://gre/actors/PageExtractorParent.sys.mjs"
);
const { ProfilerTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/ProfilerTestUtils.sys.mjs"
);
const { captchaUpdateFromMessage, setTestFrames, setTestScripts } =
  ChromeUtils.importESModule(
    "moz-src:///toolkit/components/pageextractor/PageExtractorCaptcha.sys.mjs"
  );

const TEST_DIR = getRootDirectory(gTestPath).replace(
  "chrome://mochitests/content",
  ""
);
const CAPTCHA_FRAME = `https://example.org${TEST_DIR}captcha_frame.html`;
const CAPTCHA_LOADER = `https://example.org${TEST_DIR}captcha_loader.js`;
const CAPTCHA_TOPIC = "captcha-detection-message";

add_setup(async () => {
  // Waits end when a test inserts the widget, not on a timer.
  await SpecialPowers.pushPrefEnv({
    set: [["browser.ml.pageExtractor.captchaWidgetWaitMs", 600000]],
  });
  setTestFrames([`${CAPTCHA_FRAME}*`]);
  setTestScripts([`${CAPTCHA_LOADER}*`]);
  registerCleanupFunction(() => {
    setTestFrames(null);
    setTestScripts(null);
  });
});

/**
 * Serves a page with `text` and a Cloudflare Turnstile iframe.
 *
 * @param {string} text
 * @param {"fail"|"success"} [state] - The verdict; omitted, it only loads.
 */
function serveCaptchaPage(text, state) {
  const { html } = MLTestUtils.serveHTML();
  const frameUrl = state ? `${CAPTCHA_FRAME}?state=${state}` : CAPTCHA_FRAME;
  return html`
    <p>${text}</p>
    <iframe src=${frameUrl} onload="this.dataset.loaded = 'true'"></iframe>
  `;
}

/**
 * Resolves once CaptchaDetection reports `event` for a captcha in any page.
 *
 * @param {string} event
 */
function captchaUpdate(event) {
  return TestUtils.topicObserved(
    CAPTCHA_TOPIC,
    (_subject, data) =>
      captchaUpdateFromMessage(JSON.parse(data))?.event === event
  );
}

/**
 * Starts a read and runs `whileWaiting` once it waits on a captcha widget.
 *
 * @param {PageExtractorParent} pageExtractor
 * @param {TraceId} traceId
 * @param {() => Promise<void> | void} whileWaiting
 * @returns {Promise<object>}
 */
async function readWhileWaitingForWidget(pageExtractor, traceId, whileWaiting) {
  const waiting = TestUtils.topicObserved("page-extractor-captcha-wait");
  const read = pageExtractor.getText({}, traceId);
  await Promise.race([
    waiting,
    read.then(
      () => {
        throw new Error("getText() returned before the widget wait started.");
      },
      error => {
        throw new Error("getText() failed before the widget wait started.", {
          cause: error,
        });
      }
    ),
  ]);
  await whileWaiting();
  return read;
}

/**
 * Inserts the widget's frame, as a provider's script would.
 *
 * @param {object} pageExtractor
 * @param {"fail"|"success"} [state]
 */
function insertCaptchaFrame(pageExtractor, state) {
  const frameUrl = state ? `${CAPTCHA_FRAME}?state=${state}` : CAPTCHA_FRAME;
  return SpecialPowers.spawn(pageExtractor.browsingContext, [frameUrl], url => {
    const iframe = content.document.createElement("iframe");
    iframe.src = url;
    content.document.body.append(iframe);
  });
}

/**
 * Reads a page that replaces one on the same site whose captcha widget was
 * already reported.
 *
 * @param {(actor: PageExtractorParent, traceId: TraceId) => Promise<object>} callback
 */
async function readPageAfterCaptchaPage(callback) {
  const targetUrl = `https://example.com${TEST_DIR}redirect_target.html`;
  const shown = captchaUpdate("shown");
  const read = PageExtractorParent.getHeadlessExtractor({
    urlString: `https://example.com${TEST_DIR}captcha_redirect.html`,
    loadTimeoutMs: 600000,
    callback: (pageExtractor, traceId) => {
      is(
        pageExtractor.browsingContext.currentURI.spec,
        targetUrl,
        "The replacement is the page that is read."
      );
      return callback(pageExtractor, traceId);
    },
  });
  const redirect = async () => {
    const [browser] = await shown;
    await SpecialPowers.spawn(browser, [targetUrl], url => {
      content.location.replace(url);
    });
  };
  const [result] = await Promise.all([read, redirect()]);
  return result;
}

/**
 * A failed captcha blocks the read at once.
 */
add_task(async function test_failed_captcha_blocks_immediately() {
  Services.fog.testResetFOG();
  const { url, cleanup } = serveCaptchaPage("Verify you are human.", "fail");

  try {
    await Assert.rejects(
      PageExtractorParent.getHeadlessExtractor({
        urlString: url,
        // Never settles: only the captcha verdict can end this read.
        callback: () => new Promise(() => {}),
      }),
      error =>
        error.name === "BlockedError" &&
        error.blockReason === "captcha" &&
        error.captchaType === "cf-turnstile" &&
        error.captchaEvent === "failed",
      "The failed bot check is reported as a captcha block naming the provider."
    );
  } finally {
    await cleanup();
  }

  const headless = findParentPhaseEvent("headless-extractor");
  is(headless.extra.status, "blocked", "Telemetry records a block.");
  is(headless.extra.block_reason, "captcha", "Telemetry records why.");
  is(
    headless.extra.captcha_type,
    "cf-turnstile",
    "Telemetry names the captcha."
  );
  is(headless.extra.captcha_event, "failed", "Telemetry records the verdict.");

  const detected = findParentPhaseEvent("captcha-detected");
  ok(detected, "The moment the captcha appeared is recorded.");
  is(
    detected.extra.flow_id,
    headless.extra.flow_id,
    "The captcha-detected phase belongs to the same flow as the load."
  );

  is(
    Glean.captchaDetection.cloudflareTurnstileOc.testGetValue(),
    null,
    "A captcha in a hidden browser stays out of the user-facing captcha ping."
  );
});

/**
 * A page that is little more than a captcha widget is reported as blocked.
 */
add_task(async function test_short_page_with_captcha_is_blocked() {
  const { url, cleanup } = serveCaptchaPage("Checking your browser.");
  const shown = captchaUpdate("shown");

  try {
    await Assert.rejects(
      PageExtractorParent.getHeadlessExtractor({
        urlString: url,
        callback: async (pageExtractor, traceId) => {
          await shown;
          return pageExtractor.getText({}, traceId);
        },
      }),
      error =>
        error.name === "BlockedError" &&
        error.blockReason === "captcha" &&
        error.captchaEvent === "shown",
      "The bot check's text is not mistaken for the page's content."
    );
  } finally {
    await cleanup();
  }
});

/**
 * A passed bot check lets the page be read, however short.
 */
add_task(async function test_passed_captcha_does_not_block() {
  const { url, cleanup } = serveCaptchaPage(
    "Checking your browser.",
    "success"
  );
  const passed = captchaUpdate("passed");

  try {
    const result = await PageExtractorParent.getHeadlessExtractor({
      urlString: url,
      callback: async (pageExtractor, traceId) => {
        await passed;
        return pageExtractor.getText({}, traceId);
      },
    });
    is(
      result.text,
      "Checking your browser.",
      "A passed bot check is not reported as a block."
    );
  } finally {
    await cleanup();
  }
});

/**
 * A captcha reported on one page doesn't block the page that replaces it.
 */
add_task(async function test_captcha_on_replaced_page_does_not_block() {
  const result = await readPageAfterCaptchaPage((pageExtractor, traceId) =>
    pageExtractor.getText({}, traceId)
  );
  is(
    result.text,
    "This page was reached through a redirect.",
    "The replacement page is read."
  );
});

/**
 * A read that asked for little text is short on any page, so its length is
 * not taken as a sign of a bot check.
 */
add_task(async function test_short_requested_read_beside_captcha() {
  const { url, cleanup } = serveCaptchaPage(
    Array(40).fill("An article long enough to read.").join("</p><p>")
  );
  const shown = captchaUpdate("shown");

  try {
    const result = await PageExtractorParent.getHeadlessExtractor({
      urlString: url,
      callback: async (pageExtractor, traceId) => {
        await shown;
        return pageExtractor.getText({ sufficientLength: 100 }, traceId);
      },
    });
    Assert.stringContains(
      result.text,
      "An article long enough to read.",
      "The start of the page is read."
    );
    Assert.less(result.text.length, 1000, "The read stops early.");
  } finally {
    await cleanup();
  }
});

/**
 * A read failing beside a widget that only loaded keeps its own error.
 */
add_task(async function test_failure_beside_shown_captcha_is_not_a_block() {
  const { url, cleanup } = serveCaptchaPage("Checking your browser.");
  const shown = captchaUpdate("shown");

  try {
    await Assert.rejects(
      PageExtractorParent.getHeadlessExtractor({
        urlString: url,
        callback: async () => {
          await shown;
          throw new DOMException("The read stalled.", "TimeoutError");
        },
      }),
      error => error.name === "TimeoutError" && !error.blockReason,
      "The failure is reported as itself, not blamed on the captcha."
    );
  } finally {
    await cleanup();
  }
});

/**
 * A read waits for a widget whose script the page requested.
 */
add_task(async function test_read_waits_for_requested_captcha_widget() {
  Services.fog.testResetFOG();
  const { html } = MLTestUtils.serveHTML();
  const { url, cleanup } = html`
    <p>Checking your browser.</p>
    <script src=${CAPTCHA_LOADER}></script>
  `;

  try {
    await Assert.rejects(
      PageExtractorParent.getHeadlessExtractor({
        urlString: url,
        callback: (pageExtractor, traceId) =>
          readWhileWaitingForWidget(pageExtractor, traceId, () =>
            insertCaptchaFrame(pageExtractor)
          ),
      }),
      error =>
        error.name === "BlockedError" &&
        error.blockReason === "captcha" &&
        error.captchaEvent === "shown",
      "The read waits for the widget and sees the page is behind it."
    );
  } finally {
    await cleanup();
  }

  is(
    findParentPhaseEvent("captcha-wait")?.extra.status,
    "appeared",
    "Telemetry records that the wait ended on the widget showing up."
  );
});

/**
 * A long page is read without waiting for a widget whose script it requested.
 */
add_task(async function test_long_page_does_not_wait_for_widget() {
  Services.fog.testResetFOG();
  const text = "An article beside a comment form. ".repeat(50).trim();
  const { html } = MLTestUtils.serveHTML();
  const { url, cleanup } = html`
    <p>${text}</p>
    <script src=${CAPTCHA_LOADER}></script>
  `;

  try {
    const result = await PageExtractorParent.getHeadlessExtractor({
      urlString: url,
      callback: (pageExtractor, traceId) => pageExtractor.getText({}, traceId),
    });
    is(result.text, text, "The page is read.");
  } finally {
    await cleanup();
  }

  is(
    findParentPhaseEvent("captcha-script")?.extra.status,
    "requested",
    "The page did request the widget's script."
  );
  Assert.strictEqual(
    findParentPhaseEvent("captcha-wait"),
    undefined,
    "The read did not wait."
  );
});

/**
 * A read that asked for little text doesn't wait for a widget either.
 */
add_task(async function test_short_requested_read_does_not_wait_for_widget() {
  Services.fog.testResetFOG();
  const { html } = MLTestUtils.serveHTML();
  const { url, cleanup } = html`
    <p>An article beside a comment form.</p>
    <p>${"More of the article. ".repeat(50)}</p>
    <script src=${CAPTCHA_LOADER}></script>
  `;

  try {
    const result = await PageExtractorParent.getHeadlessExtractor({
      urlString: url,
      callback: (pageExtractor, traceId) =>
        pageExtractor.getText({ sufficientLength: 10 }, traceId),
    });
    is(
      result.text,
      "An article beside a comment form.",
      "The start of the page is read."
    );
  } finally {
    await cleanup();
  }

  is(
    findParentPhaseEvent("captcha-script")?.extra.status,
    "requested",
    "The page did request the widget's script."
  );
  Assert.strictEqual(
    findParentPhaseEvent("captcha-wait"),
    undefined,
    "The read did not wait."
  );
});

/**
 * A page that replaces one with a captcha is watched afresh, so a read of it
 * waits for the widget whose script it requests itself.
 */
add_task(async function test_read_waits_for_widget_on_replacement_page() {
  await Assert.rejects(
    readPageAfterCaptchaPage(async (pageExtractor, traceId) => {
      await SpecialPowers.spawn(
        pageExtractor.browsingContext,
        [CAPTCHA_LOADER],
        async url => {
          const script = content.document.createElement("script");
          script.src = url;
          const loaded = ContentTaskUtils.waitForEvent(script, "load");
          content.document.body.append(script);
          await loaded;
        }
      );
      return readWhileWaitingForWidget(pageExtractor, traceId, () =>
        insertCaptchaFrame(pageExtractor)
      );
    }),
    error =>
      error.name === "BlockedError" &&
      error.blockReason === "captcha" &&
      error.captchaEvent === "shown",
    "The read waits for the replacement page's own widget."
  );
});

/**
 * A short read stops waiting for a widget that never appears and reads the
 * page as is.
 */
add_task(async function test_read_wait_for_captcha_widget_is_bounded() {
  Services.fog.testResetFOG();
  await SpecialPowers.pushPrefEnv({
    set: [["browser.ml.pageExtractor.captchaWidgetWaitMs", 0]],
  });
  const { html } = MLTestUtils.serveHTML();
  const { url, cleanup } = html`
    <p>Checking your browser.</p>
    <script src=${CAPTCHA_LOADER}></script>
  `;

  try {
    const result = await PageExtractorParent.getHeadlessExtractor({
      urlString: url,
      callback: (pageExtractor, traceId) => pageExtractor.getText({}, traceId),
    });
    is(
      result.text,
      "Checking your browser.",
      "The page is read once the wait for a widget runs out."
    );
  } finally {
    await cleanup();
    await SpecialPowers.popPrefEnv();
  }

  is(
    findParentPhaseEvent("captcha-wait")?.extra.status,
    "gave-up",
    "Telemetry records that the wait ran out."
  );
});

/**
 * A captcha frame counts by its URL even if its actor never reported in.
 */
add_task(async function test_captcha_frame_found_without_actor_report() {
  Services.fog.testResetFOG();
  await SpecialPowers.pushPrefEnv({
    set: [["captchadetection.actor.enabled", false]],
  });
  const { url, cleanup } = serveCaptchaPage("Checking your browser.");
  const updates = [];
  const observer = (_subject, _topic, data) => updates.push(data);
  Services.obs.addObserver(observer, CAPTCHA_TOPIC);

  try {
    await Assert.rejects(
      PageExtractorParent.getHeadlessExtractor({
        urlString: url,
        callback: async (pageExtractor, traceId) => {
          await SpecialPowers.spawn(
            pageExtractor.browsingContext,
            [],
            async () => {
              const frame = content.document.querySelector("iframe");
              if (frame.dataset.loaded !== "true") {
                await ContentTaskUtils.waitForEvent(frame, "load");
              }
            }
          );
          return pageExtractor.getText({}, traceId);
        },
      }),
      error =>
        error.name === "BlockedError" &&
        error.blockReason === "captcha" &&
        error.captchaType === "cf-turnstile" &&
        error.captchaEvent === "shown",
      "The captcha frame on the page is found when the page is read."
    );
  } finally {
    Services.obs.removeObserver(observer, CAPTCHA_TOPIC);
    await cleanup();
    await SpecialPowers.popPrefEnv();
  }
  Assert.deepEqual(
    updates,
    [],
    "No actor reported the captcha, so the frame's URL found it."
  );

  const headless = findParentPhaseEvent("headless-extractor");
  is(headless.extra.block_reason, "captcha", "Telemetry records why.");
  is(
    headless.extra.captcha_type,
    "cf-turnstile",
    "Telemetry names the captcha found only when the page was read."
  );
  is(
    headless.extra.captcha_event,
    "shown",
    "Telemetry records the captcha's state."
  );
  is(
    findParentPhaseEvent("captcha-detected").extra.detected_by,
    "frame-url",
    "Telemetry says the captcha was found by its frame's URL at read time."
  );
});

/**
 * A widget beside readable content, as on a comment form, doesn't block.
 */
add_task(async function test_captcha_beside_content_is_read() {
  Services.fog.testResetFOG();
  const text = "An article long enough to read. ".repeat(40).trim();
  const { url, cleanup } = serveCaptchaPage(text);
  const shown = captchaUpdate("shown");

  try {
    const result = await PageExtractorParent.getHeadlessExtractor({
      urlString: url,
      callback: async (pageExtractor, traceId) => {
        await shown;
        return pageExtractor.getText({}, traceId);
      },
    });
    is(result.text, text, "The page's own content is extracted.");
  } finally {
    await cleanup();
  }

  Assert.strictEqual(
    findParentPhaseEvent("captcha-wait"),
    undefined,
    "A page that requested no captcha script records no wait."
  );
  is(
    findParentPhaseEvent("headless-extractor").extra.captcha_type,
    "cf-turnstile",
    "A captcha beside readable content is still recorded on the load."
  );
});

/**
 * A Cloudflare challenge response blocks the read, on both fetch paths,
 * before its empty page can be read.
 */
add_task(async function test_cloudflare_challenge_response_is_blocked() {
  const url = `https://example.com${TEST_DIR}cf_challenge.sjs`;
  for (const anonymousFetch of [false, true]) {
    Services.fog.testResetFOG();
    const { signal } = new AbortController();
    await Assert.rejects(
      PageExtractorParent.getHeadlessExtractor({
        urlString: url,
        anonymousFetch,
        signal,
        callback: (pageExtractor, traceId) =>
          pageExtractor.getText({}, traceId),
      }),
      error =>
        error.name === "BlockedError" &&
        error.blockReason === "captcha" &&
        error.captchaType === "cf-turnstile" &&
        error.captchaEvent === "challenge",
      `The challenge page is reported as a Cloudflare block (anonymousFetch: ${anonymousFetch}).`
    );
    Assert.deepEqual(
      Services.els.getListenerInfoFor(signal),
      [],
      "The blocked read no longer listens to its caller's signal."
    );

    is(
      findParentPhaseEvent("headless-extractor").extra.status,
      "blocked",
      "Telemetry records a block."
    );
    ok(
      findParentPhaseEvent("captcha-detected"),
      "The moment the challenge was found is recorded."
    );
  }
});

/**
 * With captcha detection turned off, a captcha is not reported as a block.
 */
add_task(async function test_disabled_ignores_captcha() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.ml.pageExtractor.captchaDetection.enabled", false]],
  });
  const { url, cleanup } = serveCaptchaPage("Checking your browser.");
  const shown = captchaUpdate("shown");

  try {
    const result = await PageExtractorParent.getHeadlessExtractor({
      urlString: url,
      callback: async (pageExtractor, traceId) => {
        await shown;
        return pageExtractor.getText({}, traceId);
      },
    });
    is(
      result.text,
      "Checking your browser.",
      "The page is read as-is when captcha detection is disabled."
    );
  } finally {
    await cleanup();
    await SpecialPowers.popPrefEnv();
  }
});

/**
 * A profile shows the captcha on the same PageExtractor track as the load it
 * blocked.
 */
add_task(async function test_captcha_profiler_markers() {
  const { url, cleanup } = serveCaptchaPage("Verify you are human.", "fail");

  await ProfilerTestUtils.startProfilerForMarkerTests();
  let profile;
  try {
    await Assert.rejects(
      PageExtractorParent.getHeadlessExtractor({
        urlString: url,
        callback: () => new Promise(() => {}),
      }),
      error => error.name === "BlockedError",
      "The read is blocked."
    );
    profile = await ProfilerTestUtils.stopNowAndGetProfile();
  } finally {
    if (Services.profiler.IsActive()) {
      await Services.profiler.StopProfiler();
    }
    await cleanup();
  }

  const markers = ProfilerTestUtils.getPayloadsOfTypeFromAllThreads(
    profile,
    "PageExtractor"
  );
  const headless = markers.find(m => m.phase === "headless-extractor");
  is(headless.blockReason, "captcha", "The load marker says why it failed.");
  is(
    headless.outcome,
    "blocked by Cloudflare Turnstile (check failed)",
    "The load marker says in plain words who blocked it and how."
  );
  is(
    headless.color,
    "yellow",
    "A block is drawn as an outcome the caller handles, not an error."
  );
  is(
    headless.captchaType,
    "cf-turnstile",
    "The load marker names the captcha."
  );
  const detected = markers.find(m => m.phase === "captcha-detected");
  ok(detected, "A captcha-detected marker is recorded.");
  is(
    detected.traceId,
    headless.traceId,
    "The captcha-detected marker is drawn on the blocked load's track."
  );
  is(
    detected.outcome,
    "Cloudflare Turnstile (widget shown), found by its frame reporting in",
    "The captcha-detected marker names the captcha and what it did first."
  );
  is(detected.color, "blue", "A captcha showing up is not an error.");
});

/**
 * A top-level page at a widget's address, like a demo page, is read even
 * after CaptchaDetection reports it.
 */
add_task(async function test_page_at_widget_address_is_read() {
  const reported = TestUtils.topicObserved(CAPTCHA_TOPIC, (_subject, data) => {
    const message = JSON.parse(data);
    return message.name === "CaptchaHandler:Constructed" && message.topLevel;
  });
  const result = await PageExtractorParent.getHeadlessExtractor({
    urlString: CAPTCHA_FRAME,
    callback: async (pageExtractor, traceId) => {
      await reported;
      return pageExtractor.getText({}, traceId);
    },
  });
  is(result.text, "", "The page is read, not taken for a bot check.");
});

/**
 * A profile shows, on the read's track, how the bot check was found and
 * why the read was blocked.
 */
add_task(async function test_captcha_story_in_profile() {
  const { html } = MLTestUtils.serveHTML();
  const { url, cleanup } = html`
    <p>Checking your browser.</p>
    <script src=${CAPTCHA_LOADER}></script>
  `;

  await ProfilerTestUtils.startProfilerForMarkerTests();
  let profile;
  try {
    await Assert.rejects(
      PageExtractorParent.getHeadlessExtractor({
        urlString: url,
        callback: (pageExtractor, traceId) =>
          readWhileWaitingForWidget(pageExtractor, traceId, () =>
            insertCaptchaFrame(pageExtractor)
          ),
      }),
      error => error.name === "BlockedError",
      "The read is blocked."
    );
    profile = await ProfilerTestUtils.stopNowAndGetProfile();
  } finally {
    if (Services.profiler.IsActive()) {
      await Services.profiler.StopProfiler();
    }
    await cleanup();
  }

  const markers = ProfilerTestUtils.getPayloadsOfTypeFromAllThreads(
    profile,
    "PageExtractor"
  ).filter(m => m.process === "parent");
  const load = markers.find(m => m.phase === "headless-extractor");
  const onTrack = phase =>
    markers.find(m => m.phase === phase && m.traceId === load.traceId);

  const script = onTrack("captcha-script");
  is(
    script?.outcome,
    "Cloudflare Turnstile",
    "The first sign of the bot check is the page requesting its script."
  );
  is(
    onTrack("captcha-wait")?.outcome,
    "it appeared",
    "The read waits for the widget, which appears."
  );
  is(
    onTrack("captcha-detected")?.detectedBy,
    "frame-report",
    "The widget is found by its frame reporting in."
  );
  is(
    onTrack("get-text")?.outcome,
    `blocked by Cloudflare Turnstile (widget shown), only ${"Checking your browser.".length} characters on the page`,
    "The read says the page was only the bot check."
  );
  is(
    load.outcome,
    "blocked by Cloudflare Turnstile (widget shown)",
    "The load says who blocked it."
  );
  ok(
    [script, onTrack("captcha-wait"), onTrack("captcha-detected")].every(
      m => m.color === "blue"
    ),
    "Finding the bot check is not an error."
  );
});
