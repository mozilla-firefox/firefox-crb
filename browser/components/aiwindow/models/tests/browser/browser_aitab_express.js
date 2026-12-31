/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Express generation end to end with only the LLM mocked. The compiler is
// covered by test_aitab_express.js.

const EXPRESS_PREF = "browser.smartwindow.aitab.express.enabled";
const EXPRESS_MODULE = "system-instructions-express";

// A custom prompt stands in for every aitab prompt record, the Express one
// too.
const EXPRESS_PROMPT_PREFS = [
  [EXPRESS_PREF, true],
  [
    "browser.smartwindow.customPrompts",
    JSON.stringify({
      aitab: "Write the page as A2UI Express.\n{signatures}\n{pageContent}",
    }),
  ],
];

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  AITab: "moz-src:///browser/components/aiwindow/models/aitab/AITab.sys.mjs",
  AITAB_PAGE_TYPES:
    "moz-src:///browser/components/aiwindow/ui/modules/AITabPageTypes.sys.mjs",
  AITabStore:
    "moz-src:///browser/components/aiwindow/ui/modules/AITabStore.sys.mjs",
  ConversationStore:
    "moz-src:///browser/components/aiwindow/ui/modules/ConversationStore.sys.mjs",
  GeneratePageTool:
    "moz-src:///browser/components/aiwindow/models/tools/GeneratePageTool.sys.mjs",
  MLTestUtils: "resource://testing-common/MLTestUtils.sys.mjs",
  MODEL_FEATURES: "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  MockEngineManager: "resource://testing-common/AIWindowTestUtils.sys.mjs",
  newChatConversation: "resource://testing-common/AIWindowTestUtils.sys.mjs",
  newConversation: "resource://testing-common/AIWindowTestUtils.sys.mjs",
  UrlTokenizer:
    "moz-src:///browser/components/aiwindow/ui/modules/UrlTokenizer.sys.mjs",
});

const {
  getRemoteClient,
  _setRemoteClientForTesting,
  _clearRemoteClientForTesting,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs"
);

registerCleanupFunction(() => {
  _clearRemoteClientForTesting();
});

/**
 * Serve the packaged prompt records through a fake Remote Settings client,
 * so that a task does not depend on the records that the build has.
 *
 * @param {string|null} prompt - The Express prompt record that each aitab
 *   params record gets, or null for no Express prompt record.
 */
async function publishExpressPrompt(prompt) {
  _clearRemoteClientForTesting();
  const records = [];
  for (const record of await getRemoteClient().get()) {
    const isAITab = record.feature == lazy.MODEL_FEATURES.AITAB;
    if (isAITab && record.module == EXPRESS_MODULE) {
      continue;
    }
    if (!isAITab || !Array.isArray(record.modules)) {
      records.push(record);
      continue;
    }
    const modules = record.modules.filter(m => m.name != EXPRESS_MODULE);
    if (prompt !== null) {
      modules.push({ name: EXPRESS_MODULE, version: "1.0" });
      records.push({
        id: `${record.id}--express`,
        kind: "module",
        feature: record.feature,
        module: EXPRESS_MODULE,
        model: record.model,
        version: "1.0",
        prompts: prompt,
      });
    }
    records.push({ ...record, modules });
  }
  _setRemoteClientForTesting({ get: async () => records });
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["browser.smartwindow.conversation.logLevel", "Debug"],
      ["browser.smartwindow.aitab.enabled", true],
    ],
  });
});

function servePage() {
  const { html } = lazy.MLTestUtils.serveHTML();
  return html`
    <article>
      <h1>Hotels in Lisbon</h1>
      <p>Budget Central Hostel is $72 / night in Lisbon.</p>
      <p>It is a short walk from the Baixa district and has free breakfast.</p>
    </article>
  `;
}

function generatePage(mockEngine, conversation, toolParams) {
  return callTool(mockEngine, conversation, {
    toolName: lazy.GeneratePageTool.name,
    toolParams,
  });
}

/**
 * The Express text of a small page that links to `url`, as the model writes
 * it: the URL is a token.
 *
 * @param {string} url
 * @param {string} [title]
 * @returns {string}
 */
function expressPage(url, title = "Hotels in Lisbon") {
  const token = new lazy.UrlTokenizer().formatToken(url);
  return `<a2ui>
root = Page(hdr, [lead])
hdr = Header(title="${title}", references={items: $/sources})
lead = TextBlock(lead=$/lead)
$/lead = "Budget Central Hostel is $72 / night."
$/sources = [{title: "Hotel guide", href: "${token}"}]
</a2ui>`;
}

/**
 * The same page as expressPage(), as the model writes it in JSON.
 *
 * @param {string} url
 * @param {string} [title]
 * @returns {string}
 */
function jsonPage(url, title = "Hotels in Lisbon") {
  return JSON.stringify({
    components: [
      { id: "root", component: "Page", header: "hdr", children: ["lead"] },
      {
        id: "hdr",
        component: "Header",
        title,
        references: { items: { path: "/sources" } },
      },
      { id: "lead", component: "TextBlock", lead: { path: "/lead" } },
    ],
    dataModel: {
      lead: "Budget Central Hostel is $72 / night.",
      sources: [
        {
          title: "Hotel guide",
          href: new lazy.UrlTokenizer().formatToken(url),
        },
      ],
    },
  });
}

/**
 * The reply that the conversation behind a page has in storage.
 *
 * @param {string} slug
 * @returns {Promise<string>}
 */
async function storedReply(slug) {
  const page = await lazy.AITabStore.getBySlug(slug);
  const stored = await lazy.ConversationStore.findConversationById(
    page.toolConvId
  );
  return stored
    .getMessagesInChatCompletionsFormat()
    .findLast(message => message.role == "assistant").content;
}

add_task(async function test_express_reply_becomes_the_page() {
  await SpecialPowers.pushPrefEnv({ set: EXPRESS_PROMPT_PREFS });
  const mockEngine = new lazy.MockEngineManager();
  const { url, cleanup: stopServing } = servePage();
  try {
    const call = generatePage(mockEngine, await lazy.newChatConversation(), {
      url_list: [url],
    });
    const { request, respond } = await mockEngine.captureRequest({
      purpose: lazy.MODEL_FEATURES.AITAB,
    });
    const system = request.args.find(m => m.role == "system").content;
    Assert.ok(
      system.includes("Page(header, children)") &&
        system.includes("Header(eyebrow?, title, subhead?, references?)"),
      "the prompt gets the catalog as Express signatures"
    );
    Assert.ok(
      !system.includes("{signatures}"),
      "no signatures placeholder is left in the prompt"
    );
    respond(expressPage(url));

    const { body } = await call;
    Assert.ok(body.page, `generation should succeed: ${JSON.stringify(body)}`);
    const page = await lazy.AITabStore.getBySlug(body.page.slug);
    const { metadata, surface } = page.components;
    Assert.equal(metadata.title, "Hotels in Lisbon", "the title is read");
    Assert.deepEqual(
      surface.components.map(c => [c.id, c.component]),
      [
        ["root", "Page"],
        ["hdr", "Header"],
        ["lead", "TextBlock"],
      ],
      "each statement is one component of the stored surface"
    );
    Assert.deepEqual(
      surface.components[2].lead,
      { path: "/lead" },
      "a data path argument is stored as a binding"
    );
    Assert.equal(
      surface.dataModel.lead,
      "Budget Central Hostel is $72 / night.",
      "data path statements fill the data model"
    );
    Assert.equal(
      surface.dataModel.sources[0].href,
      url,
      "the URL token in the reply is expanded to the URL"
    );
    Assert.deepEqual(
      JSON.parse(await storedReply(body.page.slug)),
      surface,
      "the conversation stores the page as JSON, not as Express"
    );
  } finally {
    await mockEngine.cleanupMocks();
    await stopServing();
    await lazy.AITabStore.destroyDatabase();
    await SpecialPowers.popPrefEnv();
  }
});

// With the pref off, generation is the same as before Express: the JSON prompt
// goes to the model and an Express reply is not a page.
add_task(async function test_express_reply_is_not_read_with_the_pref_off() {
  const mockEngine = new lazy.MockEngineManager();
  const { url, cleanup: stopServing } = servePage();
  try {
    const call = generatePage(mockEngine, await lazy.newChatConversation(), {
      url_list: [url],
    });
    const first = await mockEngine.captureRequest({
      purpose: lazy.MODEL_FEATURES.AITAB,
    });
    const system = first.request.args.find(m => m.role == "system").content;
    Assert.ok(
      system.includes("=== Header ===") &&
        !system.includes("Page(header, children)"),
      "the prompt gets the catalog as JSON schemas"
    );
    first.respond(expressPage(url));

    const second = await mockEngine.captureRequest({
      purpose: lazy.MODEL_FEATURES.AITAB,
    });
    const correction = second.request.args.at(-1).content;
    Assert.ok(
      correction.includes("return the complete JSON object") &&
        !correction.includes("A2UI Express"),
      `the correction request asks for JSON: ${correction}`
    );
    second.respond(jsonPage(url));

    const { body } = await call;
    Assert.ok(body.page, `the JSON reply is the page: ${JSON.stringify(body)}`);
  } finally {
    await mockEngine.cleanupMocks();
    await stopServing();
    await lazy.AITabStore.destroyDatabase();
  }
});

// The Express prompt is a Remote Settings record. Generation reads it with
// the pref on and does not read it with the pref off.
add_task(async function test_express_prompt_record_needs_the_pref() {
  await publishExpressPrompt("EXPRESS RECORD\n{signatures}");
  try {
    for (const isOn of [true, false]) {
      await SpecialPowers.pushPrefEnv({ set: [[EXPRESS_PREF, isOn]] });
      const mockEngine = new lazy.MockEngineManager();
      const { url, cleanup: stopServing } = servePage();
      try {
        const call = generatePage(
          mockEngine,
          await lazy.newChatConversation(),
          { url_list: [url] }
        );
        const { request, respond } = await mockEngine.captureRequest({
          purpose: lazy.MODEL_FEATURES.AITAB,
        });
        const system = request.args.find(m => m.role == "system").content;
        Assert.equal(
          system.startsWith("EXPRESS RECORD\nCOMPONENTS"),
          isOn,
          `pref ${isOn}: the Express record is the system prompt`
        );
        Assert.equal(
          system.includes("=== Header ==="),
          !isOn,
          `pref ${isOn}: the JSON record is the system prompt`
        );
        Assert.ok(
          request.args.at(-1).content.includes("Budget Central Hostel"),
          "the user-data record gives the page content with both prompts"
        );
        respond(isOn ? expressPage(url) : jsonPage(url));
        const { body } = await call;
        Assert.ok(body.page, `pref ${isOn}: ${JSON.stringify(body)}`);
      } finally {
        await mockEngine.cleanupMocks();
        await stopServing();
        await lazy.AITabStore.destroyDatabase();
        await SpecialPowers.popPrefEnv();
      }
    }
  } finally {
    _clearRemoteClientForTesting();
  }
});

// The pref does nothing until Remote Settings has an Express prompt record:
// generation uses the JSON prompt.
add_task(async function test_express_pref_without_its_prompt_uses_json() {
  await publishExpressPrompt(null);
  await SpecialPowers.pushPrefEnv({ set: [[EXPRESS_PREF, true]] });
  const mockEngine = new lazy.MockEngineManager();
  const { url, cleanup: stopServing } = servePage();
  try {
    const call = generatePage(mockEngine, await lazy.newChatConversation(), {
      url_list: [url],
    });
    const { request, respond } = await mockEngine.captureRequest({
      purpose: lazy.MODEL_FEATURES.AITAB,
    });
    const system = request.args.find(m => m.role == "system").content;
    Assert.ok(
      system.includes("=== Header ===") &&
        !system.includes("Page(header, children)"),
      "the prompt gets the catalog as JSON schemas"
    );
    respond(jsonPage(url));
    const { body } = await call;
    Assert.ok(body.page, `the JSON reply is the page: ${JSON.stringify(body)}`);
  } finally {
    await mockEngine.cleanupMocks();
    await stopServing();
    await lazy.AITabStore.destroyDatabase();
    await SpecialPowers.popPrefEnv();
    _clearRemoteClientForTesting();
  }
});

// A custom prompt replaces every aitab prompt record. One that has no
// {signatures} placeholder is a JSON prompt, with the pref on too.
add_task(async function test_custom_json_prompt_stays_json_with_the_pref_on() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [EXPRESS_PREF, true],
      [
        "browser.smartwindow.customPrompts",
        JSON.stringify({ aitab: "JSON PROMPT\n{schemas}\n{pageContent}" }),
      ],
    ],
  });
  const mockEngine = new lazy.MockEngineManager();
  const { url, cleanup: stopServing } = servePage();
  try {
    const call = generatePage(mockEngine, await lazy.newChatConversation(), {
      url_list: [url],
    });
    const first = await mockEngine.captureRequest({
      purpose: lazy.MODEL_FEATURES.AITAB,
    });
    const system = first.request.args.find(m => m.role == "system").content;
    Assert.ok(
      system.startsWith("JSON PROMPT\n") && system.includes("=== Header ==="),
      "the custom prompt gets the catalog as JSON schemas"
    );
    first.respond(expressPage(url));

    const second = await mockEngine.captureRequest({
      purpose: lazy.MODEL_FEATURES.AITAB,
    });
    Assert.ok(
      second.request.args
        .at(-1)
        .content.includes("return the complete JSON object"),
      "an Express reply is not read, and the correction request asks for JSON"
    );
    second.respond(jsonPage(url));
    const { body } = await call;
    Assert.ok(body.page, `the JSON reply is the page: ${JSON.stringify(body)}`);
  } finally {
    await mockEngine.cleanupMocks();
    await stopServing();
    await lazy.AITabStore.destroyDatabase();
    await SpecialPowers.popPrefEnv();
  }
});

add_task(async function test_modification_reads_the_page_as_express() {
  await SpecialPowers.pushPrefEnv({ set: EXPRESS_PROMPT_PREFS });
  const mockEngine = new lazy.MockEngineManager();
  const { url, cleanup: stopServing } = servePage();
  try {
    const conversation = await lazy.newChatConversation();
    const created = generatePage(mockEngine, conversation, { url_list: [url] });
    await mockEngine.respondTo({
      purpose: lazy.MODEL_FEATURES.AITAB,
      response: expressPage(url),
    });
    const { body: createdBody } = await created;
    Assert.ok(createdBody.page, `created: ${JSON.stringify(createdBody)}`);

    const modified = generatePage(mockEngine, conversation, {
      modify_slug: createdBody.page.slug,
      modify_instructions: "Give it a shorter title",
    });
    const { request, respond } = await mockEngine.captureRequest({
      purpose: lazy.MODEL_FEATURES.AITAB,
    });
    Assert.deepEqual(
      request.args.map(m => m.role),
      ["system", "user", "assistant", "user"],
      "the modification continues the conversation that wrote the page"
    );
    const earlier = request.args[2].content;
    Assert.ok(
      earlier.startsWith("<a2ui>\nroot = Page(header=hdr, children=[lead])\n"),
      `the model reads its earlier page as Express: ${earlier}`
    );
    Assert.ok(
      earlier.includes(new lazy.UrlTokenizer().formatToken(url)) &&
        !earlier.includes(url),
      "the link in the page goes back to the model as a URL token"
    );
    respond(expressPage(url, "Lisbon Hotels"));

    const { body } = await modified;
    Assert.ok(
      body.message?.startsWith("The page was modified."),
      `the page is modified: ${JSON.stringify(body)}`
    );
    const page = await lazy.AITabStore.getBySlug(createdBody.page.slug);
    Assert.equal(page.title, "Lisbon Hotels", "the revision is stored");
    Assert.equal(
      page.components.surface.dataModel.sources[0].href,
      url,
      "the revision keeps the link"
    );
  } finally {
    await mockEngine.cleanupMocks();
    await stopServing();
    await lazy.AITabStore.destroyDatabase();
    await SpecialPowers.popPrefEnv();
  }
});

// A page keeps its conversation when Express is turned on or off. The page is
// stored as JSON, and each request shows it to the model in the format that
// the request asks for.
add_task(async function test_conversation_continues_when_express_changes() {
  const mockEngine = new lazy.MockEngineManager();
  const { url, cleanup: stopServing } = servePage();
  try {
    // Express is off: the page is made from a JSON reply, as before Express.
    const conversation = await lazy.newChatConversation();
    const created = generatePage(mockEngine, conversation, { url_list: [url] });
    await mockEngine.respondTo({
      purpose: lazy.MODEL_FEATURES.AITAB,
      response: jsonPage(url),
    });
    const { slug } = (await created).body.page;

    // Express is turned on. The page that was stored as JSON is Express in
    // the request, and the Express reply is the revision.
    await SpecialPowers.pushPrefEnv({ set: EXPRESS_PROMPT_PREFS });
    try {
      const withExpress = generatePage(mockEngine, conversation, {
        modify_slug: slug,
        modify_instructions: "Give it a shorter title",
      });
      const expressTurn = await mockEngine.captureRequest({
        purpose: lazy.MODEL_FEATURES.AITAB,
      });
      Assert.ok(
        expressTurn.request.args[2].content.startsWith(
          "<a2ui>\nroot = Page(header=hdr, children=[lead])\n"
        ),
        "a page that was stored as JSON goes to the model as Express"
      );
      expressTurn.respond(expressPage(url, "Lisbon Hotels"));
      await withExpress;
      Assert.equal(
        (await lazy.AITabStore.getBySlug(slug)).title,
        "Lisbon Hotels",
        "the Express revision is stored"
      );
    } finally {
      await SpecialPowers.popPrefEnv();
    }

    // Express is turned off again. The two earlier pages are JSON in the
    // request, the one that the model wrote as Express too.
    const withoutExpress = generatePage(mockEngine, conversation, {
      modify_slug: slug,
      modify_instructions: "Call it Lisbon",
    });
    const jsonTurn = await mockEngine.captureRequest({
      purpose: lazy.MODEL_FEATURES.AITAB,
    });
    const earlier = jsonTurn.request.args
      .filter(message => message.role == "assistant")
      .map(message => JSON.parse(message.content));
    Assert.deepEqual(
      earlier.map(surface => surface.components[1].title),
      ["Hotels in Lisbon", "Lisbon Hotels"],
      "the earlier pages go to the model as JSON"
    );
    jsonTurn.respond(jsonPage(url, "Lisbon"));
    await withoutExpress;
    Assert.equal(
      (await lazy.AITabStore.getBySlug(slug)).title,
      "Lisbon",
      "the JSON revision is stored"
    );
  } finally {
    await mockEngine.cleanupMocks();
    await stopServing();
    await lazy.AITabStore.destroyDatabase();
  }
});

// The Express prompt takes the same optional sections as the JSON prompt: the
// instructions of a page type, such as a digest, and the checklist guidance.
add_task(async function test_express_prompt_takes_the_optional_sections() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [EXPRESS_PREF, true],
      [
        "browser.smartwindow.customPrompts",
        JSON.stringify({
          [lazy.MODEL_FEATURES.AITAB]:
            "{signatures}\n{#checklists}CHECKLIST RULES\n{/checklists}" +
            "{#pageTypeInstructions}PAGE TYPE RULES\n{/pageTypeInstructions}",
        }),
      ],
    ],
  });
  const { DIGEST, CHAT } = lazy.AITAB_PAGE_TYPES;
  try {
    for (const [pageType, expected, description] of [
      [DIGEST, true, "a digest page gets the page type section"],
      [CHAT, false, "a chat page gets no page type section"],
    ]) {
      const mockEngine = new lazy.MockEngineManager();
      try {
        const generation = lazy.AITab.generateAITab(
          { rawContent: "Lisbon trams run again.", pageType },
          lazy.newConversation()
        );
        const { request, respond } = await mockEngine.captureRequest({
          purpose: lazy.MODEL_FEATURES.AITAB,
        });
        const system = request.args.find(m => m.role == "system").content;
        Assert.equal(system.includes("PAGE TYPE RULES"), expected, description);
        Assert.ok(
          system.includes("CHECKLIST RULES"),
          "the checklist section is in the Express prompt"
        );
        Assert.ok(
          system.includes("List(title?, description?, checklist?,"),
          "the signatures have the checklist property of the catalog"
        );
        respond(`<a2ui>
root = Page(hdr, [news])
hdr = Header(title="Lisbon news")
news = RankedTable(columns=[{key: "headline", type: "text", role: "title"}, {key: "summary", type: "text", role: "subtitle"}], rows=[{headline: "Trams run again", summary: "The trams of Lisbon run again."}])
</a2ui>`);
        const result = await generation;
        Assert.ok(!result.error, `generation succeeds: ${result.error}`);
        Assert.deepEqual(
          result.surface.components.map(c => c.component),
          ["Page", "Header", "RankedTable"],
          "the digest table is the page"
        );
      } finally {
        await mockEngine.cleanupMocks();
      }
    }
  } finally {
    await lazy.AITabStore.destroyDatabase();
    await SpecialPowers.popPrefEnv();
  }
});

// Firefox gives each checklist item an id, and a revision must copy it. The
// ids are in the Express text of the earlier page.
add_task(async function test_checklist_ids_go_to_the_model_in_express() {
  await SpecialPowers.pushPrefEnv({ set: EXPRESS_PROMPT_PREFS });
  const mockEngine = new lazy.MockEngineManager();
  const { url, cleanup: stopServing } = servePage();
  const checklistPage = items => `<a2ui>
root = Page(hdr, [todo])
hdr = Header(title="Lisbon trip")
todo = List(title="Before the trip", checklist=true, groups=[{items: [${items}]}])
</a2ui>`;
  try {
    const conversation = await lazy.newChatConversation();
    const created = generatePage(mockEngine, conversation, { url_list: [url] });
    await mockEngine.respondTo({
      purpose: lazy.MODEL_FEATURES.AITAB,
      response: checklistPage('{text: "Book the hostel"}'),
    });
    const { slug } = (await created).body.page;
    const todo = (await lazy.AITabStore.getBySlug(slug)).components.surface
      .components[2];
    const { id } = todo.groups[0].items[0];
    Assert.ok(todo.checklist && id, `the item has an id: ${id}`);

    const modified = generatePage(mockEngine, conversation, {
      modify_slug: slug,
      modify_instructions: "Add breakfast",
    });
    const { request, respond } = await mockEngine.captureRequest({
      purpose: lazy.MODEL_FEATURES.AITAB,
    });
    Assert.ok(
      request.args[2].content.includes(
        `{text: "Book the hostel", id: ${JSON.stringify(id)}}`
      ),
      `the earlier page has the item id: ${request.args[2].content}`
    );
    respond(
      checklistPage(
        `{text: "Book the hostel", id: ${JSON.stringify(id)}}, {text: "Ask for breakfast"}`
      )
    );
    await modified;
    const revised = (await lazy.AITabStore.getBySlug(slug)).components.surface
      .components[2].groups[0].items;
    Assert.equal(revised[0].id, id, "the first item keeps its id");
    Assert.ok(
      revised[1].id && revised[1].id != id,
      "the new item gets an id of its own"
    );
  } finally {
    await mockEngine.cleanupMocks();
    await stopServing();
    await lazy.AITabStore.destroyDatabase();
    await SpecialPowers.popPrefEnv();
  }
});

// A statement with a syntax error goes back to the model one time, as an
// invalid JSON surface does (Bug 2088277). The correction request names the
// line and asks for Express again.
add_task(async function test_express_reply_with_syntax_error_is_corrected() {
  await SpecialPowers.pushPrefEnv({ set: EXPRESS_PROMPT_PREFS });
  const mockEngine = new lazy.MockEngineManager();
  const { url, cleanup: stopServing } = servePage();
  try {
    const conversation = await lazy.newChatConversation();
    const call = generatePage(mockEngine, conversation, { url_list: [url] });
    // Line 4, the statement for "lead", has two strings with no comma.
    const invalid = expressPage(url).replace(
      "lead = TextBlock(lead=$/lead)",
      'lead = TextBlock(lead="Budget Central" "Hostel")'
    );
    await mockEngine.respondTo({
      purpose: lazy.MODEL_FEATURES.AITAB,
      response: invalid,
    });

    const { request, respond } = await mockEngine.captureRequest({
      purpose: lazy.MODEL_FEATURES.AITAB,
    });
    const [reply, correction] = request.args.slice(-2);
    Assert.equal(reply.role, "assistant", "the reply is an assistant message");
    Assert.equal(reply.content, invalid, "the model sees its reply");
    Assert.ok(
      correction.content.includes(
        '- line 4: found a string where "," or ")" must be'
      ),
      `the correction request names the line: ${correction.content}`
    );
    Assert.ok(
      correction.content.includes("return the complete A2UI Express block") &&
        !correction.content.includes("JSON"),
      "the correction request asks for Express, not for JSON"
    );
    respond(expressPage(url));

    const { body } = await call;
    Assert.ok(
      body.page,
      `the corrected reply is the page: ${JSON.stringify(body)}`
    );
    const page = await lazy.AITabStore.getBySlug(body.page.slug);
    Assert.equal(
      page.components.surface.components.length,
      3,
      "the stored page has the three components of the corrected reply"
    );
  } finally {
    await mockEngine.cleanupMocks();
    await stopServing();
    await lazy.AITabStore.destroyDatabase();
    await SpecialPowers.popPrefEnv();
  }
});

// The model is asked one time only. A second reply that does not compile is
// an error, and no page is stored.
add_task(async function test_express_reply_that_does_not_compile_is_an_error() {
  await SpecialPowers.pushPrefEnv({ set: EXPRESS_PROMPT_PREFS });
  try {
    for (const [reply, why] of [
      // The statement for "lead" has a syntax error and is dropped, so the
      // page is not complete.
      [
        `<a2ui>
root = Page(hdr, [lead])
hdr = Header(title="Hotels in Lisbon")
lead = TextBlock(lead="Budget Central" "Hostel")
</a2ui>`,
        "a dropped statement is an error",
      ],
      ['<a2ui>\n$/lead = "No component here"\n</a2ui>', "no component"],
    ]) {
      const mockEngine = new lazy.MockEngineManager();
      const { url, cleanup: stopServing } = servePage();
      try {
        const conversation = await lazy.newChatConversation();
        const call = generatePage(mockEngine, conversation, {
          url_list: [url],
        });
        // The first reply, and the reply to the one correction request.
        for (let i = 0; i < 2; i++) {
          await mockEngine.respondTo({
            purpose: lazy.MODEL_FEATURES.AITAB,
            response: reply,
          });
        }
        const { body } = await call;
        Assert.ok(
          typeof body == "string" &&
            body.startsWith("The page could not be created"),
          `${why}: ${JSON.stringify(body)}`
        );
        Assert.deepEqual(
          await lazy.AITabStore.getAITabPagesByConvId(conversation.id),
          [],
          "no page is stored"
        );
      } finally {
        await mockEngine.cleanupMocks();
        await stopServing();
        await lazy.AITabStore.destroyDatabase();
      }
    }
  } finally {
    await SpecialPowers.popPrefEnv();
  }
});

// A reply with no page in it goes back to the model one time. The error code
// is invalid_format, not invalid_json: the prompt did not ask for JSON.
add_task(async function test_express_reply_without_a_block_is_corrected() {
  await SpecialPowers.pushPrefEnv({ set: EXPRESS_PROMPT_PREFS });
  const mockEngine = new lazy.MockEngineManager();
  const { url, cleanup: stopServing } = servePage();
  Services.fog.testResetFOG();
  try {
    const call = generatePage(mockEngine, await lazy.newChatConversation(), {
      url_list: [url],
    });
    await mockEngine.respondTo({
      purpose: lazy.MODEL_FEATURES.AITAB,
      response: "Here is the page that you asked for.",
    });
    const { request, respond } = await mockEngine.captureRequest({
      purpose: lazy.MODEL_FEATURES.AITAB,
    });
    const correction = request.args.at(-1).content;
    Assert.ok(
      correction.includes("- the response has no A2UI Express block") &&
        correction.includes("return the complete A2UI Express block"),
      `the correction request asks for the block: ${correction}`
    );
    respond(expressPage(url));

    const { body } = await call;
    Assert.ok(body.page, `the corrected reply is the page: ${body}`);
    const [complete] = Glean.smartWindow.aitabCreateComplete.testGetValue();
    Assert.equal(
      complete.extra.retry_reason,
      "invalid_format",
      "the event records why the model was asked again"
    );
  } finally {
    await mockEngine.cleanupMocks();
    await stopServing();
    await lazy.AITabStore.destroyDatabase();
    await SpecialPowers.popPrefEnv();
  }
});

// A reply that stopped at the output limit of the model (finish reason
// "length") is not a page, although the statements that it has compile. The
// compiler takes a child that has no statement out of the outline, so the
// page would lose the components that the model did not reach.
// cleanupMocks() fails the test if a correction request is pending.
add_task(async function test_cut_off_express_reply_is_an_error() {
  await SpecialPowers.pushPrefEnv({ set: EXPRESS_PROMPT_PREFS });
  const mockEngine = new lazy.MockEngineManager();
  const { url, cleanup: stopServing } = servePage();
  Services.fog.testResetFOG();
  try {
    const conversation = await lazy.newChatConversation();
    const call = generatePage(mockEngine, conversation, { url_list: [url] });
    // The reply stops before the statement for "more" and the closing tag.
    const cutOff = `<a2ui>
root = Page(hdr, [lead, more])
hdr = Header(title="Hotels in Lisbon")
lead = TextBlock(lead="Budget Central Hostel is $72 / night.")`;
    await mockEngine.respondTo({
      purpose: lazy.MODEL_FEATURES.AITAB,
      response: { finalOutput: cutOff, finishReason: "length" },
    });

    const { body } = await call;
    Assert.ok(
      typeof body == "string" &&
        body.startsWith("The page could not be created"),
      `a reply that is cut off is an error: ${JSON.stringify(body)}`
    );
    Assert.deepEqual(
      await lazy.AITabStore.getAITabPagesByConvId(conversation.id),
      [],
      "no page is stored"
    );
    const [complete] = Glean.smartWindow.aitabCreateComplete.testGetValue();
    Assert.equal(complete.extra.error, "invalid_format", "the error code");
    Assert.equal(
      complete.extra.retry_reason,
      undefined,
      "the event records no correction request"
    );
  } finally {
    await mockEngine.cleanupMocks();
    await stopServing();
    await lazy.AITabStore.destroyDatabase();
    await SpecialPowers.popPrefEnv();
  }
});

// The model does not always answer the Express prompt with Express. The
// error object is JSON with both prompts, also when the model puts it between
// the Express tags, and a JSON surface is a page.
add_task(async function test_json_replies_to_the_express_prompt() {
  await SpecialPowers.pushPrefEnv({ set: EXPRESS_PROMPT_PREFS });
  const error = JSON.stringify({ error: "the pages have nothing to compare" });
  try {
    for (const reply of [error, `<a2ui>\n${error}\n</a2ui>`]) {
      const mockEngine = new lazy.MockEngineManager();
      const { url, cleanup: stopServing } = servePage();
      try {
        const generation = lazy.AITab.generateAITab(
          { urlList: [url] },
          lazy.newConversation()
        );
        await mockEngine.respondTo({
          purpose: lazy.MODEL_FEATURES.AITAB,
          response: reply,
        });
        const result = await generation;
        Assert.equal(
          result.code,
          "content_related",
          `the error object is not a format error: ${reply}`
        );
        Assert.ok(
          result.error?.includes("the pages have nothing to compare"),
          `the error of the model is returned: ${result.error}`
        );
      } finally {
        await mockEngine.cleanupMocks();
        await stopServing();
      }
    }

    const mockEngine = new lazy.MockEngineManager();
    const { url, cleanup: stopServing } = servePage();
    try {
      const call = generatePage(mockEngine, await lazy.newChatConversation(), {
        url_list: [url],
      });
      await mockEngine.respondTo({
        purpose: lazy.MODEL_FEATURES.AITAB,
        response: jsonPage(url),
      });
      const { body } = await call;
      Assert.ok(
        body.page,
        `a JSON surface is the page: ${JSON.stringify(body)}`
      );
    } finally {
      await mockEngine.cleanupMocks();
      await stopServing();
    }
  } finally {
    await lazy.AITabStore.destroyDatabase();
    await SpecialPowers.popPrefEnv();
  }
});
