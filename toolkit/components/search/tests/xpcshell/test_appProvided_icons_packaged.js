/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Tests that icons which are packaged with the application are referenced by
 * the URL of the packaged file, rather than by an object URL.
 */

"use strict";

const PACKAGED_ICONS_URL =
  "resource://app/defaults/settings/main/search-config-icons/";

add_task(async function test_packaged_icons() {
  let client = RemoteSettings("search-config-icons");
  let records = await client.get();
  Assert.greater(records.length, 0, "Should have loaded the packaged records");

  let numPackaged = 0;
  for (let record of records) {
    let url = await ConfigSearchEngine.iconHandler.createIconObjectURL(record);

    let packaged;
    try {
      packaged = await fetch(PACKAGED_ICONS_URL + record.id);
    } catch (ex) {
      Assert.ok(
        !url?.startsWith("resource:"),
        `Should not reference a file that isn't packaged for ${record.id}`
      );
      continue;
    }

    if (record.attachment.mimetype == "image/svg+xml") {
      Assert.ok(
        url.startsWith("blob:"),
        `Should have an object URL for the SVG icon ${record.id}`
      );
      continue;
    }

    numPackaged++;
    Assert.equal(
      url,
      PACKAGED_ICONS_URL + record.id,
      `Should have the URL of the packaged icon ${record.id}`
    );
    Assert.deepEqual(
      new Uint8Array(await (await fetch(url)).arrayBuffer()),
      new Uint8Array(await packaged.arrayBuffer()),
      "Should have received the data of the packaged icon"
    );
  }

  Assert.greater(numPackaged, 0, "Should have tested packaged icons");
});
