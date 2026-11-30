/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Tests that the parent controller built for a message-path input, and the
// query contexts it receives, take their private-browsing state from the
// actor's browsing context, not from the child's messages.

const INSTANCE_ID = 2 ** 30;

async function forgeMessages(win, isPrivate) {
  let sandbox = sinon.createSandbox();
  let proto = UrlbarParentController.prototype;
  let setChild = sandbox.spy(proto, "setChild");
  let startQuery = sandbox.spy(proto, "startQuery");
  let actor = win.windowGlobalChild.getActor("Urlbar");

  actor.sendAsyncMessage("Init", {
    instanceId: INSTANCE_ID,
    sapName: "urlbar",
    isPrivate,
  });
  await TestUtils.waitForCondition(
    () => setChild.called,
    "Waiting for the parent to build a controller"
  );
  let controller = setChild.firstCall.thisValue;

  let queryContext = new UrlbarQueryContext({
    searchString: "test",
    allowAutofill: false,
    isPrivate,
    maxResults: 1,
    sapName: "urlbar",
  }).toWire();
  await actor.sendQuery("StartQuery", {
    instanceId: INSTANCE_ID,
    queryContext,
  });
  let context = startQuery.getCalls().find(c => c.thisValue == controller)
    .args[0];

  sandbox.restore();
  actor.sendAsyncMessage("Destroy", { instanceId: INSTANCE_ID });
  return { controller, context };
}

add_task(async function private_window_ignores_payload() {
  let win = await BrowserTestUtils.openNewBrowserWindow({ private: true });
  let { controller, context } = await forgeMessages(win, false);
  Assert.ok(
    controller.isPrivate,
    "The controller of a private window is private"
  );
  Assert.ok(context.isPrivate, "A query in a private window is private");
  Assert.equal(
    context.userContextId,
    UrlbarShared.PRIVATE_USER_CONTEXT_ID,
    "A query in a private window uses the private container id"
  );
  await BrowserTestUtils.closeWindow(win);
});

add_task(async function normal_window_ignores_payload() {
  let { controller, context } = await forgeMessages(window, true);
  Assert.ok(
    !controller.isPrivate,
    "The controller of a non-private window is not private"
  );
  Assert.ok(
    !context.isPrivate,
    "A query in a non-private window is not private"
  );
  Assert.ok(
    UrlbarShared.isNonPrivateUserContextId(context.userContextId),
    "A query in a non-private window uses a non-private container id"
  );
});
