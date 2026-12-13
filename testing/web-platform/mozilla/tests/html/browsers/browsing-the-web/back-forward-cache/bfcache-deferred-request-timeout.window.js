// META: title=BFCache evicts a page whose deferred request does not finish in time
// META: timeout=long
// META: script=/common/dispatcher/dispatcher.js
// META: script=/common/utils.js
// META: script=/html/browsers/browsing-the-web/back-forward-cache/resources/rc-helper.js
// META: script=/html/browsers/browsing-the-web/remote-context-helper/resources/remote-context-helper.js

'use strict';

// Keep in sync with docshell.shistory.bfcache.deferred_request_timeout_ms in
// the meta file.
const DEFERRED_REQUEST_TIMEOUT_MS = 4000;
const DELAYED_RESPONSE =
  '/html/browsers/browsing-the-web/back-forward-cache/resources/delayed-response.py';

function wait(t, ms) {
  return new Promise(resolve => t.step_timeout(resolve, ms));
}

async function startDelayedXHR(rc, uuid) {
  await rc.executeScript((url) => {
    window.xhrResult = new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', url);
      xhr.onload = () => resolve(xhr.responseText.length);
      xhr.onerror = () => reject(new Error('XHR failed'));
      xhr.onabort = () => reject(new Error('XHR aborted'));
      xhr.send();
    });
  }, [`${DELAYED_RESPONSE}?uuid=${uuid}&size=1024`]);
}

promise_test(async t => {
  const uuid = token();
  const rcHelper = new RemoteContextHelper();
  const rc1 = await rcHelper.addWindow(null, {features: 'noopener'});
  await startDelayedXHR(rc1, uuid);

  await prepareForBFCache(rc1);
  const rc2 = await rc1.navigateToNew();

  // Let the timeout pass while the request is still in flight.
  await wait(t, DEFERRED_REQUEST_TIMEOUT_MS + 2000);
  await fetch(`${DELAYED_RESPONSE}?uuid=${uuid}&release=1`);

  await rc2.historyBack();
  await assertNotRestoredFromBFCache(rc1);
}, 'Page is evicted from BFCache when a deferred request does not finish in time');

promise_test(async t => {
  const uuid = token();
  const rcHelper = new RemoteContextHelper();
  const rc1 = await rcHelper.addWindow(null, {features: 'noopener'});
  await startDelayedXHR(rc1, uuid);

  await prepareForBFCache(rc1);
  const rc2 = await rc1.navigateToNew();

  // delayed-response.py polls for the release once a second, well within the
  // timeout. Then let the timeout pass.
  await fetch(`${DELAYED_RESPONSE}?uuid=${uuid}&release=1`);
  await wait(t, DEFERRED_REQUEST_TIMEOUT_MS + 2000);

  await rc2.historyBack();
  await assertImplementsBFCacheOptional(rc1);
  assert_equals(await rc1.executeScript(() => window.xhrResult), 1024);
}, 'Page stays in BFCache when its deferred request finishes in time');
