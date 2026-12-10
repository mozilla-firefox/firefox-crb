/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

// More entries than fit in the classic end of central directory record.
add_task(async function test_many_entries() {
  const COUNT = 0x10000 + 5;
  zipW.open(tmpFile, PR_RDWR | PR_CREATE_FILE | PR_TRUNCATE);
  for (let i = 0; i < COUNT; i++) {
    zipW.addEntryDirectory("d" + i + "/", time * PR_USEC_PER_MSEC, false);
  }
  zipW.close();

  let { eocd, entries } = await readCentralDirectory();
  Assert.ok(eocd.zip64);
  Assert.equal(eocd.eocdCount, 0xffff);
  Assert.equal(eocd.count, COUNT);
  Assert.equal(entries.length, COUNT);
  Assert.equal(entries[0].name, "d0/");
  Assert.equal(entries[COUNT - 1].name, "d" + (COUNT - 1) + "/");
  Assert.ok(!entries[0].zip64);

  // The ZIP64 records must be read back when reopening.
  zipW.open(tmpFile, PR_RDWR);
  Assert.ok(zipW.hasEntry("d0/"));
  Assert.ok(zipW.hasEntry("d" + (COUNT - 1) + "/"));
  addString("extra.txt", "hello");
  zipW.close();

  ({ eocd, entries } = await readCentralDirectory());
  Assert.ok(eocd.zip64);
  Assert.equal(eocd.count, COUNT + 1);
  Assert.equal(entries[COUNT].name, "extra.txt");
  Assert.equal(entries[COUNT].usize, 5);

  // Dropping back under the limit returns to the classic format.
  zipW.open(tmpFile, PR_RDWR | PR_CREATE_FILE | PR_TRUNCATE);
  addString("small.txt", "hello");
  zipW.close();
  ({ eocd } = await readCentralDirectory());
  Assert.ok(!eocd.zip64);
  Assert.equal(eocd.count, 1);
});
