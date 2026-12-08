const TEST_URL =
  "https://example.com/browser/toolkit/components/messaging-system/schemas/TriggerActionSchemas/test/browser/index.md";

const { ASRouterTriggerListeners } = ChromeUtils.importESModule(
  "resource:///modules/asrouter/ASRouterTriggerListeners.sys.mjs"
);

function getHeadingsFromDocs(docs) {
  const re = /### `(\w+)`/g;
  const found = [];
  let match = 1;
  while (match) {
    match = re.exec(docs);
    if (match) {
      found.push(match[1]);
    }
  }
  return found;
}

add_task(async function test_trigger_docs() {
  let request = await fetch(TEST_URL, { credentials: "omit" });
  let docs = await request.text();
  let headings = getHeadingsFromDocs(docs);
  for (let triggerName of ASRouterTriggerListeners.keys()) {
    Assert.ok(
      headings.includes(triggerName),
      `${triggerName} not found in TriggerActionSchemas/index.md`
    );
  }
});

add_task(async function test_trigger_ids_match() {
  let commonSchema = await (
    await fetch("resource://testing-common/FxMSCommon.schema.json")
  ).json();
  let triggerIds = commonSchema.$defs.Trigger.properties.id.enum;

  for (let triggerName of ASRouterTriggerListeners.keys()) {
    Assert.ok(
      triggerIds.includes(triggerName),
      `${triggerName} not found in the FxMSCommon.schema.json Trigger.id enum`
    );
  }

  let triggerSchema = await (
    await fetch("resource://testing-common/TriggerActionSchemas.json")
  ).json();
  let schemaIds = triggerSchema.definitions.TriggerActionSchemas.anyOf.map(
    s => s.properties.id.enum[0]
  );

  let request = await fetch(TEST_URL, { credentials: "omit" });
  let headings = getHeadingsFromDocs(await request.text());

  for (let triggerId of triggerIds) {
    Assert.ok(
      schemaIds.includes(triggerId),
      `${triggerId} not found in TriggerActionSchemas.json`
    );
    Assert.ok(
      headings.includes(triggerId),
      `${triggerId} not found in TriggerActionSchemas/index.md`
    );
  }
  Assert.equal(
    schemaIds.length,
    triggerIds.length,
    "TriggerActionSchemas.json has as many ids as the Trigger.id enum"
  );
  Assert.equal(
    headings.length,
    triggerIds.length,
    "TriggerActionSchemas/index.md has as many ids as the Trigger.id enum"
  );
});
