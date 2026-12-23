/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  WidgetFrameFocusFeed:
    "resource://newtab/lib/Widgets/WidgetFrameFocusFeed.sys.mjs",
  actionCreators: "resource://newtab/common/Actions.mjs",
  actionTypes: "resource://newtab/common/Actions.mjs",
  TestUtils: "resource://testing-common/TestUtils.sys.mjs",
  sinon: "resource://testing-common/Sinon.sys.mjs",
});

function fakeWindowGlobal(sendQuery = sinon.stub().resolves()) {
  const actor = { sendQuery };
  return { getActor: sinon.stub().returns(actor), actor };
}

function fakeBrowser(children) {
  return { browsingContext: { children } };
}

function initFeed() {
  const feed = new WidgetFrameFocusFeed();
  feed.store = { dispatch: sinon.spy() };
  return feed;
}

function arm(feed, browser, key = "k1", fromTarget = "port1") {
  feed.onAction({
    type: actionTypes.WIDGETS_FRAME_ARM,
    data: { key },
    meta: { fromTarget },
    _target: { browser },
  });
}

add_task(async function test_arm_queries_the_named_child_and_replies() {
  const other = fakeWindowGlobal();
  const target = fakeWindowGlobal();
  const browser = fakeBrowser([
    { name: "k2", currentWindowGlobal: other },
    { name: "k1", currentWindowGlobal: target },
  ]);
  const feed = initFeed();

  arm(feed, browser);
  await TestUtils.waitForTick();

  Assert.ok(other.actor.sendQuery.notCalled, "Other child is not queried");
  Assert.ok(
    target.getActor.calledOnceWith("NewTabWidgetFrame"),
    "Gets the NewTabWidgetFrame actor"
  );
  Assert.ok(target.actor.sendQuery.calledOnceWith("Arm"), "Sends Arm");
  Assert.ok(feed.store.dispatch.calledOnce, "Dispatches once");
  Assert.deepEqual(
    feed.store.dispatch.firstCall.args[0],
    actionCreators.OnlyToOneContent(
      { type: actionTypes.WIDGETS_FRAME_FOCUSED, data: { key: "k1" } },
      "port1"
    ),
    "Replies to the sending port only"
  );
});

add_task(async function test_arms_each_window_global_once() {
  const first = fakeWindowGlobal(sinon.stub().returns(new Promise(() => {})));
  const child = { name: "k1", currentWindowGlobal: first };
  const browser = fakeBrowser([child]);
  const feed = initFeed();

  arm(feed, browser);
  arm(feed, browser);
  Assert.ok(first.actor.sendQuery.calledOnce, "Pending arm is not repeated");

  const second = fakeWindowGlobal(sinon.stub().returns(new Promise(() => {})));
  child.currentWindowGlobal = second;
  arm(feed, browser);
  Assert.ok(second.actor.sendQuery.calledOnce, "New window global is armed");
});

add_task(async function test_nothing_to_arm() {
  const throwing = { getActor: sinon.stub().throws(new Error("no actor")) };
  const feed = initFeed();

  arm(feed, fakeBrowser([]));
  arm(feed, fakeBrowser([{ name: "k1", currentWindowGlobal: null }]));
  arm(feed, fakeBrowser([{ name: "k1", currentWindowGlobal: throwing }]));
  await TestUtils.waitForTick();

  Assert.ok(throwing.getActor.calledOnce, "getActor was tried");
  Assert.ok(feed.store.dispatch.notCalled, "Nothing dispatched");
});

add_task(async function test_rejected_query_dispatches_nothing() {
  const wg = fakeWindowGlobal(sinon.stub().rejects(new Error("destroyed")));
  const feed = initFeed();

  arm(feed, fakeBrowser([{ name: "k1", currentWindowGlobal: wg }]));
  await TestUtils.waitForTick();

  Assert.ok(wg.actor.sendQuery.calledOnce, "Query sent");
  Assert.ok(feed.store.dispatch.notCalled, "Nothing dispatched");
});
