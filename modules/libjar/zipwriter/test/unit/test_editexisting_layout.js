/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

const CONTENTS = { "a.txt": "aaaa", "b.txt": "bbbb", "c.txt": "cccc" };

function writeArchive() {
  zipW.open(tmpFile, PR_RDWR | PR_CREATE_FILE | PR_TRUNCATE);
  for (let [name, data] of Object.entries(CONTENTS)) {
    addString(name, data);
  }
  zipW.close();
}

// Archives written by other tools don't necessarily list their entries in the
// order of their data.
add_task(async function test_unsorted_central_directory() {
  writeArchive();
  let eocd = await readEOCD();
  let bytes = await IOUtils.read(tmpFile.path);
  let view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let records = [];
  let pos = eocd.cdOffset;
  for (let i = 0; i < eocd.count; i++) {
    let length =
      ZIP_CDS_HEADER_SIZE +
      view.getUint16(pos + 28, true) +
      view.getUint16(pos + 30, true) +
      view.getUint16(pos + 32, true);
    records.push(bytes.slice(pos, pos + length));
    pos += length;
  }
  pos = eocd.cdOffset;
  for (let record of records.reverse()) {
    bytes.set(record, pos);
    pos += record.length;
  }
  await IOUtils.write(tmpFile.path, bytes);
  Assert.deepEqual(
    (await readCentralDirectory()).entries.map(e => e.name),
    ["c.txt", "b.txt", "a.txt"]
  );

  zipW.open(tmpFile, PR_RDWR);
  zipW.removeEntry("a.txt", false);
  zipW.close();

  let zipR = new ZipReader(tmpFile);
  Assert.ok(!zipR.hasEntry("a.txt"));
  zipR.close();
  Assert.equal(readEntry("b.txt"), CONTENTS["b.txt"]);
  Assert.equal(readEntry("c.txt"), CONTENTS["c.txt"]);
});

add_task(async function test_align_corrupt_local_header() {
  writeArchive();
  let bytes = await IOUtils.read(tmpFile.path);
  bytes[0] = 0;
  await IOUtils.write(tmpFile.path, bytes);

  zipW.open(tmpFile, PR_RDWR);
  Assert.throws(
    () => zipW.alignStoredFiles(4096),
    /NS_ERROR_FILE_CORRUPTED/,
    "A local header that can't be read is reported"
  );
  zipW.close();
});
