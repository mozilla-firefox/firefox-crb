/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

const GEOLOCATION_PAGE =
  getRootDirectory(gTestPath).replace(
    "chrome://mochitests/content",
    "https://test1.example.org"
  ) + "empty.html";
const MOCK_POSITION = {
  latitude: 37.41857,
  longitude: -122.08769,
  accuracy: 42,
};
const PERMISSION_DENIED = 1;

add_setup(async function () {
  // Stop the provider's repeating timer before the harness checks for leaks.
  await SpecialPowers.pushPrefEnv({ set: [["geo.timeout", 4000]] });
});

async function answerGeolocationPrompt(
  browser,
  { allow, remember = false, userInput = true }
) {
  const panel = PopupNotifications.panel;
  const shown = BrowserTestUtils.waitForPopupEvent(panel, "shown");
  const result = SpecialPowers.spawn(browser, [userInput], hasUserInput => {
    return new Promise(resolve => {
      E10SUtils.wrapHandlingUserInput(content, hasUserInput, () => {
        content.navigator.geolocation.getCurrentPosition(
          ({ coords: { latitude, longitude, accuracy } }) =>
            resolve({ latitude, longitude, accuracy }),
          error => resolve({ error: error.code })
        );
      });
    });
  });
  await Promise.race([
    shown,
    result.then(() => {
      throw new Error("Geolocation completed before the prompt was shown");
    }),
  ]);

  const notification = panel.querySelector("#geolocation-notification");
  Assert.ok(
    notification && BrowserTestUtils.isVisible(notification),
    "The page's location request opens the geolocation doorhanger"
  );
  Assert.ok(
    BrowserTestUtils.isVisible(notification.checkbox),
    "The prompt offers to remember the decision"
  );
  Assert.ok(!notification.checkbox.checked, "Remember is off by default");
  if (remember) {
    notification.checkbox.click();
  }
  const hidden = BrowserTestUtils.waitForPopupEvent(panel, "hidden");
  EventUtils.synthesizeMouseAtCenter(
    allow ? notification.button : notification.secondaryButton,
    {}
  );
  await hidden;
  Assert.deepEqual(
    await result,
    allow ? MOCK_POSITION : { error: PERMISSION_DENIED },
    allow
      ? "The page receives the mock coordinates"
      : "The page is denied location"
  );
}

async function checkGeolocationDecision(allow) {
  // Each temporary decision belongs to its own tab.
  await BrowserTestUtils.withNewTab(GEOLOCATION_PAGE, browser =>
    answerGeolocationPrompt(browser, { allow })
  );
  await BrowserTestUtils.withNewTab(GEOLOCATION_PAGE, browser =>
    answerGeolocationPrompt(browser, { allow, remember: true })
  );
  await BrowserTestUtils.withNewTab(GEOLOCATION_PAGE, async browser => {
    const state = await queryPermissionInTab(browser, "geolocation");
    Assert.equal(
      state,
      allow ? "granted" : "denied",
      "A new tab on the same origin sees the remembered decision"
    );
    const icon = document.querySelector(
      allow
        ? "#permissions-granted-icon"
        : '.blocked-permission-icon[data-permission-id="geo"]'
    );
    Assert.ok(
      BrowserTestUtils.isVisible(icon),
      "The location bar shows the remembered permission"
    );
  });
}

describe("Geolocation permission decisions", () => {
  afterEach(() => {
    PermissionTestUtils.remove(GEOLOCATION_PAGE, "geo");
  });

  it("allows and remembers a geolocation grant", async () => {
    await checkGeolocationDecision(true);
  });

  it("blocks and remembers a geolocation denial", async () => {
    await checkGeolocationDecision(false);
  });

  it("prompts for location without user input", async () => {
    await BrowserTestUtils.withNewTab(GEOLOCATION_PAGE, async browser => {
      await answerGeolocationPrompt(browser, { allow: true, userInput: false });
      Assert.ok(
        BrowserTestUtils.isVisible(
          document.getElementById("permissions-granted-icon")
        ),
        "The location bar indicates that the site was granted permission"
      );
    });
  });
});
