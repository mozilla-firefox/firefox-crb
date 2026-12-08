/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/* import-globals-from ../../../serviceworkers/test/browser_head.js */

// The push WebSocket must be able to authenticate to a proxy with credentials
// saved in the password manager (bug 2101865).

Services.scriptloader.loadSubScript(
  "chrome://mochitests/content/browser/dom/serviceworkers/test/browser_head.js",
  this
);

const { NodeWebSocketServer, NodeHTTPProxyServer } = ChromeUtils.importESModule(
  "resource://testing-common/NodeServer.sys.mjs"
);
const { PermissionTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/PermissionTestUtils.sys.mjs"
);

const TEST_ORIGIN = "https://example.com";
const REALM = "squid";

async function startPushServer() {
  let server = new NodeWebSocketServer();
  await server.start();
  registerCleanupFunction(() => server.stop());
  await server.registerMessageHandler((data, ws) => {
    let request = JSON.parse(data.toString());
    if (request.messageType == "hello") {
      ws.send(
        JSON.stringify({
          messageType: "hello",
          uaid: "8e1c93a9-139b-419c-b200-e715bb1e8ce8",
          status: 200,
          use_webpush: true,
        })
      );
    } else if (request.messageType == "register") {
      ws.send(
        JSON.stringify({
          messageType: "register",
          channelID: request.channelID,
          status: 200,
          pushEndpoint: "https://example.com/endpoint/proxied",
        })
      );
    } else if (request.messageType == "unregister") {
      ws.send(
        JSON.stringify({
          messageType: "unregister",
          channelID: request.channelID,
          status: 200,
        })
      );
    }
  });
  return server;
}

add_task(async function test_push_subscribe_through_authenticating_proxy() {
  let pushServer = await startPushServer();

  let proxy = new NodeHTTPProxyServer();
  await proxy.start(0, REALM);
  registerCleanupFunction(() => proxy.stop());
  proxy.registerFilter({ host: "localhost", port: pushServer.port() });

  let login = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(
    Ci.nsILoginInfo
  );
  login.init(
    `moz-proxy://localhost:${proxy.port()}`,
    null,
    REALM,
    "user",
    "pass",
    "",
    ""
  );
  await Services.logins.addLoginAsync(login);
  Services.obs.notifyObservers(null, "net:clear-active-logins");

  const swDesc = {
    origin: TEST_ORIGIN,
    scope: "push-proxy-auth",
    script: "push_message_handled_worker.js",
  };
  const scope = `${TEST_ORIGIN}/${DIR_PATH}/${swDesc.scope}`;

  registerCleanupFunction(async () => {
    await Services.logins.removeAllUserFacingLoginsAsync();
    Services.obs.notifyObservers(null, "net:clear-active-logins");
    PermissionTestUtils.remove(TEST_ORIGIN, "desktop-notification");
    await clear_qm_origin_group_via_clearData(TEST_ORIGIN);
  });

  await SpecialPowers.pushPrefEnv({
    set: [
      ["network.proxy.allow_hijacking_localhost", true],
      ["network.lna.enabled", false],
      ["signon.autologin.proxy", true],
      ["dom.push.enabled", true],
      ["dom.push.connection.enabled", true],
      ["dom.push.serverURL", `wss://localhost:${pushServer.port()}`],
      ["dom.push.userAgentID", ""],
    ],
  });

  PermissionTestUtils.add(
    TEST_ORIGIN,
    "desktop-notification",
    Services.perms.ALLOW_ACTION
  );

  await install_sw(swDesc);

  await BrowserTestUtils.withNewTab(
    `${TEST_ORIGIN}/${DIR_PATH}/empty.html`,
    async browser => {
      let result = await SpecialPowers.spawn(
        browser,
        [scope],
        async swScope => {
          // PushManager has to be created from the page's own realm.
          return content.wrappedJSObject.eval(`(async () => {
            let reg = await navigator.serviceWorker.getRegistration(
              ${JSON.stringify(swScope)}
            );
            try {
              let sub = await reg.pushManager.subscribe();
              let endpoint = sub.endpoint;
              await sub.unsubscribe();
              return endpoint;
            } catch (e) {
              return e.name + ": " + e.message;
            }
          })()`);
        }
      );
      is(
        result,
        "https://example.com/endpoint/proxied",
        "Push subscription succeeded through the authenticating proxy"
      );
    }
  );
});
