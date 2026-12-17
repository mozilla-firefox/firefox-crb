/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { formatHistoryTitle, getRecentHistory, readPlacesActivity } =
  ChromeUtils.importESModule(
    "moz-src:///browser/components/aiwindow/models/memories/MemoriesHistorySource.sys.mjs"
  );
const cutoff = 1_700_000_000_000;
const end = cutoff + 4 * 60 * 60 * 1000;

add_task(async function test_places_activity() {
  const base = "https://activity.example/";
  const visitTimes = [
    ["context", cutoff - 1],
    ["exact", cutoff],
    ["near", cutoff + 100],
    ["ambiguous", cutoff + 2000],
    ["ambiguous", cutoff + 2400],
    ["resume", cutoff - 6000],
    ["end", end],
  ];
  await PlacesTestUtils.addVisits(
    visitTimes.map(([page, time]) => ({
      url: base + page,
      visitDate: new Date(time),
    }))
  );
  const metadata = [
    ["context", cutoff - 1, cutoff + 50],
    ["exact", cutoff, cutoff + 50],
    ["exact", cutoff + 4, cutoff + 50],
    ["near", cutoff + 104, cutoff + 150],
    ["ambiguous", cutoff + 2150, cutoff + 3000],
    ["resume", cutoff - 5000, cutoff + 20],
    ["end", end, end],
  ];
  for (const [page, createdAt] of metadata) {
    await insertPlacesMetadata(base + page, createdAt, 40);
  }
  await PlacesUtils.withConnectionWrapper(
    "activity-test-metadata",
    async db => {
      for (const [page, createdAt, updatedAt] of metadata) {
        await db.execute(
          `UPDATE moz_places_metadata SET updated_at = :updatedAt
         WHERE created_at = :createdAt
           AND place_id = (SELECT id FROM moz_places WHERE url = :url)`,
          { updatedAt, createdAt, url: base + page }
        );
      }
    }
  );
  const { visits, interactions } = await readPlacesActivity(cutoff, end);
  const db = await PlacesUtils.promiseDBConnection();
  const visitKeys = await db.execute(
    `SELECT CAST(id AS TEXT) AS key FROM moz_historyvisits
     WHERE visit_date >= :cutoff AND visit_date < :end ORDER BY visit_date`,
    { cutoff: cutoff * 1000, end: end * 1000 }
  );
  Assert.deepEqual(
    visits.map(({ id }) => id),
    visitKeys.map(row => row.getResultByName("key"))
  );
  Assert.deepEqual(
    visits.map(({ anchorMs }) => anchorMs - cutoff),
    [0, 100, 2000, 2400]
  );

  const storedInteractions = new Map(
    (
      await db.execute(
        "SELECT created_at, CAST(id AS TEXT) AS key FROM moz_places_metadata"
      )
    ).map(row => [
      row.getResultByName("created_at"),
      row.getResultByName("key"),
    ])
  );
  Assert.deepEqual(
    interactions.map(({ id, createdAt, anchorMs }) => [
      id,
      createdAt - cutoff,
      anchorMs - cutoff,
    ]),
    [
      [storedInteractions.get(cutoff - 5000), -5000, 20],
      [storedInteractions.get(cutoff), 0, 0],
      [storedInteractions.get(cutoff + 4), 4, 4],
      [storedInteractions.get(cutoff + 104), 104, 100],
      [storedInteractions.get(cutoff + 2150), 2150, 2150],
    ]
  );
  Assert.deepEqual(
    interactions.map(({ attachedVisitId }) => attachedVisitId),
    [null, visits[0].id, null, visits[1].id, null]
  );
  await PlacesUtils.history.clear();
});

add_task(async function test_prepared_places_lineage() {
  const base = "https://lineage.example/";
  const fixture = [
    ["root", -10000, "root", null],
    ["other-parent", -8000, "parent", null],
    ["parent", -5000, "parent", "root"],
    ["first-child", 0, "first", "parent"],
    ["redirect-source", 10, "source", "parent"],
    ["redirect-target", 20, "target", "redirect-source", "REDIRECT_TEMPORARY"],
    ["no-parent", 30, "download", "missing", "DOWNLOAD"],
    ["end", end - cutoff, "end", null],
  ];
  await PlacesTestUtils.addVisits(
    fixture.map(([, offset, page, , transition]) => ({
      url: base + page,
      visitDate: new Date(cutoff + offset),
      title: "Recorded " + page,
      transition: PlacesUtils.history["TRANSITION_" + (transition ?? "LINK")],
    }))
  );
  await insertPlacesMetadata(base + "first", cutoff, 10);
  const visitKeys = new Map();
  let referrerPlaceId;
  await PlacesUtils.withConnectionWrapper("seed-activity-lineage", async db => {
    const rows = await db.execute(
      `SELECT CAST(id AS TEXT) AS id, CAST(place_id AS TEXT) AS place_id, visit_date
       FROM moz_historyvisits`
    );
    const byTime = new Map(
      rows.map(row => [row.getResultByName("visit_date") / 1000, row])
    );
    for (const [key, offset] of fixture) {
      visitKeys.set(key, byTime.get(cutoff + offset).getResultByName("id"));
    }
    visitKeys.set("missing", "9007199254740993");
    for (const [key, , , parent] of fixture) {
      if (parent) {
        await db.execute(
          "UPDATE moz_historyvisits SET from_visit = :parent WHERE id = :id",
          { id: visitKeys.get(key), parent: visitKeys.get(parent) }
        );
      }
    }
    referrerPlaceId = byTime.get(cutoff - 5000).getResultByName("place_id");
    const firstPlaceId = byTime.get(cutoff).getResultByName("place_id");
    await db.execute(
      "UPDATE moz_places_metadata SET referrer_place_id = :referrer WHERE place_id = :id",
      { id: firstPlaceId, referrer: referrerPlaceId }
    );
  });

  const { visits, interactions } = await readPlacesActivity(cutoff, end);
  const byId = new Map(visits.map(visit => [visit.id, visit]));
  const root = byId.get(visitKeys.get("root"));
  const parent = byId.get(visitKeys.get("parent"));
  const first = byId.get(visitKeys.get("first-child"));
  const source = byId.get(visitKeys.get("redirect-source"));
  const download = byId.get(visitKeys.get("no-parent"));
  Assert.ok(root.contextOnly && parent.contextOnly);
  Assert.equal(parent.parentVisitId, root.id);
  Assert.equal(first.parentVisitId, parent.id);
  Assert.equal(
    source.parentVisitId,
    parent.id,
    "Both children share the stored parent"
  );
  Assert.ok(source.redirectSource);
  Assert.equal(
    visits.filter(visit => visit.redirectSource).length,
    1,
    "Only the parent of a redirect is a redirect source"
  );
  Assert.equal(download.parentVisitId, visitKeys.get("missing"));
  Assert.equal(first.title, "Recorded first");
  Assert.equal(interactions[0].referrerPlaceId, referrerPlaceId);
  Assert.ok(!byId.has(visitKeys.get("end")));
  Assert.ok(!byId.has(visitKeys.get("other-parent")));
  await PlacesUtils.history.clear();
});

add_task(async function test_visit_ignores_input_history() {
  const url = "https://www.google.com/search?q=lisbon+hotel";
  const noQuery = "https://www.google.com/search";
  await PlacesTestUtils.addVisits({ url, visitDate: new Date(cutoff) });
  await PlacesTestUtils.addVisits({
    url: noQuery,
    visitDate: new Date(cutoff + 1),
  });
  await insertPlacesMetadata(url, cutoff, 6000);
  await PlacesUtils.withConnectionWrapper("seed-address-inputs", async db => {
    for (const input of ["lisbon", "hotels"]) {
      await db.execute(
        `INSERT INTO moz_inputhistory (place_id, input, use_count)
         SELECT id, :input, 1 FROM moz_places WHERE url = :url`,
        { input, url }
      );
    }
    await db.execute(
      `INSERT INTO moz_inputhistory (place_id, input, use_count)
       SELECT id, 'invented query', 1 FROM moz_places WHERE url = :url`,
      { url: noQuery }
    );
  });
  const { visits, interactions } = await readPlacesActivity(cutoff, end);
  Assert.equal(visits.length, 2);
  Assert.equal(interactions.length, 1);
  Assert.ok(Number.isFinite(visits[0].urlHash));
  Assert.equal(visits[0].urlHash, interactions[0].urlHash);
  Assert.equal(visits[0].searchQuery, "lisbon hotel");
  Assert.equal(visits[1].searchQuery, null);
  await PlacesUtils.history.clear();
});

add_task(async function test_search_and_title_match_legacy_history() {
  const url =
    "https://www.google.co.uk/search?q=ignored&search_query=train+times";
  await PlacesUtils.history.insert({
    url,
    title: "  Train     times  ",
    visits: [{ date: new Date(cutoff) }],
  });
  const { visits } = await readPlacesActivity(cutoff, end);
  const [legacy] = await getRecentHistory({ sinceMicros: cutoff * 1000 });

  Assert.equal(visits[0].searchQuery, "train times");
  Assert.equal(visits[0].searchQuery, legacy.searchQuery);
  Assert.equal(
    formatHistoryTitle(visits[0].title, new URL(url).host),
    legacy.title
  );
  await PlacesUtils.history.clear();
});

add_task(async function test_prepared_browsing_evidence() {
  const urls = [
    "https://article.example/guide#first",
    "https://article.example/guide#second",
    "https://www.google.co.uk/search?q=topic+one#results",
    "https://search.yahoo.com/search?p=ignored",
    "https://article.example/query?q=not+a+search",
  ];
  await PlacesTestUtils.addVisits(
    urls.map((url, i) => ({ url, visitDate: new Date(cutoff + i + 1) }))
  );
  await PlacesUtils.withConnectionWrapper("seed-activity-titles", async db => {
    await db.execute("UPDATE moz_places SET title = NULL");
  });
  const { visits } = await readPlacesActivity(cutoff, end);
  Assert.deepEqual(
    visits.map(({ url }) => url),
    urls
  );
  Assert.deepEqual(
    visits.map(({ anchorMs }) => anchorMs - cutoff),
    [1, 2, 3, 4, 5]
  );
  Assert.notEqual(visits[0].id, visits[1].id);
  Assert.equal(visits[0].pageURL, "https://article.example/guide");
  Assert.equal(visits[0].pageURL, visits[1].pageURL);
  Assert.equal(visits[2].searchQuery, "topic one");
  Assert.equal(visits[3].searchQuery, null);
  Assert.equal(visits[4].searchQuery, null);
  await PlacesUtils.history.clear();
});

add_task(async function test_attachment_tie_breaks_by_key() {
  const url = "https://attachment.example/";
  await PlacesTestUtils.addVisits({ url, visitDate: new Date(cutoff + 500) });
  await insertPlacesMetadata(url, cutoff + 600, 30);
  await insertPlacesMetadata(url, cutoff + 400, 10);
  const { visits, interactions } = await readPlacesActivity(cutoff, end);
  const byKey = interactions.toSorted((a, b) => (a.id < b.id ? -1 : 1));
  Assert.equal(byKey[0].attachedVisitId, visits[0].id);
  Assert.equal(byKey[0].anchorMs, cutoff + 500);
  Assert.equal(byKey[1].attachedVisitId, null);
  Assert.equal(byKey[1].anchorMs, byKey[1].createdAt);
  await PlacesUtils.history.clear();
});
