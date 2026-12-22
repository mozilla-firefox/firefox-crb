/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

// Notifications and persistent storage cannot be delegated this way.
it("denies cross-origin notification and storage requests", async () => {
  const html =
    '<iframe src="https://example.org/document-builder.sjs?html=Frame" ' +
    'allow="geolocation"></iframe>';
  const url = `https://example.net/document-builder.sjs?html=${encodeURIComponent(
    html
  )}`;
  await BrowserTestUtils.withNewTab(url, async browser => {
    const panel = PopupNotifications.panel;
    const { promise: unexpectedPrompt, reject } = Promise.withResolvers();
    const onPopupShowing = () => {
      reject(new Error("A third-party permission request opened a doorhanger"));
    };
    panel.addEventListener("popupshowing", onPopupShowing);
    try {
      const frame = browser.browsingContext.children[0];
      const decisions = SpecialPowers.spawn(frame, [], async () => {
        Assert.equal(content.location.origin, "https://example.org");

        // Supply user activation so the notification request tests frame policy.
        let notification;
        E10SUtils.wrapHandlingUserInput(content, true, () => {
          notification = content.Notification.requestPermission();
        });
        Assert.equal(await notification, "denied", "Notifications are denied");
        Assert.equal(
          content.Notification.permission,
          "denied",
          "The Notifications API reports a denied permission"
        );
        Assert.equal(
          await content.navigator.storage.persist(),
          false,
          "Persistent storage is denied"
        );
      });
      await Promise.race([decisions, unexpectedPrompt]);
      Assert.equal(panel.state, "closed", "No permission doorhanger opened");
    } finally {
      panel.removeEventListener("popupshowing", onPopupShowing);
    }
  });
});
