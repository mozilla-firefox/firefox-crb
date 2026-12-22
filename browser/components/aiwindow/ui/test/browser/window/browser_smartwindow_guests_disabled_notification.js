/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */
"use strict";

const { GuestsDisabledNotification } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/GuestsDisabledNotification.sys.mjs"
);

const PREF_AUTH_IMPL = "browser.smartwindow.auth.impl";
const PREF_REFUSAL = "browser.smartwindow.auth.guest.refusal";
const NOTIFICATION_VALUE = "smartwindow-guests-disabled";

function getNotification(win) {
  return win.gNotificationBox.getNotificationWithValue(NOTIFICATION_VALUE);
}

/**
 * Switches from guest to account sign-in, like a rejected guest token does.
 *
 * @param {?string} refusal The guest refusal recorded before the switch
 */
async function switchFromGuest(refusal) {
  // The impl only switches when it's next used, so getToken follows each pref.
  await SpecialPowers.pushPrefEnv({ set: [[PREF_AUTH_IMPL, "guest"]] });
  await AuthProvider.getToken();
  if (refusal) {
    Services.prefs.setStringPref(PREF_REFUSAL, refusal);
  }
  await SpecialPowers.pushPrefEnv({ set: [[PREF_AUTH_IMPL, "fxa"]] });
  await AuthProvider.getToken();
}

describe("guests disabled notification", () => {
  const page = useAIWindowPerTest();
  let sb;

  beforeEach(() => {
    sb = sinon.createSandbox();
  });

  afterEach(async () => {
    sb.restore();
    GuestsDisabledNotification.removeAll();
    Services.prefs.clearUserPref(PREF_REFUSAL);
    await SpecialPowers.popPrefEnv();
    await SpecialPowers.popPrefEnv();
  });

  it("shows in Smart Window windows when guest access is turned off", async () => {
    await switchFromGuest("guests_disabled");

    const notification = await TestUtils.waitForCondition(
      () => getNotification(page.win),
      "The infobar shows in the Smart Window window"
    );
    await TestUtils.waitForCondition(
      () => notification.getAttribute("heading"),
      "The infobar is localized"
    );
    Assert.equal(
      notification.ownerDocument.l10n.getAttributes(notification).id,
      "smartwindow-guests-disabled-notification"
    );
    Assert.ok(!getNotification(window), "No infobar in a classic window");
  });

  it("isn't shown when guests are switched away for another reason", async () => {
    await switchFromGuest(null);
    // Gives an infobar that shouldn't show the chance to.
    await new Promise(resolve => SimpleTest.executeSoon(resolve));

    Assert.ok(!getNotification(page.win), "No infobar");
  });

  it("starts the account sign-in and stays open", async () => {
    const promptMozillaAccountSignIn = sb
      .stub(AuthProvider, "promptMozillaAccountSignIn")
      .resolves(false);
    await switchFromGuest("guests_disabled");
    const notification = await TestUtils.waitForCondition(() =>
      getNotification(page.win)
    );

    notification.buttonContainer.querySelector(".notification-button").click();

    Assert.ok(
      promptMozillaAccountSignIn.calledOnceWith(
        page.win.gBrowser.selectedBrowser
      ),
      "The account sign-in starts"
    );
    Assert.ok(getNotification(page.win), "The infobar stays open");
  });

  it("goes away once Smart Window can be used again", async () => {
    await switchFromGuest("guests_disabled");
    await TestUtils.waitForCondition(() => getNotification(page.win));

    GuestsDisabledNotification.handleEvent(
      new CustomEvent("AccessService:StateChanged", {
        detail: { state: "ready" },
      })
    );

    await TestUtils.waitForCondition(
      () => !getNotification(page.win),
      "The infobar is removed"
    );
  });
});
