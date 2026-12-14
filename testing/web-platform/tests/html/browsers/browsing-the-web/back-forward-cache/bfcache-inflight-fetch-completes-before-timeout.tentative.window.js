// META: title=A fetch completing in BFCache is not aborted by AbortSignal.timeout
// META: timeout=long
// META: script=/common/dispatcher/dispatcher.js
// META: script=/common/utils.js
// META: script=/html/browsers/browsing-the-web/back-forward-cache/resources/rc-helper.js
// META: script=/html/browsers/browsing-the-web/remote-context-helper/resources/remote-context-helper.js

'use strict';

// The response completes while the page is in BFCache, and the page stays
// there for longer than the timeout. Time in BFCache does not count towards
// AbortSignal.timeout(), so the body must be read in full after restore.

const RESPONSE_URL =
  '/html/browsers/browsing-the-web/back-forward-cache/resources/delayed-response.py';
const BODY_SIZE = 65536;
const TIMEOUT_MS = 5000;

function makeExpectedBody(size) {
  const base = 'abcdefghijklmnopqrstuvwxyz';
  return base.repeat(Math.floor(size / base.length)) +
         base.slice(0, size % base.length);
}

promise_test(async t => {
  const uuid = token();
  t.add_cleanup(() => fetch(`${RESPONSE_URL}?uuid=${uuid}&release=1`));

  const rcHelper = new RemoteContextHelper();
  const rc1 = await rcHelper.addWindow(null, {features: 'noopener'});

  await rc1.executeScript(async (id, url, size, timeout) => {
    const response = await fetch(`${url}?uuid=${id}&size=${size}`,
                                 {signal: AbortSignal.timeout(timeout)});
    window.bodyResult = response.text().then(
      body => ({outcome: 'resolved', body}),
      e => ({outcome: 'rejected', name: e.name}));
  }, [uuid, RESPONSE_URL, BODY_SIZE, TIMEOUT_MS]);

  await prepareForBFCache(rc1);
  const rc2 = await rc1.navigateToNew();

  await fetch(`${RESPONSE_URL}?uuid=${uuid}&release=1`);

  // Stay away well past the timeout. The server delays the response, so the
  // wait is not scaled by the harness timeout multiplier.
  await fetch(`/common/blank.html?pipe=trickle(d${TIMEOUT_MS * 2 / 1000})`)
    .then(r => r.text());

  await rc2.historyBack();
  await assertImplementsBFCacheOptional(rc1);

  const result = await rc1.executeScript(() => window.bodyResult);
  assert_equals(result.outcome, 'resolved',
    `The body read should not be aborted (${result.name})`);
  assert_equals(result.body.length, BODY_SIZE, 'Response length');
  assert_equals(result.body, makeExpectedBody(BODY_SIZE), 'Response body');
}, 'A fetch that completes in BFCache is not aborted by AbortSignal.timeout ' +
   'after restore');
