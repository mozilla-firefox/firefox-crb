/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

loadTestSubscript("head_custom_widgets.js");

const UNBROKEN_PROMPT = "x".repeat(2000);

let provider;

add_setup(async function () {
  provider = new MockProvider(["generatedwidget"]);
  await WidgetManager.readyPromise;
});

function getDetails(win) {
  return win.document.querySelector("custom-widget-details");
}

function getItemValue(details, l10nId) {
  return details.querySelector(
    `moz-box-item[data-l10n-id="${l10nId}"] > [slot="actions"]`
  );
}

function getToggle(details) {
  return details.querySelector(".addon-detail-description-wrapper moz-button");
}

function isCollapsed(details) {
  return details
    .querySelector(".addon-detail-description-wrapper")
    .classList.contains("addon-detail-description-collapse");
}

function promiseFrames(win) {
  return new Promise(resolve =>
    win.requestAnimationFrame(() => win.requestAnimationFrame(resolve))
  );
}

function checkNoOverflow(win) {
  for (const el of [
    win.document.getElementById("main"),
    win.document.documentElement,
  ]) {
    is(
      el.scrollWidth,
      el.clientWidth,
      `${el.localName}#${el.id} doesn't overflow horizontally`
    );
  }
}

add_task(async function test_detail_content() {
  await pushCustomWidgetsPrefs();
  const installDate = new Date(2025, 2, 3);
  const updateDate = new Date(2026, 5, 14);
  const prompt = `Remind me to water my plants\n${UNBROKEN_PROMPT}`;
  const [addon] = createWidgets(provider, [
    { name: "Plant tracker", description: prompt, installDate, updateDate },
  ]);
  const { win, details } = await openDetails(addon);

  is(
    win.gViewController.currentViewId,
    detailViewId(addon),
    "The direct route opens the detail page"
  );
  is(
    win.document.querySelector("categories-box").currentViewId,
    LIST_VIEW_ID,
    "Custom widgets is the selected category"
  );
  ok(
    win.document.querySelector(".back-button").disabled,
    "The back button is disabled without a previous view"
  );

  const name = details.querySelector(".custom-widget-details-name");
  const promptEl = details.querySelector(".addon-detail-description");
  is(name.textContent, "Plant tracker", "The name is shown");
  is(promptEl.textContent.trim(), prompt, "The prompt is shown");
  is(
    win.getComputedStyle(promptEl).whiteSpace,
    "pre-line",
    "The prompt keeps its line breaks"
  );
  for (const el of [name, promptEl]) {
    is(el.getAttribute("dir"), "auto", `${el.className} has dir="auto"`);
  }
  checkNoOverflow(win);

  for (const [l10nId, date] of [
    ["custom-widgets-details-created", installDate],
    ["custom-widgets-details-updated", updateDate],
  ]) {
    const value = getItemValue(details, l10nId);
    ok(value, `The ${l10nId} row shows a value at its end`);
    Assert.deepEqual(
      win.document.l10n.getAttributes(value),
      { id: "custom-widgets-details-date", args: { date: date.getTime() } },
      `The ${l10nId} row shows its date`
    );
  }
  is(
    details.querySelector(
      'moz-box-item[data-l10n-id="custom-widgets-details-location"]'
    ),
    null,
    "No Location row without a registered widget"
  );

  await closeView(win);
  removeWidgets(provider, [addon]);
});

add_task(async function test_show_more() {
  await pushCustomWidgetsPrefs();
  const [long, short] = createWidgets(provider, [
    { name: "Long", description: UNBROKEN_PROMPT },
    { name: "Short", description: "Short prompt" },
  ]);
  const { win, details } = await openDetails(long);
  await promiseFrames(win);
  await details.updateComplete;

  const toggle = getToggle(details);
  ok(toggle, "A long prompt shows the Show more button");
  await toggle.updateComplete;
  ok(isCollapsed(details), "A long prompt starts collapsed");
  is(
    toggle.buttonEl.getAttribute("aria-expanded"),
    "false",
    "The button is collapsed"
  );
  is(
    toggle.dataset.l10nId,
    "addon-detail-description-expand",
    "The button says Show more"
  );

  for (const expanded of [true, false]) {
    toggle.click();
    await details.updateComplete;
    await toggle.updateComplete;
    is(
      isCollapsed(details),
      !expanded,
      `The prompt is ${expanded ? "expanded" : "collapsed"}`
    );
    is(
      toggle.buttonEl.getAttribute("aria-expanded"),
      String(expanded),
      `The button has aria-expanded="${expanded}"`
    );
    is(
      toggle.dataset.l10nId,
      expanded
        ? "addon-detail-description-collapse"
        : "addon-detail-description-expand",
      `The button says Show ${expanded ? "less" : "more"}`
    );
    if (expanded) {
      checkNoOverflow(win);
    }
  }

  toggle.click();
  await details.updateComplete;
  await promiseFrames(win);
  await details.updateComplete;
  ok(!isCollapsed(details), "The prompt remains expanded after a frame");

  const loaded = waitForViewLoad(win);
  win.gViewController.loadView(`detail/${short.id}`);
  await loaded;
  const shortDetails = getDetails(win);
  await promiseFrames(win);
  await shortDetails.updateComplete;
  is(getToggle(shortDetails), null, "A short prompt shows no button");
  ok(!isCollapsed(shortDetails), "A short prompt isn't collapsed");

  await closeView(win);
  removeWidgets(provider, [long, short]);
});

add_task(async function test_falls_back() {
  const cases = [
    {
      description: "Turning Labs off shows the default view",
      async act(win) {
        const loaded = waitForViewLoad(win);
        await pushCustomWidgetsPrefs({ labs: false });
        await loaded;
      },
      expectedView: win => win.gViewController.defaultViewId,
    },
  ];

  for (const { description, act, expectedView } of cases) {
    info(description);
    await pushCustomWidgetsPrefs();
    const [addon] = createWidgets(provider, [{ name: "Going away" }]);
    const { win, details } = await openDetails(addon);

    await act(win, details, addon);
    is(win.gViewController.currentViewId, expectedView(win), description);

    await closeView(win);
    removeWidgets(provider, [addon]);
  }
});
