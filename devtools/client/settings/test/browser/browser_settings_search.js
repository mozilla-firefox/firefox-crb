/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { LocalModeMappings } = ChromeUtils.importESModule(
  "resource://devtools/client/framework/LocalModeMappings.sys.mjs"
);
const { LOCAL_MODE_MAPPINGS_PREF_PREFIX } = LocalModeMappings;

add_task(test_search);

async function test_search() {
  const mappingPrefix = LOCAL_MODE_MAPPINGS_PREF_PREFIX + "0.";
  await pushPref(mappingPrefix + "origin", "searchable.localhost");
  await pushPref(mappingPrefix + "path", PathUtils.tempDir);
  await pushPref(mappingPrefix + "disabled", false);
  const { root } = await openSettings();
  const searchElement = root.shadowRoot.querySelector(
    "devtools-settings-search"
  );
  const shownIds = selector =>
    [...root.shadowRoot.querySelectorAll(selector)]
      .filter(element => element.checkVisibility())
      .map(element => element.id);
  const shownSettings = () => shownIds("moz-fieldset [id]");
  const shownSections = () => shownIds("moz-fieldset");
  const isMessageShown = () =>
    searchElement.shadowRoot.querySelector("#no-results").checkVisibility();

  search(root, "browser styles");
  Assert.deepEqual(
    shownSettings(),
    ["settings-inspector-user-agent-styles"],
    "Only the setting whose label matches is shown"
  );
  Assert.deepEqual(
    shownSections(),
    ["settings-inspector"],
    "Only the section of the matching setting is shown"
  );

  search(root, "comment nodes");
  Assert.deepEqual(
    shownSettings(),
    ["settings-inspector-show-comments"],
    "Only the setting whose tooltip matches is shown"
  );

  const buttonSettingIds = [
    ...root.shadowRoot.querySelectorAll("#settings-toolbox-buttons [id]"),
  ].map(item => item.id);
  search(root, "toolbox buttons");
  Assert.deepEqual(
    shownSettings(),
    buttonSettingIds,
    "A matching section heading shows all of its settings and nothing else"
  );

  search(root, "dark");
  Assert.deepEqual(
    shownSettings(),
    ["settings-theme"],
    "Only the custom element whose text matches is shown"
  );

  search(root, "searchable.localhost");
  Assert.deepEqual(
    shownSettings(),
    ["settings-local-mode-mappings"],
    "Only the setting whose input value matches is shown"
  );

  search(root, "no setting has this text");
  await searchElement.updateComplete;
  ok(isMessageShown(), "No matches shows a message");
  Assert.deepEqual(shownSections(), [], "No matches hides every section");

  search(root, "");
  await searchElement.updateComplete;
  ok(!isMessageShown(), "Clearing the search hides the message");
  const settingIds = [
    ...root.shadowRoot.querySelectorAll("moz-fieldset [id]"),
  ].map(item => item.id);
  Assert.deepEqual(
    shownSettings(),
    settingIds,
    "Clearing the search shows every setting"
  );

  await closeTabAndToolbox();
}

/**
 * Replace the search box's text by typing, as a user would.
 *
 * @param {DevToolsSettings} root The settings panel's root element
 * @param {string} query The text to type
 */
function search(root, query) {
  const input = root.shadowRoot
    .querySelector("devtools-settings-search")
    .shadowRoot.querySelector("#search");
  input.focus();
  input.inputEl.select();
  if (query) {
    EventUtils.sendString(query, root.ownerGlobal);
  } else {
    EventUtils.synthesizeKey("KEY_Backspace", {}, root.ownerGlobal);
  }
}
