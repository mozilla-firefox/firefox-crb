/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function ensureConditionHolds_resolves_after_duration() {
  let start = ChromeUtils.now();
  let calls = 0;
  await TestUtils.ensureConditionHolds(() => ++calls, "stays true", 300);
  Assert.greaterOrEqual(ChromeUtils.now() - start, 300, "Waited long enough");
  Assert.greater(calls, 1, "The condition is checked more than once");
});

add_task(async function ensureConditionHolds_rejects_when_condition_changes() {
  let calls = 0;
  await Assert.rejects(
    TestUtils.ensureConditionHolds(async () => ++calls < 2, "stays true"),
    /stays true - changed after/,
    "Rejects once the condition is false"
  );
  Assert.equal(calls, 2, "Stops checking after the condition is false");
});

add_task(async function promiseWithTimeout_settles_like_the_promise() {
  Assert.equal(
    await TestUtils.promiseWithTimeout(Promise.resolve("value"), "a value"),
    "value",
    "Resolves with the promise's value"
  );
  await Assert.rejects(
    TestUtils.promiseWithTimeout(
      Promise.reject(new Error("broken")),
      "a value"
    ),
    /broken/,
    "Rejects with the promise's error"
  );
});

add_task(async function promiseWithTimeout_rejects_after_timeout() {
  let start = ChromeUtils.now();
  await Assert.rejects(
    TestUtils.promiseWithTimeout(new Promise(() => {}), "Waiting for it", 200),
    /Waiting for it - timed out after 200ms/,
    "Rejects with the message"
  );
  // Timers can fire slightly early.
  Assert.greater(ChromeUtils.now() - start, 190, "Waited long enough");
});

add_task(async function work_in_content() {
  await BrowserTestUtils.withNewTab("https://example.com/", async browser => {
    await SpecialPowers.spawn(browser, [], async () => {
      await ContentTaskUtils.ensureConditionHolds(
        () => content.document.body,
        "has a body",
        100
      );
      await Assert.rejects(
        ContentTaskUtils.ensureConditionHolds(() => false, "never true"),
        /never true - changed after/,
        "ensureConditionHolds rejects in a content task"
      );
      Assert.equal(
        await ContentTaskUtils.promiseWithTimeout(
          Promise.resolve(content.location.href),
          "a URL"
        ),
        "https://example.com/",
        "promiseWithTimeout resolves in a content task"
      );
      await Assert.rejects(
        ContentTaskUtils.promiseWithTimeout(new Promise(() => {}), "it", 100),
        /it - timed out after 100ms/,
        "promiseWithTimeout rejects in a content task"
      );
    });
  });
});
