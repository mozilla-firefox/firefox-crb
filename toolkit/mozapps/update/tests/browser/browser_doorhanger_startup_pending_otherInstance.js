/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

async function setUpPendingUpdate() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [PREF_APP_UPDATE_DISABLEDFORTESTING, false],
      // The notification shouldn't wait for these.
      [PREF_APP_UPDATE_BADGEWAITTIME, 345600],
      [PREF_APP_UPDATE_PROMPTWAITTIME, 691200],
    ],
  });
  let patches = getLocalPatchString({ state: STATE_PENDING });
  let updates = getLocalUpdateString({ promptWaitTime: "691200" }, patches);
  writeUpdatesToXMLFile(getLocalUpdatesXMLString(updates), true);
  writeStatusFile(STATE_PENDING);
  await reloadUpdateManagerData();
  is(
    gAUS.currentState,
    Ci.nsIApplicationUpdateService.STATE_PENDING,
    "The update should be pending."
  );
}

add_task(async function pending_update_without_other_instance() {
  await setUpPendingUpdate();

  await UpdateListener.maybeShowPendingUpdateNotification();

  is(
    UpdateListener.timeouts.length,
    0,
    "No notification should be scheduled without another instance."
  );
  is(
    AppMenuNotifications.activeNotification,
    null,
    "No notification should be shown without another instance."
  );
});

add_task(async function pending_update_with_other_instance() {
  await setUpPendingUpdate();
  setOtherInstanceHandlingUpdates();

  let shown = BrowserTestUtils.waitForPopupEvent(
    PanelUI.notificationPanel,
    "shown"
  );
  await UpdateListener.maybeShowPendingUpdateNotification();
  await shown;

  is(
    AppMenuNotifications.activeNotification.id,
    "update-other-instance",
    "The other instance notification should be shown."
  );
});
