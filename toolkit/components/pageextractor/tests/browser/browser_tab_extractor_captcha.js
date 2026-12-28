/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// PageExtractor matches the test frame's URL through a hook;
// browser_captcha_urls.js checks real URLs.

const { setTestFrames } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/pageextractor/PageExtractorCaptcha.sys.mjs"
);

const TEST_DIR = getRootDirectory(gTestPath).replace(
  "chrome://mochitests/content",
  ""
);
const CAPTCHA_FRAME = `https://example.org${TEST_DIR}captcha_frame.html`;

add_setup(() => {
  setTestFrames([`${CAPTCHA_FRAME}*`]);
  registerCleanupFunction(() => setTestFrames(null));
});

/**
 * @param {string} text
 * @param {boolean} [withFrame] - Whether the page has a Turnstile frame.
 */
function openCaptchaPage(text, withFrame = true) {
  const { html } = MLTestUtils.serveHTMLInTab({ browser: gBrowser });
  return withFrame
    ? html`
        <p>${text}</p>
        <iframe src=${CAPTCHA_FRAME}></iframe>
      `
    : html`<p>${text}</p>`;
}

/**
 * A tab that is little more than a captcha widget is reported as blocked.
 */
add_task(async function test_tab_showing_captcha_is_blocked() {
  Services.fog.testResetFOG();
  const { getPageExtractor, cleanup } = await openCaptchaPage(
    "Verify you are human."
  );

  let flowId;
  try {
    await Assert.rejects(
      getPageExtractor().getText({ detectCaptcha: true }),
      error => {
        flowId = error.flowId;
        return (
          error.name === "BlockedError" &&
          error.blockReason === "captcha" &&
          error.captchaType === "cf-turnstile" &&
          error.captchaEvent === "shown"
        );
      },
      "The bot check's text in a tab is not mistaken for the page's content."
    );
  } finally {
    await cleanup();
  }

  const getText = findParentPhaseEvent("get-text");
  is(getText.extra.status, "blocked", "Telemetry records a block.");
  is(getText.extra.block_reason, "captcha", "Telemetry records why.");
  is(
    getText.extra.captcha_type,
    "cf-turnstile",
    "Telemetry names the captcha."
  );
  ok(flowId, "The block names a flow, so a caller can join the read's.");
  is(
    flowId,
    getText.extra.flow_id,
    "It is the flow the blocked read was recorded under."
  );
});

/**
 * A caller that doesn't ask for captcha detection gets the tab's text, so a
 * short form with a checkbox widget still reads.
 */
add_task(async function test_tab_captcha_read_without_detect_option() {
  const { getPageExtractor, cleanup } = await openCaptchaPage(
    "Verify you are human."
  );

  try {
    is(
      (await getPageExtractor().getText()).text,
      "Verify you are human.",
      "The page is read as is when the caller doesn't ask to detect captchas."
    );
  } finally {
    await cleanup();
  }
});

/**
 * A widget beside readable content in a tab doesn't block.
 */
add_task(async function test_tab_with_captcha_beside_content_is_read() {
  const text = "An article long enough to read. ".repeat(40).trim();
  const { getPageExtractor, cleanup } = await openCaptchaPage(text);

  try {
    is(
      (await getPageExtractor().getText({ detectCaptcha: true })).text,
      text,
      "The page's own content is extracted."
    );
  } finally {
    await cleanup();
  }
});

/**
 * A read that asked for little of a tab's text is short on any page, so its
 * length is not taken as a sign of a bot check.
 */
add_task(async function test_short_requested_tab_read_beside_captcha() {
  const { getPageExtractor, cleanup } = await openCaptchaPage(
    Array(40).fill("An article long enough to read.").join("</p><p>")
  );

  try {
    const { text } = await getPageExtractor().getText({
      detectCaptcha: true,
      sufficientLength: 100,
    });
    Assert.stringContains(
      text,
      "An article long enough to read.",
      "The start of the page is read."
    );
    Assert.less(text.length, 1000, "The read stops early.");
  } finally {
    await cleanup();
  }
});

/**
 * A short page without a captcha frame is read, not taken for a bot check.
 */
add_task(async function test_short_tab_without_captcha_frame_is_read() {
  const { getPageExtractor, cleanup } = await openCaptchaPage(
    "Welcome back.",
    false
  );

  try {
    is(
      (await getPageExtractor().getText({ detectCaptcha: true })).text,
      "Welcome back.",
      "A short page without a captcha frame is read."
    );
  } finally {
    await cleanup();
  }
});

/**
 * With captcha detection turned off, a tab showing a captcha is read as is.
 */
add_task(async function test_tab_captcha_ignored_when_disabled() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.ml.pageExtractor.captchaDetection.enabled", false]],
  });
  const { getPageExtractor, cleanup } = await openCaptchaPage(
    "Verify you are human."
  );

  try {
    is(
      (await getPageExtractor().getText({ detectCaptcha: true })).text,
      "Verify you are human.",
      "The page is read as is when captcha detection is disabled."
    );
  } finally {
    await cleanup();
    await SpecialPowers.popPrefEnv();
  }
});
