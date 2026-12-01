/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  ExtensionWidgetsFeed:
    "resource://newtab/lib/Widgets/ExtensionWidgetsFeed.sys.mjs",
  TestUtils: "resource://testing-common/TestUtils.sys.mjs",
  WidgetManager: "moz-src:///toolkit/components/widgets/WidgetManager.sys.mjs",
  actionTypes: "resource://newtab/common/Actions.mjs",
  getWidgetOrder: "resource://newtab/common/WidgetsRegistry.mjs",
  sinon: "resource://testing-common/Sinon.sys.mjs",
});

const EXTENSION_ID = "fixture-widget@mozilla.org";
const OTHER_ID = "other-widget@mozilla.org";

const SRC = "moz-extension://11111111-2222-3333-4444-555555555555/widget.html";

function registerWidget(id, options = {}) {
  const widget = WidgetManager.register({
    id,
    src: SRC,
    name: "Tally",
    sizes: ["medium"],
    ...options,
  });
  if (options.generated) {
    // Widget instances are frozen, so add the date methods that WidgetManager
    // does not have yet to their prototype.
    const prototype = Object.getPrototypeOf(widget);
    for (const method of ["getInstallDate", "getUpdateDate"]) {
      if (!(method in prototype)) {
        Object.defineProperty(prototype, method, {
          configurable: true,
          writable: true,
          value: async () => null,
        });
        registerCleanupFunction(() => delete prototype[method]);
      }
    }
  }
  return widget;
}

function removeWidgets(...ids) {
  for (const id of ids) {
    WidgetManager.unregister(id);
    WidgetManager.cleanupPrefs(id);
  }
}

async function initFeed(order = "", otherValues = {}) {
  const feed = new ExtensionWidgetsFeed();
  const values = { "widgets.order": order, ...otherValues };
  feed.store = {
    dispatch: sinon.spy(action => {
      if (action.type === actionTypes.SET_PREF) {
        values[action.data.name] = action.data.value;
      }
    }),
    getState: () => ({ Prefs: { values } }),
  };
  await feed.onAction({ type: actionTypes.INIT });
  return feed;
}

function actionsOfType(feed, type) {
  return feed.store.dispatch.args
    .map(([action]) => action)
    .filter(action => action.type === type);
}

function waitForExtensionWidgets(feed) {
  const count = actionsOfType(
    feed,
    actionTypes.WIDGETS_EXTENSIONS_UPDATE
  ).length;
  return TestUtils.waitForCondition(
    () =>
      actionsOfType(feed, actionTypes.WIDGETS_EXTENSIONS_UPDATE).length > count,
    "Waiting for the next widget update"
  );
}

function lastExtensionWidgets(feed) {
  return actionsOfType(feed, actionTypes.WIDGETS_EXTENSIONS_UPDATE).at(-1).data;
}

function getOrder(feed) {
  return feed.store.getState().Prefs.values["widgets.order"];
}

add_setup(() => {
  WidgetManager.init();
});

add_task(async function test_init_and_unregister() {
  registerWidget(EXTENSION_ID);

  const feed = await initFeed();
  Assert.ok(
    actionsOfType(feed, actionTypes.WIDGETS_EXTENSIONS_UPDATE).every(
      action => action.meta.isStartup
    ),
    "INIT broadcasts are startup actions"
  );
  Assert.deepEqual(lastExtensionWidgets(feed), {
    [EXTENSION_ID]: {
      id: EXTENSION_ID,
      extensionID: EXTENSION_ID,
      src: SRC,
      name: "Tally",
      validSizes: ["medium"],
      enabled: false,
      size: "medium",
      telemetryName: EXTENSION_ID,
    },
  });

  const updated = waitForExtensionWidgets(feed);
  WidgetManager.unregister(EXTENSION_ID);
  await updated;
  Assert.deepEqual(
    lastExtensionWidgets(feed),
    {},
    "Unregistered widget removed"
  );
  feed.onAction({ type: actionTypes.UNINIT });
  removeWidgets(EXTENSION_ID);
});

add_task(async function test_publishes_every_widget() {
  const feed = await initFeed();

  let updated = waitForExtensionWidgets(feed);
  registerWidget(EXTENSION_ID);
  await updated;
  updated = waitForExtensionWidgets(feed);
  registerWidget(OTHER_ID);
  await updated;
  Assert.deepEqual(
    Object.keys(lastExtensionWidgets(feed)),
    [EXTENSION_ID, OTHER_ID],
    "Both widgets published"
  );

  feed.onAction({ type: actionTypes.UNINIT });
  removeWidgets(EXTENSION_ID, OTHER_ID);
});

add_task(async function test_generated_widget() {
  const widget = registerWidget(EXTENSION_ID, {
    generated: true,
    sizes: ["small", "medium"],
  });
  const prototype = Object.getPrototypeOf(widget);
  sinon.stub(prototype, "getInstallDate").resolves(null);
  sinon.stub(prototype, "getUpdateDate").resolves(null);
  const description = 'A "tally" with <markup> & a prompt';
  const originalDescription = Object.getOwnPropertyDescriptor(
    prototype,
    "description"
  );
  Object.defineProperty(prototype, "description", {
    configurable: true,
    value: description,
  });

  const feed = await initFeed();
  Assert.deepEqual(lastExtensionWidgets(feed), {
    [EXTENSION_ID]: {
      id: EXTENSION_ID,
      extensionID: EXTENSION_ID,
      src: SRC,
      name: "Tally",
      validSizes: ["small", "medium"],
      enabled: false,
      size: "small",
      telemetryName: "generated",
      generated: true,
      systemEnabledPref: "widgets.generated.enabled",
      description,
      installDate: null,
      updateDate: null,
    },
  });

  let updated = waitForExtensionWidgets(feed);
  widget.enabled = true;
  await updated;
  updated = waitForExtensionWidgets(feed);
  widget.size = "medium";
  await updated;
  const { enabled, size } = lastExtensionWidgets(feed)[EXTENSION_ID];
  Assert.ok(enabled, "Enabled state followed");
  Assert.equal(size, "medium", "Size followed");

  feed.onAction({ type: actionTypes.UNINIT });
  removeWidgets(EXTENSION_ID);
  sinon.restore();
  if (originalDescription) {
    Object.defineProperty(prototype, "description", originalDescription);
  } else {
    delete prototype.description;
  }
});

add_task(async function test_generated_widget_dates() {
  const widget = registerWidget(EXTENSION_ID, { generated: true });
  const prototype = Object.getPrototypeOf(widget);
  sinon.stub(prototype, "getInstallDate").resolves(1000);
  sinon.stub(prototype, "getUpdateDate").resolves(2000);

  const feed = await initFeed();
  const entry = lastExtensionWidgets(feed)[EXTENSION_ID];
  Assert.equal(entry.description, null, "Missing description is null");
  Assert.equal(entry.installDate, 1000, "Install date is milliseconds");
  Assert.equal(entry.updateDate, 2000, "Update date is milliseconds");

  feed.onAction({ type: actionTypes.UNINIT });
  removeWidgets(EXTENSION_ID);
  sinon.restore();
});

add_task(async function test_date_getter_rejects() {
  const widget = registerWidget(EXTENSION_ID, { generated: true });
  registerWidget(OTHER_ID, { generated: true });
  const prototype = Object.getPrototypeOf(widget);
  sinon.stub(prototype, "getInstallDate").callsFake(function () {
    return this.id === EXTENSION_ID
      ? Promise.reject(new Error("Install date unavailable"))
      : Promise.resolve(1000);
  });
  sinon.stub(prototype, "getUpdateDate").resolves(2000);

  const feed = await initFeed();
  const entries = lastExtensionWidgets(feed);
  Assert.equal(entries[EXTENSION_ID].installDate, null, "Rejection gives null");
  Assert.equal(
    entries[EXTENSION_ID].updateDate,
    2000,
    "Other date is published"
  );
  Assert.equal(
    entries[OTHER_ID].installDate,
    1000,
    "Other widget is published"
  );
  Assert.equal(
    entries[OTHER_ID].updateDate,
    2000,
    "Other widget has both dates"
  );

  feed.onAction({ type: actionTypes.UNINIT });
  removeWidgets(EXTENSION_ID, OTHER_ID);
  sinon.restore();
});

add_task(async function test_stale_publish_discarded() {
  const feed = await initFeed("lists");
  feed.onAction({ type: actionTypes.UNINIT });
  const widget = registerWidget(EXTENSION_ID, {
    generated: true,
    sizes: ["small", "medium"],
  });
  const prototype = Object.getPrototypeOf(widget);
  const firstDate = Promise.withResolvers();
  const installDate = sinon.stub(prototype, "getInstallDate").resolves(null);
  installDate.onFirstCall().returns(firstDate.promise);
  sinon.stub(prototype, "getUpdateDate").resolves(null);
  feed.store.dispatch.resetHistory();

  const firstPublish = feed.onAction({ type: actionTypes.INIT });
  const updated = waitForExtensionWidgets(feed);
  widget.enabled = true;
  await updated;
  Assert.ok(
    lastExtensionWidgets(feed)[EXTENSION_ID].enabled,
    "Newer publish has the changed data"
  );
  const broadcasts = actionsOfType(feed, actionTypes.WIDGETS_EXTENSIONS_UPDATE);
  Assert.equal(broadcasts.length, 1, "Only the newer publish broadcast");

  firstDate.resolve(1000);
  await firstPublish;
  Assert.deepEqual(
    actionsOfType(feed, actionTypes.WIDGETS_EXTENSIONS_UPDATE),
    broadcasts,
    "Late publish never overwrites the newer broadcast"
  );

  const deletedDate = Promise.withResolvers();
  installDate.returns(deletedDate.promise);
  widget.size = "medium";
  const removed = waitForExtensionWidgets(feed);
  removeWidgets(EXTENSION_ID);
  await removed;
  Assert.equal(getOrder(feed), "lists", "Deleted widget removed from order");
  feed.store.dispatch.resetHistory();
  deletedDate.resolve(2000);
  await TestUtils.waitForTick();
  Assert.deepEqual(
    actionsOfType(feed, actionTypes.WIDGETS_EXTENSIONS_UPDATE),
    [],
    "Deleted widget's pending publish is discarded"
  );
  Assert.deepEqual(
    actionsOfType(feed, actionTypes.SET_PREF),
    [],
    "Deleted widget is never re-added to the order"
  );

  feed.onAction({ type: actionTypes.UNINIT });
  sinon.restore();
});

add_task(async function test_startup_meta_survives_supersede() {
  const feed = await initFeed();
  feed.onAction({ type: actionTypes.UNINIT });
  const widget = registerWidget(EXTENSION_ID, { generated: true });
  const prototype = Object.getPrototypeOf(widget);
  const firstDate = Promise.withResolvers();
  const installDate = sinon.stub(prototype, "getInstallDate").resolves(null);
  installDate.onFirstCall().returns(firstDate.promise);
  sinon.stub(prototype, "getUpdateDate").resolves(null);
  feed.store.dispatch.resetHistory();

  const startup = feed.onAction({ type: actionTypes.INIT });
  let updated = waitForExtensionWidgets(feed);
  widget.enabled = true;
  await updated;
  const broadcasts = actionsOfType(feed, actionTypes.WIDGETS_EXTENSIONS_UPDATE);
  Assert.equal(broadcasts.length, 1, "Change supersedes pending INIT");
  Assert.ok(broadcasts[0].meta.isStartup, "Change retains startup metadata");

  firstDate.resolve(null);
  await startup;
  Assert.equal(
    actionsOfType(feed, actionTypes.WIDGETS_EXTENSIONS_UPDATE).length,
    1,
    "Superseded INIT never broadcasts"
  );
  updated = waitForExtensionWidgets(feed);
  widget.enabled = false;
  await updated;
  const nextBroadcast = actionsOfType(
    feed,
    actionTypes.WIDGETS_EXTENSIONS_UPDATE
  ).at(-1);
  Assert.ok(
    !nextBroadcast.meta.isStartup,
    "Startup metadata is cleared after the broadcast"
  );

  feed.onAction({ type: actionTypes.UNINIT });
  removeWidgets(EXTENSION_ID);
  sinon.restore();
});

add_task(async function test_two_widgets_added_before_publish_keep_order() {
  const widget = registerWidget(EXTENSION_ID, { generated: true });
  const prototype = Object.getPrototypeOf(widget);
  const dates = Promise.withResolvers();
  sinon.stub(prototype, "getInstallDate").returns(dates.promise);
  sinon.stub(prototype, "getUpdateDate").resolves(null);
  removeWidgets(EXTENSION_ID);
  const feed = await initFeed("lists,timer");

  const updated = waitForExtensionWidgets(feed);
  registerWidget(EXTENSION_ID, { generated: true });
  registerWidget(OTHER_ID, { generated: true });
  Assert.equal(
    getOrder(feed),
    `${OTHER_ID},${EXTENSION_ID},lists,timer`,
    "Newer widget is prepended while both publishes wait"
  );
  dates.resolve(null);
  await updated;
  Assert.equal(
    getOrder(feed),
    `${OTHER_ID},${EXTENSION_ID},lists,timer`,
    "Date resolution keeps the newest-first order"
  );
  Assert.deepEqual(
    Object.keys(lastExtensionWidgets(feed)),
    [EXTENSION_ID, OTHER_ID],
    "Newest publish includes both widgets"
  );

  feed.onAction({ type: actionTypes.UNINIT });
  removeWidgets(EXTENSION_ID, OTHER_ID);
  sinon.restore();
});

add_task(async function test_uninit_drops_pending_publish() {
  const feed = await initFeed("lists");
  feed.onAction({ type: actionTypes.UNINIT });
  const widget = registerWidget(EXTENSION_ID, { generated: true });
  const prototype = Object.getPrototypeOf(widget);
  const date = Promise.withResolvers();
  sinon.stub(prototype, "getInstallDate").returns(date.promise);
  sinon.stub(prototype, "getUpdateDate").resolves(null);

  const pending = feed.onAction({ type: actionTypes.INIT });
  feed.onAction({ type: actionTypes.UNINIT });
  feed.store.dispatch.resetHistory();
  date.resolve(1000);
  await pending;
  Assert.deepEqual(
    actionsOfType(feed, actionTypes.WIDGETS_EXTENSIONS_UPDATE),
    [],
    "Pending publish never broadcasts after UNINIT"
  );
  Assert.deepEqual(
    actionsOfType(feed, actionTypes.SET_PREF),
    [],
    "Pending publish never writes the order after UNINIT"
  );

  removeWidgets(EXTENSION_ID);
  sinon.restore();
});

add_task(async function test_new_widget_added_to_start_of_order() {
  const widget = registerWidget(EXTENSION_ID, { generated: true });
  const prototype = Object.getPrototypeOf(widget);
  sinon.stub(prototype, "getInstallDate").resolves(null);
  sinon.stub(prototype, "getUpdateDate").resolves(null);

  const feed = await initFeed("lists,timer");
  Assert.equal(
    getOrder(feed),
    `${EXTENSION_ID},lists,timer`,
    "Widget added at INIT"
  );

  let updated = waitForExtensionWidgets(feed);
  registerWidget(OTHER_ID, { generated: true });
  await updated;
  Assert.equal(
    getOrder(feed),
    `${OTHER_ID},${EXTENSION_ID},lists,timer`,
    "Widget added on change"
  );

  feed.store.dispatch.resetHistory();
  updated = waitForExtensionWidgets(feed);
  WidgetManager.getWidgetByID(EXTENSION_ID).enabled = true;
  await updated;
  Assert.deepEqual(actionsOfType(feed, actionTypes.SET_PREF), [], "Order kept");

  feed.onAction({ type: actionTypes.UNINIT });
  removeWidgets(EXTENSION_ID, OTHER_ID);
  sinon.restore();
});

add_task(async function test_empty_order_starts_from_effective_order() {
  const widget = registerWidget(EXTENSION_ID, { generated: true });
  const prototype = Object.getPrototypeOf(widget);
  sinon.stub(prototype, "getInstallDate").resolves(null);
  sinon.stub(prototype, "getUpdateDate").resolves(null);

  let feed = await initFeed();
  Assert.equal(
    getOrder(feed),
    [EXTENSION_ID, ...getWidgetOrder(null)].join(","),
    "Registry order kept"
  );
  feed.onAction({ type: actionTypes.UNINIT });

  feed = await initFeed("", {
    trainhopConfig: { widgets: { order: "timer,lists" } },
  });
  Assert.equal(
    getOrder(feed),
    [EXTENSION_ID, ...getWidgetOrder("timer,lists")].join(","),
    "Trainhop order kept"
  );

  feed.onAction({ type: actionTypes.UNINIT });
  removeWidgets(EXTENSION_ID);
  sinon.restore();
});

add_task(async function test_other_widget_not_added_to_order() {
  registerWidget(EXTENSION_ID);

  const feed = await initFeed();
  Assert.deepEqual(
    actionsOfType(feed, actionTypes.SET_PREF),
    [],
    "Order not written"
  );

  feed.onAction({ type: actionTypes.UNINIT });
  removeWidgets(EXTENSION_ID);
});

add_task(async function test_uninstall_removes_widget_from_order() {
  registerWidget(EXTENSION_ID);
  const feed = await initFeed("lists");

  const updated = waitForExtensionWidgets(feed);
  removeWidgets(EXTENSION_ID);
  await updated;
  Assert.equal(getOrder(feed), "lists", "Widget removed from order");

  feed.onAction({ type: actionTypes.UNINIT });
});

add_task(async function test_set_writes_through_widget_manager() {
  registerWidget(EXTENSION_ID, { sizes: ["small", "medium"] });
  const feed = await initFeed();
  const widget = WidgetManager.getWidgetByID(EXTENSION_ID);

  let updated = waitForExtensionWidgets(feed);
  feed.onAction({
    type: actionTypes.WIDGETS_EXTENSIONS_SET,
    data: { id: EXTENSION_ID, enabled: true },
  });
  await updated;
  Assert.ok(widget.enabled, "Enabled state set");
  Assert.equal(widget.size, "small", "Size unchanged");

  updated = waitForExtensionWidgets(feed);
  feed.onAction({
    type: actionTypes.WIDGETS_EXTENSIONS_SET,
    data: { id: EXTENSION_ID, size: "medium" },
  });
  await updated;
  Assert.equal(widget.size, "medium", "Size set");
  Assert.ok(widget.enabled, "Enabled state unchanged");
  Assert.deepEqual(
    lastExtensionWidgets(feed)[EXTENSION_ID],
    {
      id: EXTENSION_ID,
      extensionID: EXTENSION_ID,
      src: SRC,
      name: "Tally",
      validSizes: ["small", "medium"],
      enabled: true,
      size: "medium",
      telemetryName: EXTENSION_ID,
    },
    "State rebroadcast"
  );

  feed.onAction({
    type: actionTypes.WIDGETS_EXTENSIONS_SET,
    data: { id: "missing@mozilla.org", enabled: true },
  });

  feed.onAction({ type: actionTypes.UNINIT });
  removeWidgets(EXTENSION_ID);
});
