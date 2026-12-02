/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const permissionError =
  "error: NotAllowedError: The request is not allowed " +
  "by the user agent or the platform in the current context.";

async function getScreenShareMediaSources() {
  let observerPromise = expectObserverCalled("getUserMedia:request");
  let promise = promisePopupNotificationShown("webRTC-shareDevices");
  // Non-privileged content requesting "screen" gets the combined window list.
  await promiseRequestDevice(false, true, null, "screen");
  await promise;
  await observerPromise;
  checkDeviceSelectors(["screen"]);

  let menulist = document.getElementById("webRTC-selectWindow-menulist");
  let mediaSources = [];
  for (let i = 0; i < menulist.itemCount; ++i) {
    let item = menulist.getItemAtIndex(i);
    if (item.mediaSource) {
      mediaSources.push(item.mediaSource);
    }
  }

  observerPromise = expectObserverCalled("getUserMedia:response:deny");
  await promiseMessage(permissionError, () => {
    activateSecondaryAction(kActionDeny);
  });
  await observerPromise;
  SitePermissions.removeFromPrincipal(null, "screen", gBrowser.selectedBrowser);
  return mediaSources;
}

var gTests = [
  {
    desc: "Tabs are not offered for screen sharing when tab sharing is disabled",
    async run() {
      await SpecialPowers.pushPrefEnv({
        set: [["media.getusermedia.browser.enabled", false]],
      });
      let mediaSources = await getScreenShareMediaSources();
      Assert.greater(mediaSources.length, 0, "screen sharing offers devices");
      ok(!mediaSources.includes("browser"), "tabs are not offered");
      await SpecialPowers.popPrefEnv();
    },
  },

  {
    desc: "Tabs are offered for screen sharing when tab sharing is enabled",
    async run() {
      await SpecialPowers.pushPrefEnv({
        set: [["media.getusermedia.browser.enabled", true]],
      });
      let mediaSources = await getScreenShareMediaSources();
      Assert.greater(mediaSources.length, 0, "screen sharing offers devices");
      ok(mediaSources.includes("browser"), "tabs are offered");
      await SpecialPowers.popPrefEnv();
    },
  },
];

add_task(async function test() {
  await runTests(gTests);
});
