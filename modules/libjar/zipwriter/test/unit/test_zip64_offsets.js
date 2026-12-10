/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

const BIG_NAME = "big.bin";
const BIG_SIZE = FOUR_GIB + 64 * 1024;
const BIG_CRC = 0x12345678;
const DOS_DATE = 0x3821; // Jan 1st 2008
const FILE_ATTRS = 0x81a40000;

class ByteWriter {
  constructor() {
    this.bytes = [];
  }
  u16(v) {
    this.bytes.push(v & 0xff, (v >>> 8) & 0xff);
  }
  u32(v) {
    this.u16(v & 0xffff);
    this.u16(v >>> 16);
  }
  u64(v) {
    this.u32(v % FOUR_GIB);
    this.u32(Math.floor(v / FOUR_GIB));
  }
  string(s) {
    for (let i = 0; i < s.length; i++) {
      this.bytes.push(s.charCodeAt(i));
    }
  }
}

// Writes an archive holding a single stored entry larger than 4 GiB, made of
// zeroes that are left as a hole in a sparse file. Returns where the central
// directory starts. Without `localZip64`, the local header leaves the sizes to
// a data descriptor, as streaming writers do.
function createLargeArchive(localZip64 = true) {
  let header = new ByteWriter();
  header.u32(ZIP_FILE_HEADER_SIGNATURE);
  header.u16(45);
  header.u16(localZip64 ? 0x800 : 0x808);
  header.u16(ZIP_METHOD_STORE);
  header.u16(0);
  header.u16(DOS_DATE);
  header.u32(localZip64 ? BIG_CRC : 0);
  header.u32(localZip64 ? 0xffffffff : 0);
  header.u32(localZip64 ? 0xffffffff : 0);
  header.u16(BIG_NAME.length);
  header.u16(localZip64 ? 20 : 0);
  header.string(BIG_NAME);
  if (localZip64) {
    header.u16(ZIP64_EXTRA_TAG);
    header.u16(16);
    header.u64(BIG_SIZE);
    header.u64(BIG_SIZE);
  }

  let cdOffset = header.bytes.length + BIG_SIZE;
  let tail = new ByteWriter();
  tail.u32(ZIP_CDS_SIGNATURE);
  tail.u16(0x0317);
  tail.u16(45);
  tail.u16(localZip64 ? 0x800 : 0x808);
  tail.u16(ZIP_METHOD_STORE);
  tail.u16(0);
  tail.u16(DOS_DATE);
  tail.u32(BIG_CRC);
  tail.u32(0xffffffff);
  tail.u32(0xffffffff);
  tail.u16(BIG_NAME.length);
  tail.u16(20);
  tail.u16(0);
  tail.u16(0);
  tail.u16(0);
  tail.u32(FILE_ATTRS);
  tail.u32(0);
  tail.string(BIG_NAME);
  tail.u16(ZIP64_EXTRA_TAG);
  tail.u16(16);
  tail.u64(BIG_SIZE);
  tail.u64(BIG_SIZE);
  let cdSize = tail.bytes.length;

  tail.u32(ZIP64_EOCDR_SIGNATURE);
  tail.u64(ZIP64_EOCDR_SIZE - 12);
  tail.u16(0x0300 + 45);
  tail.u16(45);
  tail.u32(0);
  tail.u32(0);
  tail.u64(1);
  tail.u64(1);
  tail.u64(cdSize);
  tail.u64(cdOffset);
  tail.u32(ZIP64_LOCATOR_SIGNATURE);
  tail.u32(0);
  tail.u64(cdOffset + cdSize);
  tail.u32(1);
  tail.u32(ZIP_EOCDR_SIGNATURE);
  tail.u16(0);
  tail.u16(0);
  tail.u16(1);
  tail.u16(1);
  tail.u32(cdSize);
  tail.u32(0xffffffff);
  tail.u16(0);

  let stream = Cc["@mozilla.org/network/file-output-stream;1"].createInstance(
    Ci.nsIFileOutputStream
  );
  stream.init(tmpFile, PR_WRONLY | PR_CREATE_FILE | PR_TRUNCATE, 0o644, 0);
  let binary = Cc["@mozilla.org/binaryoutputstream;1"].createInstance(
    Ci.nsIBinaryOutputStream
  );
  binary.setOutputStream(stream);
  binary.writeByteArray(header.bytes);
  stream
    .QueryInterface(Ci.nsISeekableStream)
    .seek(Ci.nsISeekableStream.NS_SEEK_SET, cdOffset);
  binary.writeByteArray(tail.bytes);
  binary.close();
  return cdOffset;
}

// Entries added after the 4 GiB mark need 64-bit offsets, and writing their
// headers must not touch the data of the earlier entries.
add_task(async function test_entries_past_4gib() {
  let bigEnd = createLargeArchive();

  zipW.open(tmpFile, PR_RDWR);
  Assert.ok(zipW.hasEntry(BIG_NAME));
  Assert.equal(zipW.getEntry(BIG_NAME).realSize, 0xffffffff);
  addString("after.txt", "hello");
  zipW.addEntryDirectory("dir/", time * PR_USEC_PER_MSEC, false);
  addString("queued.txt", "queued", true);
  await processQueue();
  zipW.close();

  let { eocd, entries } = await readCentralDirectory();
  Assert.ok(eocd.zip64);
  Assert.equal(eocd.eocdCdOffset, 0xffffffff);
  Assert.deepEqual(
    entries.map(e => e.name),
    [BIG_NAME, "after.txt", "dir/", "queued.txt"]
  );

  let [big, ...added] = entries;
  Assert.equal(big.offset, 0);
  Assert.equal(big.usize, BIG_SIZE);
  Assert.equal(big.csize, BIG_SIZE);
  Assert.equal(big.crc, BIG_CRC);
  Assert.deepEqual(big.zip64Fields, ["usize", "csize"]);

  let expected = { "after.txt": "hello", "dir/": "", "queued.txt": "queued" };
  let offset = bigEnd;
  for (let entry of added) {
    Assert.equal(entry.offset, offset, `${entry.name} follows the last entry`);
    Assert.deepEqual(entry.zip64Fields, ["offset"]);
    Assert.equal(entry.versionNeeded, 45);
    let local = await readLocalHeader(entry.offset);
    Assert.equal(local.name, entry.name);
    Assert.ok(!local.zip64);
    Assert.equal(local.versionNeeded, 45);
    Assert.equal(local.crc, entry.crc);
    Assert.equal(local.csize, entry.csize);
    let data = expected[entry.name];
    Assert.equal(entry.csize, data.length);
    if (data.length) {
      let view = await readRange(local.dataOffset, data.length);
      Assert.equal(view.string(local.dataOffset, data.length), data);
    }
    offset = local.dataOffset + entry.csize;

    // This is where the header would have landed had the offset wrapped.
    let wrapped = await readRange(entry.offset % FOUR_GIB, 64);
    Assert.ok(
      wrapped.bytes(entry.offset % FOUR_GIB, 64).every(b => b == 0),
      `The data of ${BIG_NAME} is untouched by ${entry.name}`
    );
  }
  Assert.equal(eocd.cdOffset, offset);

  // Removing the large entry pulls everything back under 4 GiB.
  zipW.open(tmpFile, PR_RDWR);
  zipW.removeEntry(BIG_NAME, true);
  await processQueue();
  zipW.close();

  ({ eocd, entries } = await readCentralDirectory());
  Assert.ok(!eocd.zip64);
  Assert.deepEqual(
    entries.map(e => e.name),
    ["after.txt", "dir/", "queued.txt"]
  );
  Assert.equal(entries[0].offset, 0);
  Assert.ok(entries.every(e => !e.zip64));
  Assert.less((await IOUtils.stat(tmpFile.path)).size, 1024);
  Assert.equal(readEntry("after.txt"), "hello");
  Assert.equal(readEntry("queued.txt"), "queued");
});

// The local header of a large entry that has no room for its 64-bit sizes
// can't be rewritten, so aligning leaves it alone.
add_task(async function test_align_large_entry_without_local_zip64() {
  let cdOffset = createLargeArchive(false);
  let before = await readLocalHeader(0);

  zipW.open(tmpFile, PR_RDWR);
  zipW.alignStoredFiles(4096);
  zipW.close();

  let local = await readLocalHeader(0);
  Assert.equal(local.dataOffset, before.dataOffset);
  Assert.equal(local.usize, 0);
  let { eocd, entries } = await readCentralDirectory();
  Assert.equal(eocd.cdOffset, cdOffset);
  Assert.equal(entries[0].usize, BIG_SIZE);
});
