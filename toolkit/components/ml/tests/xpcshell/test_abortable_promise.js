/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { abortablePromise } = ChromeUtils.importESModule(
  "chrome://global/content/ml/Utils.sys.mjs"
);
const { TestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/TestUtils.sys.mjs"
);

add_task(async function test_no_promise_no_signal() {
  Assert.strictEqual(await abortablePromise(), undefined);
});

add_task(async function test_no_promise_signal_not_aborted() {
  const controller = new AbortController();
  Assert.strictEqual(
    await abortablePromise(undefined, controller.signal),
    undefined
  );
});

add_task(async function test_no_promise_already_aborted() {
  const controller = new AbortController();
  const reason = new Error("stop");
  controller.abort(reason);
  await Assert.rejects(
    abortablePromise(undefined, controller.signal),
    e => e === reason
  );
});

add_task(async function test_promise_no_signal_resolves() {
  Assert.equal(await abortablePromise(Promise.resolve(42)), 42);
});

add_task(async function test_promise_no_signal_rejects() {
  const error = new Error("boom");
  await Assert.rejects(
    abortablePromise(Promise.reject(error)),
    e => e === error
  );
});

add_task(async function test_promise_settles_before_abort() {
  const controller = new AbortController();
  Assert.equal(
    await abortablePromise(Promise.resolve("done"), controller.signal),
    "done"
  );
});

add_task(async function test_abort_wins_the_race() {
  const controller = new AbortController();
  const reason = new Error("gave up");
  const neverSettles = Promise.withResolvers().promise;
  const wait = abortablePromise(neverSettles, controller.signal);
  controller.abort(reason);
  await Assert.rejects(wait, e => e === reason);
});

add_task(async function test_already_aborted_rejects_without_racing() {
  const controller = new AbortController();
  const reason = new Error("already gone");
  controller.abort(reason);
  const neverSettles = Promise.withResolvers().promise;
  await Assert.rejects(
    abortablePromise(neverSettles, controller.signal),
    e => e === reason
  );
});

// The wrapped promise still rejects after losing the race: this must not
// surface as an unhandled rejection.
add_task(async function test_already_aborted_promise_rejection_is_caught() {
  const controller = new AbortController();
  controller.abort(new Error("already gone"));
  const lateRejection = Promise.reject(new Error("late failure"));
  await Assert.rejects(
    abortablePromise(lateRejection, controller.signal),
    /already gone/
  );
  await TestUtils.waitForTick();
});
