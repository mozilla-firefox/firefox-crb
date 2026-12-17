const { BlocklistPrivate } = ChromeUtils.importESModule(
  "resource://gre/modules/Blocklist.sys.mjs"
);

let client;

async function createRecords(records) {
  const withId = records.map((record, i) => ({
    id: `record-${i}`,
    ...record,
  }));
  // Prevent packaged dump to be loaded with high collection timestamp
  return client.db.importChanges({}, Date.now(), withId);
}

add_setup(() => {
  AddonTestUtils.createAppInfo(
    "xpcshell@tests.mozilla.org",
    "XPCShell",
    "58",
    ""
  );
  // This will initialize the remote settings client for the gfx blocklist,
  // with its specific options etc.
  BlocklistPrivate.GfxBlocklistRS._ensureInitialized();
  client = BlocklistPrivate.GfxBlocklistRS._client;
});

// Regression test for https://bugzilla.mozilla.org/show_bug.cgi?id=1649872
add_task(async function test_supports_filter_expressions() {
  await createRecords([
    {
      blockID: "g-true",
      filter_expression: 'env.appinfo.ID == "xpcshell@tests.mozilla.org"',
    },
    {
      blockID: "g-false",
      filter_expression: "1 == 2",
    },
  ]);

  const list = await client.get();
  deepEqual(
    list.map(r => r.blockID),
    ["g-true"]
  );
});

add_task(async function test_filters_on_version_range_max_version() {
  await client.db.clear();
  await createRecords([
    {
      blockID: "g-old",
      versionRange: { minVersion: 0, maxVersion: "0.1" },
    },
    {
      blockID: "g-any",
      versionRange: { minVersion: 0, maxVersion: "*" },
    },
    {
      blockID: "g-wildcard-below",
      versionRange: { minVersion: "", maxVersion: "57.*" },
    },
    {
      blockID: "g-wildcard-same",
      versionRange: { minVersion: "", maxVersion: "58.*" },
    },
    {
      blockID: "g-exact-below",
      versionRange: { minVersion: "", maxVersion: "57.9" },
    },
    {
      blockID: "g-exact-same",
      versionRange: { minVersion: "58.0", maxVersion: "58.0" },
    },
    {
      blockID: "g-min-above-app",
      versionRange: { minVersion: "100.0", maxVersion: "*" },
    },
  ]);

  const list = await client.get();
  deepEqual(
    list.map(r => r.blockID).sort(),
    ["g-any", "g-exact-same", "g-min-above-app", "g-wildcard-same"],
    "Only records whose maxVersion is at or above the app version are kept"
  );
});

add_task(async function test_jexl_prevails_over_version_range() {
  await client.db.clear();
  await createRecords([
    {
      blockID: "g-true-jexl-old",
      filter_expression: "1 == 1",
      versionRange: { minVersion: 0, maxVersion: "0.1" },
    },
    {
      blockID: "g-false-jexl-any",
      filter_expression: "1 == 2",
      versionRange: { minVersion: 0, maxVersion: "*" },
    },
  ]);

  const list = await client.get();
  deepEqual(
    list.map(r => r.blockID),
    ["g-true-jexl-old"],
    "filter_expression decides, whatever versionRange.maxVersion says"
  );
});

// Covers the current behavior on the record
// 80366b54-4a61-4aa9-af07-15c43abe4684 (WEBRENDER, Linux) in
// services/settings/dumps/blocklists/gfx.json. The filter only defaults an
// undefined maxVersion to "*", and an empty one compares lower than any app
// version, so the record is dropped before the "*" fallback in
// GfxBlocklistRS.checkForEntries can apply.
//
// TODO: find who can confirm if this wasn't the expected behavior for the
// 80366b54-4a61-4aa9-af07-15c43abe4684 record (see bug 1831598).
add_task(async function test_empty_max_version_is_filtered_out() {
  await client.db.clear();
  await createRecords([
    {
      blockID: "g-empty-max",
      versionRange: { minVersion: "", maxVersion: "" },
    },
    // Control record, to tell the filter dropping g-empty-max apart from an empty result.
    {
      blockID: "g-any",
      versionRange: { minVersion: "", maxVersion: "*" },
    },
  ]);

  const list = await client.get();
  deepEqual(
    list.map(r => r.blockID),
    ["g-any"],
    "An empty maxVersion is not treated as unbounded by the target app filter"
  );
});
