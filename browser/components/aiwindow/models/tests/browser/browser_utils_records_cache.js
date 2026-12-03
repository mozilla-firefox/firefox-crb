/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { getRemoteRecords } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs"
);

add_task(async function test_getRemoteRecords_releases_cache_once_idle() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.smartwindow.promptRecords.idleMs", 0]],
  });
  let published = [{ id: "before" }];
  const get = await PromptRecordsTestUtils.serve(() => published);
  get.resetHistory();

  try {
    published = [{ id: "after" }];
    let records;
    await TestUtils.waitForCondition(async () => {
      records = await getRemoteRecords();
      return records[0].id === "after";
    }, "Wait for the records cache to be released after going idle");

    Assert.equal(
      records[0].id,
      "after",
      "Going idle releases the records rather than holding them for the session"
    );
    Assert.equal(
      get.callCount,
      1,
      "The released cache costs exactly one re-read"
    );
  } finally {
    await PromptRecordsTestUtils.restore();
    await SpecialPowers.popPrefEnv();
  }
});

add_task(async function test_getRemoteRecords_keeps_cache_while_active() {
  const get = await PromptRecordsTestUtils.serve([{ id: "cached" }]);
  get.resetHistory();

  try {
    await getRemoteRecords();
    await getRemoteRecords();

    Assert.equal(
      get.callCount,
      0,
      "Repeat reads inside one turn share the records the sync read"
    );
  } finally {
    await PromptRecordsTestUtils.restore();
  }
});
