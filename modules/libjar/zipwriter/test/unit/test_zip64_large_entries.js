/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

const SIZE = FOUR_GIB + 1024 * 1024;

async function checkLargeEntry(name) {
  let { eocd, entries } = await readCentralDirectory();
  Assert.ok(!eocd.zip64);
  Assert.equal(entries.length, 2);

  let big = entries[0];
  Assert.equal(big.name, name);
  Assert.ok(big.zip64);
  Assert.equal(big.versionNeeded, 45);
  Assert.equal(big.method, ZIP_METHOD_DEFLATE);
  Assert.equal(big.usize, SIZE);
  Assert.less(big.csize, FOUR_GIB);

  let local = await readLocalHeader(big.offset);
  Assert.ok(local.zip64);
  Assert.equal(local.versionNeeded, 45);
  Assert.equal(local.usize, SIZE);
  Assert.equal(local.csize, big.csize);
  Assert.equal(local.crc, big.crc);

  let small = entries[1];
  Assert.equal(small.name, "after.txt");
  Assert.ok(!small.zip64);
  Assert.equal(small.offset, local.dataOffset + big.csize);
  let smallLocal = await readLocalHeader(small.offset);
  Assert.ok(!smallLocal.zip64);
  Assert.equal(smallLocal.usize, 5);

  // Reopening must recover the 64-bit sizes and keep the archive intact.
  zipW.open(tmpFile, PR_RDWR);
  Assert.ok(zipW.hasEntry(name));
  let entry = zipW.getEntry(name);
  Assert.equal(entry.realSize, 0xffffffff);
  Assert.equal(entry.CRC32, big.crc);
  zipW.comment = "reopened";
  zipW.close();

  let reread = (await readCentralDirectory()).entries;
  Assert.equal(reread[0].usize, SIZE);
  Assert.equal(reread[0].csize, big.csize);
  Assert.equal(reread[0].crc, big.crc);
  Assert.equal(reread[1].offset, small.offset);
}

// An entry whose uncompressed size exceeds 4 GiB, with its size known upfront.
add_task(async function test_large_file_entry() {
  let source = createSparseFile("zip64-source.bin", SIZE);

  zipW.open(tmpFile, PR_RDWR | PR_CREATE_FILE | PR_TRUNCATE);
  zipW.addEntryFile(
    "big.bin",
    Ci.nsIZipWriter.COMPRESSION_FASTEST,
    source,
    false
  );
  addString("after.txt", "hello");
  zipW.close();

  await checkLargeEntry("big.bin");
  source.remove(false);
});

// An entry whose uncompressed size exceeds 4 GiB but whose size is not known
// before its data has been written.
add_task(async function test_large_stream_entry() {
  let source = createSparseFile("zip64-source.bin", SIZE);
  let stream = Cc["@mozilla.org/network/file-input-stream;1"].createInstance(
    Ci.nsIFileInputStream
  );
  stream.init(source, -1, -1, 0);

  zipW.open(tmpFile, PR_RDWR | PR_CREATE_FILE | PR_TRUNCATE);
  zipW.addEntryStream(
    "big.bin",
    time * PR_USEC_PER_MSEC,
    Ci.nsIZipWriter.COMPRESSION_FASTEST,
    stream,
    false
  );
  stream.close();
  addString("after.txt", "hello");
  zipW.close();

  await checkLargeEntry("big.bin");
  source.remove(false);
});

// Same as above but going through the background queue.
add_task(async function test_large_queued_entry() {
  let source = createSparseFile("zip64-source.bin", SIZE);

  zipW.open(tmpFile, PR_RDWR | PR_CREATE_FILE | PR_TRUNCATE);
  zipW.addEntryFile(
    "big.bin",
    Ci.nsIZipWriter.COMPRESSION_FASTEST,
    source,
    true
  );
  addString("after.txt", "hello", true);
  await processQueue();
  zipW.close();

  await checkLargeEntry("big.bin");
  source.remove(false);
});
