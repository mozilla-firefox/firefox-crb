// META: title=In-flight async script runs after BFCache restore
// META: timeout=long
// META: script=/common/dispatcher/dispatcher.js
// META: script=/common/utils.js
// META: script=/html/browsers/browsing-the-web/back-forward-cache/resources/rc-helper.js
// META: script=/html/browsers/browsing-the-web/remote-context-helper/resources/remote-context-helper.js

'use strict';

const SCRIPT_URL =
  '/html/browsers/browsing-the-web/back-forward-cache/resources/large-deferred-response.py';

// Starts an async script whose body the server holds until released.
// window.scriptRan resolves once the script has run, with true if it ran while
// the page was in BFCache, which must never happen.
async function startHeldScript(rc, uuid, doneUuid) {
  await rc.executeScript((url) => {
    window.pageHidden = false;
    addEventListener('pagehide', e => {
      if (e.persisted) {
        window.pageHidden = true;
      }
    });
    addEventListener('pageshow', e => {
      if (e.persisted) {
        window.pageHidden = false;
      }
    });
    window.scriptRan = new Promise((resolve, reject) => {
      window.delayedScriptRan = () => resolve(window.pageHidden);
      const script = document.createElement('script');
      script.src = url;
      script.async = true;
      script.onerror = () => reject(new Error('Script failed to load'));
      document.head.appendChild(script);
    });
  }, [`${SCRIPT_URL}?uuid=${uuid}&done=${doneUuid}&script=1`]);
}

function release(uuid, doneUuid) {
  return fetch(`${SCRIPT_URL}?uuid=${uuid}&done=${doneUuid}&release=1`)
      .then(r => r.text());
}

promise_test(async t => {
  const uuid = token();
  const doneUuid = token();
  const rcHelper = new RemoteContextHelper();
  const rc1 = await rcHelper.addWindow(null, {features: 'noopener'});
  await startHeldScript(rc1, uuid, doneUuid);

  await prepareForBFCache(rc1);
  const rc2 = await rc1.navigateToNew();
  // Resolves once the script body has been sent, i.e. while in BFCache.
  await release(uuid, doneUuid);
  await rc2.historyBack();
  await assertImplementsBFCacheOptional(rc1);

  assert_false(await rc1.executeScript(() => window.scriptRan),
    'Script must not run while the page is in BFCache');
}, 'Async script received while in BFCache runs after restore');

promise_test(async t => {
  const uuid = token();
  const doneUuid = token();
  const rcHelper = new RemoteContextHelper();
  const rc1 = await rcHelper.addWindow(null, {features: 'noopener'});
  await startHeldScript(rc1, uuid, doneUuid);

  await prepareForBFCache(rc1);
  const rc2 = await rc1.navigateToNew();
  await rc2.historyBack();
  await assertImplementsBFCacheOptional(rc1);
  await release(uuid, doneUuid);

  assert_false(await rc1.executeScript(() => window.scriptRan),
    'Script must not run while the page is in BFCache');
}, 'Async script in flight across BFCache runs after restore');
