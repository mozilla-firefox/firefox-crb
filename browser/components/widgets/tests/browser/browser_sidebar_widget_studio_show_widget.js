/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { WidgetManager } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/widgets/WidgetManager.sys.mjs"
);
const { WidgetsController } = ChromeUtils.importESModule(
  "moz-src:///browser/components/widgets/WidgetsController.sys.mjs"
);

const EXPANDED_GROUPS_PREF = "browser.widgets.studio.expandedGroups";

add_setup(mockAuthentication);

registerCleanupFunction(() => {
  Services.prefs.clearUserPref("browser.widgets.studio.order");
  Services.prefs.clearUserPref(
    "browser.newtabpage.activity-stream.widgets.order"
  );
});

function sidebarPanel() {
  return TestUtils.waitForCondition(
    () =>
      SidebarController.browser.contentDocument?.querySelector(
        "sidebar-widget-studio"
      ),
    "Panel in the sidebar"
  );
}

function isWidgetFocused(panel, id) {
  return panel.ownerDocument.activeElement == cardFor(panel, id)?.frame;
}

function isComposerFocused(panel) {
  return !!panel.composer && panel.shadowRoot.activeElement == panel.composer;
}

async function settleFocus(panel) {
  await TestUtils.waitForCondition(() => {
    let { activeElement } = panel.ownerDocument;
    return activeElement == panel || panel.contains(activeElement);
  }, "Focus is in the Custom Widgets sidebar");
  await panel.updateComplete;
  await TestUtils.waitForTick();
}

add_task(async function test_show_widget_opens_folded_group() {
  await uninstallGeneratedWidgets();
  try {
    setSignedIn(true);
    let home = await installGeneratedWidget({ name: "Home widget" });
    let side = await installGeneratedWidget({ name: "Side widget" });
    WidgetManager.getWidgetByID(home).enabled = true;
    for (let [id, group, other, moveSelector] of [
      [home, "homepage", "sidebar", ".move-to-sidebar-button"],
      [side, "sidebar", "homepage", ".add-to-homepage-button"],
    ]) {
      try {
        Services.prefs.setStringPref(EXPANDED_GROUPS_PREF, "");
        is(
          await WidgetsController.showWidget(window, id),
          true,
          "The sidebar opens"
        );
        let panel = await sidebarPanel();
        await settleFocus(panel);
        await TestUtils.waitForCondition(
          () => Services.prefs.getStringPref(EXPANDED_GROUPS_PREF) == group,
          `The ${group} group is remembered open`
        );
        await panel.updateComplete;
        await TestUtils.waitForTick();
        ok(isWidgetFocused(panel, id), `Manage focuses the ${group} widget`);
        ok(
          !isComposerFocused(panel),
          `The composer doesn't take focus from the ${group} widget`
        );
        let row = await TestUtils.waitForCondition(
          () => panel.querySelector(`.card-actions[widget-id="${id}"]`),
          `The ${group} widget's actions appear`
        );
        ok(
          cardFor(panel, id).hasAttribute("selected"),
          `The ${group} widget is selected`
        );
        ok(row.querySelector(moveSelector), `The ${group} widget shows Move`);
        ok(
          row.querySelector(".edit-widget-button"),
          `The ${group} widget shows Edit`
        );
        ok(groupFor(panel, group).expanded, `The ${group} group is open`);
        ok(!groupFor(panel, other).expanded, `The ${other} group stays folded`);
      } finally {
        closeWidgetsSidebar();
      }
    }
  } finally {
    await uninstallGeneratedWidgets();
  }
});

add_task(async function test_show_widget_in_open_sidebar() {
  await uninstallGeneratedWidgets();
  try {
    setSignedIn(true);
    let name = "Widget A";
    let id = await installGeneratedWidget({ name });
    let panel = await openWidgetsSidebar();
    let url = WebExtensionPolicy.getByID(id).getURL("widget.html");
    await TestUtils.waitForCondition(
      () =>
        cardFor(panel, id)?.frame?.browsingContext?.currentWindowGlobal
          ?.documentURI?.spec == url,
      "Frame navigated to the widget URL"
    );
    let card = cardFor(panel, id);
    let frame = card.frame;
    await TestUtils.waitForCondition(
      async () =>
        (await SpecialPowers.spawn(frame, [], () => content.document.title)) ==
        name,
      "Widget document loaded"
    );
    let windowGlobal = frame.browsingContext.currentWindowGlobal;
    panel.composer.focus();
    ok(isComposerFocused(panel), "The composer has focus first");

    is(
      await WidgetsController.showWidget(window, id),
      true,
      "The sidebar opens"
    );
    is(await sidebarPanel(), panel, "The sidebar page isn't reloaded");
    await settleFocus(panel);
    ok(isWidgetFocused(panel, id), "Manage focuses the widget");
    is(cardFor(panel, id), card, "Same card");
    is(card.frame, frame, "Same frame");
    is(
      frame.browsingContext.currentWindowGlobal,
      windowGlobal,
      "Manage doesn't reload the widget"
    );
  } finally {
    await uninstallGeneratedWidgets();
    closeWidgetsSidebar();
  }
});

add_task(async function test_show_widget_while_status_pending() {
  await uninstallGeneratedWidgets();
  try {
    let id = await installGeneratedWidget({ name: "Widget A" });

    let lookup;
    let panel;
    try {
      lookup = holdSignedInUser();
      is(
        await WidgetsController.showWidget(window, id),
        true,
        "The sidebar opens"
      );
      panel = await sidebarPanel();
      await TestUtils.waitForCondition(
        () => isWidgetFocused(panel, id),
        "Focus is on the widget while the sign-in status is unknown"
      );
      ok(panel.authentication.isStatusPending, "The status is unknown");
      lookup.resolve({ verified: true });
      await waitForSignInStatus(panel);
      await TestUtils.waitForCondition(
        () => panel.composer,
        "The composer shows once signed in"
      );
      await panel.composer.updateComplete;
      await settleFocus(panel);
      ok(
        isWidgetFocused(panel, id),
        "Focus stays on the widget after the sign-in status is known"
      );
      ok(!isComposerFocused(panel), "The composer doesn't take focus");
    } finally {
      lookup?.resolve(null);
      if (panel) {
        await waitForSignInStatus(panel);
      }
      closeWidgetsSidebar();
    }

    lookup = null;
    panel = null;
    try {
      lookup = holdSignedInUser();
      panel = await openWidgetsSidebar(window, { waitForStatus: false });
      ok(panel.authentication.isStatusPending, "The status is unknown");
      is(
        await WidgetsController.showWidget(window, id),
        true,
        "The sidebar opens"
      );
      await TestUtils.waitForCondition(
        () => isWidgetFocused(panel, id),
        "Focus is on the widget while the sign-in status is unknown"
      );
      ok(panel.authentication.isStatusPending, "The status is unknown");
      lookup.resolve({ verified: true });
      await waitForSignInStatus(panel);
      await TestUtils.waitForCondition(
        () => panel.composer,
        "The composer shows once signed in"
      );
      await panel.composer.updateComplete;
      await settleFocus(panel);
      ok(
        isWidgetFocused(panel, id),
        "Focus stays on the widget after the sign-in status is known"
      );
      ok(!isComposerFocused(panel), "The composer doesn't take focus");
    } finally {
      lookup?.resolve(null);
      if (panel) {
        await waitForSignInStatus(panel);
      }
      closeWidgetsSidebar();
    }
  } finally {
    await uninstallGeneratedWidgets();
  }
});

add_task(async function test_show_unknown_widget_focuses_composer() {
  await uninstallGeneratedWidgets();
  try {
    setSignedIn(true);
    await installGeneratedWidget({ name: "Widget A" });
    let panel = await openWidgetsSidebar();
    let group = groupFor(panel, "sidebar");
    await group.updateComplete;
    group.summaryEl.focus();
    ok(groupHeadingFocused(panel, "sidebar"), "The group heading has focus");

    is(
      await WidgetsController.showWidget(
        window,
        "missing@generated-widget.mozilla.org"
      ),
      true,
      "The sidebar opens"
    );
    await settleFocus(panel);
    ok(isComposerFocused(panel), "An unknown widget gets the usual focus");
  } finally {
    await uninstallGeneratedWidgets();
    closeWidgetsSidebar();
  }
});

add_task(async function test_refused_show_leaves_no_request() {
  await uninstallGeneratedWidgets();
  let show;
  try {
    setSignedIn(true);
    let id = await installGeneratedWidget({ name: "Widget A" });
    show = sinon.stub(SidebarController, "show").resolves(false);
    is(
      await WidgetsController.showWidget(window, id),
      false,
      "A refused open resolves false"
    );
    show.restore();
    is(
      WidgetsController.takeWidgetToShow(window),
      null,
      "A refused Manage leaves no request"
    );

    show = sinon.stub(SidebarController, "show").resolves(false);
    await WidgetsController.showWidget(window, id);
    show.restore();
    let panel = await openWidgetsSidebar();
    await settleFocus(panel);
    ok(isComposerFocused(panel), "The next open gets the usual focus");
    ok(!isWidgetFocused(panel, id), "The widget doesn't take focus");
  } finally {
    show?.restore();
    await uninstallGeneratedWidgets();
    closeWidgetsSidebar();
  }
});
