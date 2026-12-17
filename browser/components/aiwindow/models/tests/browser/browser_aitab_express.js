/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// The generation model can write a page as A2UI Express instead of JSON; the
// prompt decides which. These tasks cover the Express path end to end with
// only the LLM mocked: the catalog signatures reach the prompt, an Express
// reply becomes the stored page, and a modification hands the page back to the
// model as Express. The compiler itself is covered by test_aitab_express.js.

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  AITabStore:
    "moz-src:///browser/components/aiwindow/ui/modules/AITabStore.sys.mjs",
  GeneratePageTool:
    "moz-src:///browser/components/aiwindow/models/tools/GeneratePageTool.sys.mjs",
  MLTestUtils: "resource://testing-common/MLTestUtils.sys.mjs",
  MODEL_FEATURES: "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs",
  MockEngineManager: "resource://testing-common/AIWindowTestUtils.sys.mjs",
  newChatConversation: "resource://testing-common/AIWindowTestUtils.sys.mjs",
  UrlTokenizer:
    "moz-src:///browser/components/aiwindow/ui/modules/UrlTokenizer.sys.mjs",
});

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

add_task(async function test_express_reply_becomes_the_page() {
  await SpecialPowers.pushPrefEnv({
    set: [
      [
        "browser.smartwindow.customPrompts",
        JSON.stringify({
          [lazy.MODEL_FEATURES.AITAB]:
            "Write the page as A2UI Express.\n{signatures}\n{pageContent}",
        }),
      ],
    ],
  });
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
  } finally {
    await mockEngine.cleanupMocks();
    await stopServing();
    await lazy.AITabStore.destroyDatabase();
    await SpecialPowers.popPrefEnv();
  }
});

add_task(async function test_modification_reads_the_page_as_express() {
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
      earlier.startsWith("<a2ui>\nroot = Page(hdr, [lead])\n"),
      `the model reads its page in the format it wrote the page in: ${earlier}`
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
  }
});

// A statement with a syntax error goes back to the model one time, as an
// invalid JSON surface does (Bug 2088277). The correction request names the
// line and asks for Express again.
add_task(async function test_express_reply_with_syntax_error_is_corrected() {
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
  }
});

// The model is asked one time only. A second reply that does not compile is
// an error, and no page is stored.
add_task(async function test_express_reply_that_does_not_compile_is_an_error() {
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
      const call = generatePage(mockEngine, conversation, { url_list: [url] });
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
});
