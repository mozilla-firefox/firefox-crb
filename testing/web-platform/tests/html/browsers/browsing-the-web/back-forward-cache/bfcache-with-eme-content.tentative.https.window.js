// META: title=BFCache works with EME (ClearKey) content
// META: timeout=long
// META: script=/common/dispatcher/dispatcher.js
// META: script=/common/utils.js
// META: script=/html/browsers/browsing-the-web/back-forward-cache/resources/rc-helper.js
// META: script=/html/browsers/browsing-the-web/remote-context-helper/resources/remote-context-helper.js

'use strict';

promise_test(async t => {
  const rcHelper = new RemoteContextHelper();
  const rc1 = await rcHelper.addWindow(null, {features: 'noopener'});

  await rc1.executeScript(async () => {
    const config = [{
      initDataTypes: ['keyids'],
      videoCapabilities: [{contentType: 'video/webm; codecs="vp8"'}]
    }];
    const access = await navigator.requestMediaKeySystemAccess(
        'org.w3.clearkey', config);
    const mediaKeys = await access.createMediaKeys();
    const video = document.createElement('video');
    await video.setMediaKeys(mediaKeys);
    document.body.appendChild(video);
  });

  await assertBFCacheEligibility(rc1, /*shouldRestoreFromBFCache=*/ true);
}, 'Page with ClearKey MediaKeys attached is eligible for BFCache');

promise_test(async t => {
  const rcHelper = new RemoteContextHelper();
  const rc1 = await rcHelper.addWindow(null, {features: 'noopener'});

  await rc1.executeScript(async () => {
    const config = [{
      initDataTypes: ['keyids'],
      videoCapabilities: [{contentType: 'video/webm; codecs="vp8"'}]
    }];
    const access = await navigator.requestMediaKeySystemAccess(
        'org.w3.clearkey', config);
    const mediaKeys = await access.createMediaKeys();

    const video = document.createElement('video');
    await video.setMediaKeys(mediaKeys);
    document.body.appendChild(video);

    const session = mediaKeys.createSession();
    const kid = new Uint8Array([
        0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37,
        0x38, 0x39, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35]);
    const initData = new TextEncoder().encode(JSON.stringify({
      kids: [btoa(String.fromCharCode(...kid))
                .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')]
    }));
    await session.generateRequest('keyids', initData);

    const key = new Uint8Array([
        0xeb, 0xdd, 0x62, 0xf1, 0x68, 0x14, 0xd2, 0x7b,
        0x68, 0xef, 0x12, 0x2a, 0xfc, 0xe4, 0xae, 0x3c]);
    function b64url(buf) {
      return btoa(String.fromCharCode(...buf))
          .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    const jwkSet = new TextEncoder().encode(JSON.stringify({
      keys: [{kty: 'oct', kid: b64url(kid), k: b64url(key)}],
      type: 'temporary'
    }));
    await session.update(jwkSet);

    window.__sessionId = session.sessionId;
  });

  await prepareForBFCache(rc1);
  const rc2 = await rc1.navigateToNew();
  await rc2.historyBack();
  await assertImplementsBFCacheOptional(rc1);

  const result = await rc1.executeScript(async () => {
    const video = document.querySelector('video');
    if (!video) return {error: 'no video element'};
    if (!video.mediaKeys) return {error: 'mediaKeys detached'};

    const session = video.mediaKeys.createSession();
    const kid = new Uint8Array([
        0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37,
        0x38, 0x39, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35]);
    const initData = new TextEncoder().encode(JSON.stringify({
      kids: [btoa(String.fromCharCode(...kid))
                .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')]
    }));
    await session.generateRequest('keyids', initData);
    return {
      hasMediaKeys: true,
      canCreateSession: true,
      newSessionId: session.sessionId,
      oldSessionId: window.__sessionId
    };
  });

  assert_true(result.hasMediaKeys, 'MediaKeys should still be attached');
  assert_true(result.canCreateSession,
      'Should be able to create a new session after restore');
  assert_not_equals(result.newSessionId, result.oldSessionId,
      'New session should have a different ID');
}, 'ClearKey CDM is functional after BFCache restore');
