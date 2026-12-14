// META: title=XHR completing in BFCache before its timeout elapses reports load after restore
// META: timeout=long
// META: script=/common/dispatcher/dispatcher.js
// META: script=/common/utils.js
// META: script=/html/browsers/browsing-the-web/back-forward-cache/resources/rc-helper.js
// META: script=/html/browsers/browsing-the-web/remote-context-helper/resources/remote-context-helper.js

'use strict';

const RESPONSE_URL =
  '/html/browsers/browsing-the-web/back-forward-cache/resources/delayed-response.py';
const BODY_SIZE = 65536;
// delayed-response.py polls for the release once a second, so the response
// completes well within this.
const TIMEOUT_AFTER_PAGEHIDE_MS = 3000;

promise_test(async t => {
  const uuid = token();
  t.add_cleanup(() => fetch(`${RESPONSE_URL}?uuid=${uuid}&release=1`));

  const rcHelper = new RemoteContextHelper();
  const rc1 = await rcHelper.addWindow(null, {features: 'noopener'});

  // The timeout is set from pagehide so that it can only elapse once the page
  // is in BFCache, after the response has completed.
  await rc1.executeScript((id, url, size, timeoutAfterPagehide) => {
    window.xhrEvents = [];
    window.pageHidden = false;
    window.pageShown = false;

    const xhr = new XMLHttpRequest();
    window.xhr = xhr;
    let sentAt;
    window.addEventListener('pagehide', e => {
      if (e.persisted) {
        window.pageHidden = true;
        xhr.timeout =
          Math.ceil(performance.now() - sentAt) + timeoutAfterPagehide;
      }
    });
    window.addEventListener('pageshow', e => {
      if (e.persisted) {
        window.pageShown = true;
      }
    });

    window.xhrDone = new Promise(resolve => {
      const record = e => {
        const phase = !window.pageHidden ? 'before-pagehide' :
                      !window.pageShown  ? 'in-bfcache' :
                                           'after-pageshow';
        window.xhrEvents.push({type: e.type, readyState: xhr.readyState, phase});
      };
      for (const type of ['readystatechange', 'load', 'error', 'abort',
                          'timeout']) {
        xhr.addEventListener(type, record);
      }
      xhr.addEventListener('loadend', e => {
        record(e);
        resolve();
      });
    });

    xhr.open('GET', `${url}?uuid=${id}&size=${size}`);
    xhr.send();
    sentAt = performance.now();
  }, [uuid, RESPONSE_URL, BODY_SIZE, TIMEOUT_AFTER_PAGEHIDE_MS]);

  await prepareForBFCache(rc1);
  const rc2 = await rc1.navigateToNew();

  await fetch(`${RESPONSE_URL}?uuid=${uuid}&release=1`);

  // Stay away well past the timeout. The server delays the response, so the
  // wait is not scaled by the harness timeout multiplier.
  await fetch(
    `/common/blank.html?pipe=trickle(d${TIMEOUT_AFTER_PAGEHIDE_MS * 2 / 1000})`)
    .then(r => r.text());

  await rc2.historyBack();
  await assertImplementsBFCacheOptional(rc1);

  await rc1.executeScript(() => window.xhrDone);
  const events = await rc1.executeScript(() => window.xhrEvents);

  const inBFCache = events.filter(e => e.phase === 'in-bfcache');
  assert_array_equals(inBFCache.map(e => e.type), [],
    'No XHR events should fire while the page is in BFCache');

  const afterPageshow =
    events.filter(e => e.phase === 'after-pageshow').map(e => e.type);
  for (const type of ['timeout', 'error', 'abort']) {
    assert_false(afterPageshow.includes(type),
      `No ${type} event should fire after pageshow`);
  }
  assert_array_equals(afterPageshow.slice(-2), ['load', 'loadend'],
    'The completed response should be reported after pageshow');

  const length = await rc1.executeScript(() => window.xhr.responseText.length);
  assert_equals(length, BODY_SIZE, 'Response length');
}, 'XHR that completes in BFCache before its timeout elapses reports load ' +
   'after restore');
