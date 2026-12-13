// META: title=AbortSignal.timeout on a fetch does not count time spent in BFCache
// META: timeout=long
// META: script=/common/dispatcher/dispatcher.js
// META: script=/common/utils.js
// META: script=/html/browsers/browsing-the-web/back-forward-cache/resources/rc-helper.js
// META: script=/html/browsers/browsing-the-web/remote-context-helper/resources/remote-context-helper.js

'use strict';

// AbortSignal.timeout() runs "steps after a timeout", which for a Window only
// counts time during which its document is fully active. The page is kept in
// BFCache for longer than the timeout, so the abort must be reported after
// pageshow, and only once the page has been active for the whole timeout.

const RESPONSE_URL =
  '/html/browsers/browsing-the-web/back-forward-cache/resources/delayed-response.py';
const TIMEOUT_MS = 5000;

promise_test(async t => {
  const uuid = token();
  t.add_cleanup(() => fetch(`${RESPONSE_URL}?uuid=${uuid}&release=1`));

  const rcHelper = new RemoteContextHelper();
  const rc1 = await rcHelper.addWindow(null, {features: 'noopener'});

  // The server sends the headers and half the body, then holds the rest
  // until released, which this test only does in cleanup.
  await rc1.executeScript(async (id, url, timeout) => {
    window.times = {};
    window.addEventListener('pagehide', e => {
      if (e.persisted) {
        times.pagehide = performance.now();
      }
    });
    window.addEventListener('pageshow', e => {
      if (e.persisted) {
        times.pageshow = performance.now();
      }
    });

    times.start = performance.now();
    const signal = AbortSignal.timeout(timeout);
    window.aborted = new Promise(resolve => {
      signal.onabort = () => resolve({at: performance.now(),
                                      reason: signal.reason.name});
    });
    const response = await fetch(`${url}?uuid=${id}`, {signal});
    window.bodyResult = response.text().then(() => 'resolved', () => 'rejected');
  }, [uuid, RESPONSE_URL, TIMEOUT_MS]);

  await prepareForBFCache(rc1);
  const rc2 = await rc1.navigateToNew();

  // Stay away well past the timeout. The server delays the response, so the
  // wait is not scaled by the harness timeout multiplier.
  await fetch(`/common/blank.html?pipe=trickle(d${TIMEOUT_MS * 2 / 1000})`)
    .then(r => r.text());

  await rc2.historyBack();
  await assertImplementsBFCacheOptional(rc1);

  const abort = await rc1.executeScript(() => window.aborted);
  const bodyResult = await rc1.executeScript(() => window.bodyResult);
  const times = await rc1.executeScript(() => window.times);

  assert_equals(abort.reason, 'TimeoutError', 'The abort reason');
  assert_equals(bodyResult, 'rejected', 'The body read should be aborted');
  assert_not_equals(times.pagehide, undefined, 'pagehide should have fired');
  assert_greater_than(abort.at, times.pageshow,
    'The abort should happen after pageshow');
  const activeTime =
    (times.pagehide - times.start) + (abort.at - times.pageshow);
  assert_greater_than_equal(Math.ceil(activeTime), TIMEOUT_MS,
    'The page should have been active for the whole timeout');
}, 'AbortSignal.timeout on a fetch does not count time spent in BFCache');
