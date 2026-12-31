/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

do_get_profile();

const { AITab } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/aitab/AITab.sys.mjs"
);
const { AITabStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/AITabStore.sys.mjs"
);
const { ConversationStore } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/ConversationStore.sys.mjs"
);
const { AITAB_PAGE_TYPES } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/AITabPageTypes.sys.mjs"
);
const { Conversation, MESSAGE_ROLE } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Conversation.sys.mjs"
);

const TITLE = "Hotels in Lisbon";
const NEW_TITLE = "Where to stay in Lisbon";

const SURFACE = {
  components: [
    {
      id: "root",
      component: "Page",
      header: "header",
      children: ["summary", "stay", "plan"],
    },
    { id: "header", component: "Header", title: TITLE },
    {
      id: "summary",
      component: "TextBlock",
      paragraphs: ["Two days are enough for the old town."],
    },
    {
      id: "stay",
      component: "List",
      title: "Where to stay",
      groups: [{ heading: "Baixa", items: [{ text: "Close to everything" }] }],
    },
    {
      id: "plan",
      component: "Timeline",
      title: "Checklist",
      items: [{ date_label: "Friday", title: "Book the tram tour" }],
    },
  ],
  dataModel: {},
};

// The place of each block on the page, whose header comes first.
const [SUMMARY, STAY, PLAN] = [1, 2, 3];

/**
 * Stores a page, and the conversation that generated and then modified it
 * unless `toolConvId` is null.
 *
 * @param {string} slug
 * @param {object} [options]
 * @param {number} [options.pageType]
 * @param {?string} [options.toolConvId]
 * @param {object} [options.surface]
 * @returns {Promise<object>} The stored page.
 */
async function storePage(
  slug,
  { pageType, toolConvId = `tool-${slug}`, surface = SURFACE } = {}
) {
  if (toolConvId) {
    const conversation = new Conversation({ id: toolConvId, feature: "aitab" });
    conversation.addUserMessage("Make a page about Lisbon");
    conversation.addAssistantMessage("The surface before it was modified");
    conversation.addUserMessage("Add a checklist");
    conversation.addAssistantMessage(JSON.stringify(surface));
    await ConversationStore.updateConversation(conversation);
  }
  return AITabStore.create({
    convId: `conv-${slug}`,
    toolConvId,
    slug,
    pageType,
    title: TITLE,
    components: { metadata: { id: slug, title: TITLE }, surface },
  });
}

async function readAIStorageDocument(slug) {
  const origin = Services.io.newURI(`ai://${slug}`);
  const response = await new CacheStorage(
    "chrome",
    Services.scriptSecurityManager.createContentPrincipal(origin, {})
  ).match(`ai://${slug}/index.aitab`, { cacheName: "ai" });
  return response ? response.json() : null;
}

function componentOf(surface, id) {
  return surface.components.find(component => component.id == id);
}

registerCleanupFunction(async () => {
  Services.prefs.clearUserPref("network.ai-scheme.enabled");
  await AITabStore.destroyDatabase();
  await ConversationStore.destroyDatabase();
});

add_setup(async () => {
  Services.prefs.setBoolPref("network.ai-scheme.enabled", true);
  await AITabStore.ensureDatabase();
  await ConversationStore.ensureDatabase();
});

add_task(async function test_saves_over_the_current_version() {
  const page = await storePage("save_in_place");

  await AITab.saveEdits("save_in_place", {
    updatedAt: page.updatedAt,
    title: NEW_TITLE,
    order: [PLAN, SUMMARY],
  });

  const stored = await AITabStore.getBySlug("save_in_place");
  Assert.deepEqual(
    await AITabStore.getVersionsBySlug("save_in_place"),
    [1],
    "No version is added"
  );
  Assert.equal(stored.uuid, page.uuid, "The version is rewritten in place");
  Assert.equal(stored.title, NEW_TITLE, "The row takes the new title");
  Assert.equal(
    componentOf(stored.components.surface, "header").title,
    NEW_TITLE,
    "The header takes the new title"
  );
  Assert.equal(
    stored.components.metadata.title,
    NEW_TITLE,
    "The metadata takes the new title"
  );
  Assert.deepEqual(
    componentOf(stored.components.surface, "root").children,
    ["plan", "summary"],
    "The blocks are stored as they were left"
  );
  Assert.deepEqual(
    await readAIStorageDocument("save_in_place"),
    { title: NEW_TITLE, components: stored.components },
    "The ai: origin has the edited page"
  );
});

add_task(async function test_saves_over_the_last_assistant_message() {
  const surface = structuredClone(SURFACE);
  componentOf(surface, "header").title = { path: "/title" };
  componentOf(surface, "plan").items = { path: "/plan" };
  surface.dataModel = {
    title: TITLE,
    plan: [{ date_label: "Friday", title: "Book the tram tour" }],
  };
  const page = await storePage("save_conversation", { surface });
  const before = await ConversationStore.findConversationById(page.toolConvId);

  await AITab.saveEdits("save_conversation", {
    updatedAt: page.updatedAt,
    title: NEW_TITLE,
    order: [STAY],
  });

  const after = await ConversationStore.findConversationById(page.toolConvId);
  Assert.deepEqual(
    after.messages.map(({ id }) => id),
    before.messages.map(({ id }) => id),
    "No message is added or removed"
  );
  const reply = after.messages.findLast(
    ({ role }) => role == MESSAGE_ROLE.ASSISTANT
  );
  const stored = await AITabStore.getBySlug("save_conversation");
  Assert.deepEqual(
    JSON.parse(reply.content),
    stored.components.surface,
    "The last assistant message holds the stored surface"
  );
  Assert.deepEqual(
    stored.components.surface.components.map(({ id }) => id),
    ["root", "header", "stay"],
    "Only the block that was kept is left"
  );
  Assert.deepEqual(
    stored.components.surface.dataModel,
    {},
    "Neither the old title nor the data of a removed block is left"
  );
  Assert.deepEqual(
    after.messages.slice(0, -1).map(({ content }) => content),
    before.messages.slice(0, -1).map(({ content }) => content),
    "The messages before it are left alone"
  );
});

add_task(async function test_saves_a_page_without_a_conversation() {
  const page = await storePage("save_no_conversation", { toolConvId: null });

  await AITab.saveEdits("save_no_conversation", {
    updatedAt: page.updatedAt,
    title: NEW_TITLE,
  });

  Assert.equal(
    (await AITabStore.getBySlug("save_no_conversation")).title,
    NEW_TITLE,
    "The page is saved"
  );
});

add_task(async function test_saves_a_page_that_generation_would_repair() {
  const surface = structuredClone(SURFACE);
  componentOf(surface, "summary").image = {
    src: "https://example.com/lisbon.jpg",
  };
  const page = await storePage("save_repaired", { surface });

  await AITab.saveEdits("save_repaired", {
    updatedAt: page.updatedAt,
    title: NEW_TITLE,
  });

  const stored = await AITabStore.getBySlug("save_repaired");
  Assert.equal(stored.title, NEW_TITLE, "The page is saved");
  Assert.equal(
    componentOf(stored.components.surface, "summary").image_position,
    "left",
    "The image is given the side the catalog now asks for"
  );
});

add_task(async function test_refuses_a_page_written_since() {
  const page = await storePage("save_stale");
  await AITab.saveEdits("save_stale", {
    updatedAt: page.updatedAt,
    title: "Saved meanwhile",
  });

  await Assert.rejects(
    AITab.saveEdits("save_stale", {
      updatedAt: page.updatedAt,
      title: NEW_TITLE,
    }),
    /has changed since it was edited/,
    "Edits to a version that has been written since are refused"
  );
  Assert.equal(
    (await AITabStore.getBySlug("save_stale")).title,
    "Saved meanwhile",
    "The page keeps what was saved meanwhile"
  );
});

add_task(async function test_refuses_a_page_that_is_not_editable() {
  const page = await storePage("save_digest", {
    pageType: AITAB_PAGE_TYPES.DIGEST,
  });

  await Assert.rejects(
    AITab.saveEdits("save_digest", {
      updatedAt: page.updatedAt,
      title: NEW_TITLE,
    }),
    /cannot be edited/,
    "A page of a type that can't be revised is not saved"
  );
  Assert.equal(
    (await AITabStore.getBySlug("save_digest")).updatedAt,
    page.updatedAt,
    "The page is not written"
  );
});

add_task(async function test_refuses_an_invalid_page() {
  const surface = structuredClone(SURFACE);
  surface.components.push({ id: "sources", component: "SourceLinks" });
  componentOf(surface, "root").children.push("sources");
  const page = await storePage("save_invalid", { surface });

  await Assert.rejects(
    AITab.saveEdits("save_invalid", {
      updatedAt: page.updatedAt,
      title: NEW_TITLE,
    }),
    /do not make a valid page/,
    "A page that fails validation is not saved"
  );

  const stored = await AITabStore.getBySlug("save_invalid");
  Assert.equal(stored.updatedAt, page.updatedAt, "The page is not written");
  const conversation = await ConversationStore.findConversationById(
    page.toolConvId
  );
  Assert.deepEqual(
    JSON.parse(conversation.messages.at(-1).content),
    surface,
    "The conversation is not written"
  );
});
