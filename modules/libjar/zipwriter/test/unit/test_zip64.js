/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

const { NetUtil } = ChromeUtils.importESModule(
  "resource://gre/modules/NetUtil.sys.mjs"
);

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

// Entries of unknown size keep room for a ZIP64 extra field so that their data
// never has to move, which entries of known size don't need.
add_task(async function test_reserved_zip64_room() {
  let source = do_get_file(DATA_DIR + "test.txt");
  let newChannel = () =>
    NetUtil.newChannel({
      uri: ioSvc.newFileURI(source),
      loadUsingSystemPrincipal: true,
    });
  const NONE = Ci.nsIZipWriter.COMPRESSION_NONE;

  zipW.open(tmpFile, PR_RDWR | PR_CREATE_FILE | PR_TRUNCATE);
  zipW.addEntryFile("file.txt", NONE, source, false);
  zipW.addEntryChannel(
    "channel.txt",
    time * PR_USEC_PER_MSEC,
    NONE,
    newChannel(),
    false
  );
  zipW.addEntryChannel(
    "queued_channel.txt",
    time * PR_USEC_PER_MSEC,
    NONE,
    newChannel(),
    true
  );
  addString("stream.txt", "hello");
  addString("queued_stream.txt", "hello", true);
  await processQueue();
  zipW.close();

  let reserved = new Set(["stream.txt", "queued_stream.txt"]);
  let { entries } = await readCentralDirectory();
  Assert.equal(entries.length, 5);
  for (let entry of entries) {
    let local = await readLocalHeader(entry.offset);
    Assert.ok(!local.zip64, entry.name);
    Assert.equal(local.versionNeeded, 20, entry.name);
    Assert.equal(
      local.dataOffset -
        entry.offset -
        ZIP_FILE_HEADER_SIZE -
        entry.name.length,
      ZIP_EXTENDED_TIMESTAMP_SIZE +
        (reserved.has(entry.name) ? ZIP_RESERVED_ZIP64_SIZE : 0),
      `Local extra field of ${entry.name}`
    );
  }
  Assert.equal(readEntry("stream.txt"), "hello");
  Assert.equal(readEntry("queued_stream.txt"), "hello");
  Assert.equal(readEntry("queued_channel.txt").length, source.fileSize);
});
