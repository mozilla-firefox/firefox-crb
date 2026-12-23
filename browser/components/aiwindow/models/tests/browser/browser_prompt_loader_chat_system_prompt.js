/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { buildChatSystemPrompt, loadPrompt } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/PromptLoader.sys.mjs"
);

const {
  _clearRemoteClientForTesting,
  _setRemoteClientForTesting,
  checkMajorVersion,
  FEATURE_MAJOR_VERSIONS,
  getRemoteClient,
  MODEL_FEATURES,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs"
);

const { Region } = ChromeUtils.importESModule(
  "resource://gre/modules/Region.sys.mjs"
);

const CHAT_MODEL = "generic";
const REQUIRED_CHAT_MODULES = new Set(["identity", "response-rules"]);
let gChatParams;
let gChatModuleRecords;
let gSkillNames;

add_setup(async function read_real_chat_records() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.smartwindow.aitab.enabled", true]],
  });
  const records = await getRemoteClient().get();
  gChatParams = records.find(
    record =>
      record.kind === "params" &&
      record.feature === MODEL_FEATURES.CHAT &&
      record.model === CHAT_MODEL &&
      checkMajorVersion(
        record.version,
        FEATURE_MAJOR_VERSIONS[MODEL_FEATURES.CHAT]
      )
  );
  gChatModuleRecords = records.filter(
    record => record.kind === "module" && record.feature === MODEL_FEATURES.CHAT
  );
  gSkillNames = records
    .filter(record => record.kind === "skill" && record.model === "generic")
    .map(record => record.name)
    .sort((a, b) => a.localeCompare(b));

  Assert.ok(gChatParams, "Remote Settings provides chat params");
  Assert.ok(
    gChatParams.modules.map(module => module.name).length,
    "Modules are not empty"
  );
  Assert.ok(gSkillNames.length, "Skills are not empty");
});

function getManifestModuleMarker({ name, version }) {
  const record =
    gChatModuleRecords.find(
      moduleRecord =>
        moduleRecord.module === name &&
        moduleRecord.version === version &&
        moduleRecord.model === CHAT_MODEL
    ) ||
    gChatModuleRecords.find(
      moduleRecord =>
        moduleRecord.module === name &&
        moduleRecord.version === version &&
        moduleRecord.model === "generic"
    );
  if (!record) {
    Assert.ok(
      !REQUIRED_CHAT_MODULES.has(name),
      `${name} optional module missing`
    );
    return null;
  }
  return record.prompts.trim().split("\n")[0];
}

add_task(async function test_buildChatSystemPrompt_uses_manifest_order() {
  const { prompt, version } = await buildChatSystemPrompt(CHAT_MODEL);

  Assert.equal(
    version,
    gChatParams.version,
    "Uses params version from Remote Settings"
  );

  let previousIndex = -1;
  for (const module of gChatParams.modules) {
    const marker = getManifestModuleMarker(module);
    if (!marker) {
      continue;
    }
    const index = prompt.indexOf(marker);
    Assert.greater(index, previousIndex, `${marker} appears in manifest order`);
    previousIndex = index;
  }
});

add_task(
  async function test_buildChatSystemPrompt_renders_real_substitutions() {
    const { prompt } = await buildChatSystemPrompt(CHAT_MODEL);

    for (const placeholder of [
      "{featureNames}",
      "{skill_list}",
      "{locale}",
      "{timezone}",
      "{location}",
      "{isoTimestamp}",
      "{todayDate}",
    ]) {
      Assert.ok(!prompt.includes(placeholder), `${placeholder} is rendered`);
    }
    Assert.ok(
      !/\{[#/]\w+\}/.test(prompt),
      "No section tags are left in the prompt"
    );
    Assert.ok(
      !prompt.includes("Smart Window -> "),
      "An English locale gets no localized feature names"
    );

    let previousIndex = -1;
    for (const skillName of gSkillNames) {
      const index = prompt.indexOf(`<name>${skillName}</name>`);
      Assert.greater(
        index,
        previousIndex,
        `${skillName} appears in skill order`
      );
      previousIndex = index;
    }
  }
);

/**
 * Test that a non-English locale gets the localized feature names.
 */
add_task(async function test_buildChatSystemPrompt_lists_feature_names() {
  // Setting requestedLocales writes these prefs, so the pref env is what puts
  // them back, user value or not.
  await SpecialPowers.pushPrefEnv({
    clear: [
      ["intl.locale.requested"],
      ["extensions.getAddons.cache.lastLocale"],
    ],
  });
  const originalAvailable = Services.locale.availableLocales;
  try {
    Services.locale.availableLocales = ["en-US", "de"];
    Services.locale.requestedLocales = ["de"];
    Assert.equal(Services.locale.appLocale, "de", "The app locale is German");

    const { prompt } = await buildChatSystemPrompt(CHAT_MODEL);

    Assert.ok(
      !/\{[#/]?featureNames\}/.test(prompt),
      "The featureNames placeholder and section tags are rendered"
    );
    // The test build has no German strings, so the name falls back to en-US.
    Assert.ok(
      prompt.includes("Smart Window -> Smart Window"),
      "The chat prompt lists the localized Smart Window name"
    );
  } finally {
    await SpecialPowers.popPrefEnv();
    Services.locale.availableLocales = originalAvailable;
  }
});

/**
 * Test that the englishLocale and notEnglishLocale sections each render only
 * for their side of the app locale.
 */
add_task(async function test_buildChatSystemPrompt_english_locale_sections() {
  const records = await getRemoteClient().get();
  const withLocaleModule = records.map(record =>
    record.id === gChatParams.id
      ? {
          ...record,
          modules: [
            ...record.modules,
            { name: "locale-sections-test", version: "1.0" },
          ],
        }
      : record
  );
  withLocaleModule.push({
    id: "chat-locale-sections-test",
    kind: "module",
    feature: MODEL_FEATURES.CHAT,
    module: "locale-sections-test",
    model: "generic",
    version: "1.0",
    prompts: [
      "# Locale sections test module",
      "{#englishLocale}English locale: {englishLocale}{/englishLocale}",
      "{#notEnglishLocale}Other locale: {notEnglishLocale}{/notEnglishLocale}",
    ].join("\n"),
  });
  _setRemoteClientForTesting({ get: async () => withLocaleModule });

  // Setting requestedLocales writes these prefs, so the pref env is what puts
  // them back, user value or not.
  await SpecialPowers.pushPrefEnv({
    clear: [
      ["intl.locale.requested"],
      ["extensions.getAddons.cache.lastLocale"],
    ],
  });
  const originalAvailable = Services.locale.availableLocales;
  try {
    Services.locale.availableLocales = ["en-US", "de"];

    Services.locale.requestedLocales = ["en-US"];
    let { prompt } = await buildChatSystemPrompt(CHAT_MODEL);
    Assert.ok(
      prompt.includes("English locale: en-US"),
      "The englishLocale section renders for en-US"
    );
    Assert.ok(
      !prompt.includes("Other locale:"),
      "The notEnglishLocale section is left out for en-US"
    );

    Services.locale.requestedLocales = ["de"];
    ({ prompt } = await buildChatSystemPrompt(CHAT_MODEL));
    Assert.ok(
      prompt.includes("Other locale: de"),
      "The notEnglishLocale section renders for de"
    );
    Assert.ok(
      !prompt.includes("English locale:"),
      "The englishLocale section is left out for de"
    );
  } finally {
    _clearRemoteClientForTesting();
    await SpecialPowers.popPrefEnv();
    Services.locale.availableLocales = originalAvailable;
  }
});

/**
 * Test that the pages module follows the AITab preference.
 */
add_task(async function test_buildChatSystemPrompt_skips_gated_module() {
  const AITAB_PREF = "browser.smartwindow.aitab.enabled";

  await SpecialPowers.pushPrefEnv({
    set: [[AITAB_PREF, false]],
  });
  const records = await getRemoteClient().get();
  const params = records.find(
    record =>
      record.kind === "params" &&
      record.feature === MODEL_FEATURES.CHAT &&
      record.model === CHAT_MODEL &&
      checkMajorVersion(
        record.version,
        FEATURE_MAJOR_VERSIONS[MODEL_FEATURES.CHAT]
      )
  );
  const entry = params?.modules.find(module => module.name === "pages");
  Assert.ok(entry, "Chat manifest names the gated pages module");
  const pagesRecord = records.find(
    record =>
      record.kind === "module" &&
      record.feature === MODEL_FEATURES.CHAT &&
      record.module === "pages" &&
      record.model === CHAT_MODEL &&
      checkMajorVersion(record.version, parseInt(entry.version, 10))
  );
  Assert.ok(pagesRecord, "Remote Settings provides the pages module");
  const marker = pagesRecord.prompts.trim().split("\n")[0];

  let { prompt } = await buildChatSystemPrompt(CHAT_MODEL);
  Assert.ok(
    !prompt.includes(marker),
    "pages module is left out while the aitab pref is off"
  );
  await SpecialPowers.popPrefEnv();

  await SpecialPowers.pushPrefEnv({
    set: [[AITAB_PREF, true]],
  });
  ({ prompt } = await buildChatSystemPrompt(CHAT_MODEL));
  Assert.ok(
    prompt.includes(marker),
    "pages module is assembled while the aitab pref is on"
  );
  await SpecialPowers.popPrefEnv();
});

/**
 * Test that the monitor module follows the monitor gate: the agent pref and
 * the supported regions.
 */
add_task(async function test_buildChatSystemPrompt_gates_monitor_module() {
  const AGENT_PREF = "browser.smartwindow.agent.enabled";
  const MONITOR_MARKER = "# Monitor test module";

  const records = await getRemoteClient().get();
  const withMonitor = records.map(record =>
    record.id === gChatParams.id
      ? {
          ...record,
          modules: [...record.modules, { name: "monitor", version: "1.0" }],
        }
      : record
  );
  withMonitor.push({
    id: "chat-monitor-test",
    kind: "module",
    feature: MODEL_FEATURES.CHAT,
    module: "monitor",
    model: "generic",
    version: "1.0",
    prompts: `${MONITOR_MARKER}\nSuggest watching the page.`,
  });
  _setRemoteClientForTesting({ get: async () => withMonitor });

  const originalRegion = Region.home;
  registerCleanupFunction(() => {
    _clearRemoteClientForTesting();
    Region._setHomeRegion(originalRegion, false);
  });

  Region._setHomeRegion("US", false);
  await SpecialPowers.pushPrefEnv({
    set: [["browser.smartwindow.agent.supportedRegions", '[["US",["*"]]]']],
  });
  await SpecialPowers.pushPrefEnv({ set: [[AGENT_PREF, true]] });
  let { prompt } = await buildChatSystemPrompt(CHAT_MODEL);
  Assert.ok(
    prompt.includes(MONITOR_MARKER),
    "monitor module is assembled while monitors are available"
  );
  await SpecialPowers.popPrefEnv();

  await SpecialPowers.pushPrefEnv({ set: [[AGENT_PREF, false]] });
  ({ prompt } = await buildChatSystemPrompt(CHAT_MODEL));
  Assert.ok(
    !prompt.includes(MONITOR_MARKER),
    "monitor module is left out while the agent pref is off"
  );
  await SpecialPowers.popPrefEnv();

  await SpecialPowers.pushPrefEnv({ set: [[AGENT_PREF, true]] });
  Region._setHomeRegion("FR", false);
  ({ prompt } = await buildChatSystemPrompt(CHAT_MODEL));
  Assert.ok(
    !prompt.includes(MONITOR_MARKER),
    "monitor module is left out in a region without monitors"
  );
  await SpecialPowers.popPrefEnv();
  await SpecialPowers.popPrefEnv();
});
