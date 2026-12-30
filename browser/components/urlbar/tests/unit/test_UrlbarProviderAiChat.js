/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AIWindow:
    "moz-src:///browser/components/aiwindow/ui/modules/AIWindow.sys.mjs",
  UrlbarProviderAiChat:
    "moz-src:///browser/components/urlbar/UrlbarProviderAiChat.sys.mjs",
  UrlbarSearchUtils:
    "moz-src:///browser/components/urlbar/UrlbarSearchUtils.sys.mjs",
});

add_task(async function setup() {
  registerCleanupFunction(() => {
    sinon.restore();
  });

  await lazy.UrlbarSearchUtils.init();
});

add_task(async function test_isActive() {
  let aiWindowStub = sinon
    .stub(lazy.AIWindow, "isAIWindowActiveAndEnabled")
    .returns(false);
  const provider = new lazy.UrlbarProviderAiChat();
  let controller = UrlbarTestUtils.mockChildController();

  Assert.ok(
    !(await provider.isActive(createContext("hello"), controller)),
    "Provider is not active as this is not a Smart Window"
  );

  aiWindowStub.returns(true);
  Assert.ok(
    await provider.isActive(createContext("hello"), controller),
    "Provider is active"
  );

  Assert.equal(
    await provider.isActive(
      createContext("hello world", {
        searchMode: { engineName: "testEngine" },
      }),
      controller
    ),
    UrlbarPrefs.get("unifiedSearchButton.historyInSearchMode"),
    "Provider is only active in engine Search Mode with historyInSearchMode"
  );

  Assert.ok(
    !(await provider.isActive(createContext("hi"), controller)),
    "Provider is not active as prompt is too short"
  );

  Assert.ok(
    await provider.isActive(
      createContext("hi", { defaultSmartbarAction: "chat" }),
      controller
    ),
    "Provider is active for a short prompt when the smartbar defaults to chat"
  );
});

add_task(async function test_startQuery() {
  const provider = new lazy.UrlbarProviderAiChat();
  let engine = lazy.UrlbarSearchUtils.getDefaultEngine();
  let icon = await engine.getIconURL();

  const TESTS = [
    {
      desc: "Urlbar returns a non-heuristic chat result with suggestedIndex",
      sapName: "urlbar",
      input: "tell me a joke",
      expectedResults: [
        {
          heuristic: false,
          type: UrlbarShared.RESULT_TYPE.AI_CHAT,
          suggestedIndex: 1,
          query: "tell me a joke",
          icon: lazy.UrlbarProviderAiChat.CHAT_ICON_URL,
          title: "tell me a joke",
        },
      ],
    },
    {
      desc: "Urlbar for 'navigate' intent doesn't return any result",
      sapName: "urlbar",
      input: "mozilla.org",
      expectedResults: [],
    },
    {
      desc: "Smartbar on search doesn't make chat heuristic",
      sapName: "smartbar",
      defaultSmartbarAction: "search",
      input: "tell me a joke",
      expectedResults: [
        {
          heuristic: false,
          type: UrlbarShared.RESULT_TYPE.AI_CHAT,
          suggestedIndex: 1,
          query: "tell me a joke",
          icon: lazy.UrlbarProviderAiChat.CHAT_ICON_URL,
          title: "tell me a joke",
        },
      ],
    },
    {
      desc: "Smartbar on chat returns heuristic chat and search results",
      sapName: "smartbar",
      defaultSmartbarAction: "chat",
      input: "search for cute cat pictures",
      expectedResults: [
        {
          heuristic: true,
          type: UrlbarShared.RESULT_TYPE.AI_CHAT,
          suggestedIndex: undefined,
          query: "search for cute cat pictures",
          icon: lazy.UrlbarProviderAiChat.CHAT_ICON_URL,
          title: "search for cute cat pictures",
        },
        {
          heuristic: false,
          type: UrlbarShared.RESULT_TYPE.SEARCH,
          suggestedIndex: 1,
          query: "search for cute cat pictures",
          icon,
          engine: engine.name,
          title: "search for cute cat pictures",
        },
      ],
    },
    {
      desc: "Smartbar on search returns nothing for a URL",
      sapName: "smartbar",
      defaultSmartbarAction: "search",
      input: "mozilla.org",
      expectedResults: [],
    },
    {
      desc: "Smartbar on chat returns nothing for a URL",
      sapName: "smartbar",
      defaultSmartbarAction: "chat",
      input: "mozilla.org",
      expectedResults: [],
    },
  ];

  for (const {
    desc,
    sapName,
    defaultSmartbarAction,
    input,
    expectedResults,
  } of TESTS) {
    info(desc);

    let added = [];
    await provider.startQuery(
      createContext(input, {
        sapName,
        ...(defaultSmartbarAction && { defaultSmartbarAction }),
      }),
      (_provider, result) => {
        added.push(result);
      }
    );

    Assert.equal(
      added.length,
      expectedResults.length,
      "Check number of results"
    );

    for (let i = 0; i < expectedResults.length; i++) {
      let result = added[i];
      let expected = expectedResults[i];

      for (let prop in expected) {
        let checkFn =
          expected[prop] === undefined
            ? Assert.strictEqual.bind(Assert)
            : Assert.equal.bind(Assert);
        let checkObj = ["engine", "icon", "query", "title"].includes(prop)
          ? result.payload
          : result;

        checkFn(
          checkObj[prop],
          expected[prop],
          `Check result ${i} property ${prop}`
        );
      }
    }
  }
});

add_task(async function test_onEngagement() {
  const provider = new lazy.UrlbarProviderAiChat();
  let asked = [];
  let actor = { ask: ({ value }) => asked.push(value) };
  let browsingContext = { currentWindowGlobal: { getActor: () => actor } };
  let controller = {
    input: { inputField: { documentGlobal: { browsingContext } } },
  };

  for (let type of [
    UrlbarShared.RESULT_TYPE.SEARCH,
    UrlbarShared.RESULT_TYPE.AI_CHAT,
  ]) {
    await provider.onEngagement(
      createContext(`picked ${type}`, { sapName: "smartbar" }),
      controller,
      { result: { type } }
    );
  }

  Assert.deepEqual(
    asked,
    [`picked ${UrlbarShared.RESULT_TYPE.AI_CHAT}`],
    "Only the chat row starts a chat"
  );
});
