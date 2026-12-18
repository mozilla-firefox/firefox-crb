"use strict";

const { ToastNotification } = ChromeUtils.importESModule(
  "resource:///modules/asrouter/ToastNotification.sys.mjs"
);

let messageSandbox;

const TEST_TOAST_MESSAGE = {
  weight: 100,
  id: "TEST_TOAST_NOTIFICATION1",
  template: "toast_notification",
  content: {
    title: "Title",
    body: "Body",
    image_url: "chrome://browser/content/asrouter/assets/fox-with-profiles.svg",
    launch_url: "https://mozilla.org",
    requireInteraction: true,
    actions: [
      {
        action: "dismiss",
        title: "Dismiss",
        windowsSystemActivationType: true,
      },
      {
        action: "snooze",
        title: "Snooze",
        windowsSystemActivationType: true,
      },
      {
        action: "callback",
        title: "Callback",
      },
    ],
    tag: "test_toast_notification",
  },
  groups: ["panel-test-provider"],
  targeting: true,
  trigger: {
    id: "backgroundTask",
  },
  frequency: {
    lifetime: 3,
  },
  provider: "panel_local_testing",
};

add_setup(async function () {
  messageSandbox = sinon.createSandbox();
  registerCleanupFunction(() => {
    messageSandbox.restore();
  });
});

add_task(async function test_show_toast_notification_message() {
  let { cleanup, browser } = await openMessagePreviewTab();
  let aboutMessagePreviewActor = await getAboutMessagePreviewParent(browser);
  messageSandbox.spy(aboutMessagePreviewActor, "showMessage");

  // Ensure we don't fall back to a real implementation.
  const showAlertStub = sinon.stub();
  const AlertsServiceStub = sinon
    .stub(ToastNotification, "AlertsService")
    .value({
      showAlert: showAlertStub,
    });

  await SpecialPowers.spawn(browser, [TEST_TOAST_MESSAGE], message =>
    content.wrappedJSObject.MPShowMessage(JSON.stringify(message))
  );

  const { callCount } = aboutMessagePreviewActor.showMessage;
  Assert.greaterOrEqual(callCount, 1, "showMessage was called");

  await TestUtils.waitForCondition(
    () => showAlertStub.callCount,
    "AlertsService.showAlert is invoked"
  );

  // Test display.
  Assert.equal(
    showAlertStub.callCount,
    1,
    "AlertsService.showAlert is invoked once"
  );

  let [alert] = showAlertStub.firstCall.args;
  Assert.equal(alert.title, "Title", "Should match");
  Assert.equal(alert.text, "Body", "Should match");
  Assert.equal(alert.name, "test_toast_notification", "Should match");

  showAlertStub.reset();
  AlertsServiceStub.restore();
  messageSandbox.restore();
  await cleanup();
});
