/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

// Entries that the classic end of central directory record can't count are
// refused, and the archive remains readable.
add_task(async function test_too_many_entries() {
  const MAX_ENTRIES = 0xfffe;
  zipW.open(tmpFile, PR_RDWR | PR_CREATE_FILE | PR_TRUNCATE);
  for (let i = 0; i < MAX_ENTRIES; i++) {
    zipW.addEntryDirectory("d" + i + "/", time * PR_USEC_PER_MSEC, false);
  }
  Assert.throws(
    () => zipW.addEntryDirectory("full/", time * PR_USEC_PER_MSEC, false),
    /NS_ERROR_FILE_TOO_BIG/
  );
  Assert.throws(() => addString("full.txt", "full"), /NS_ERROR_FILE_TOO_BIG/);
  zipW.close();

  let { eocd } = await readCentralDirectory();
  Assert.equal(eocd.count, MAX_ENTRIES);
  let zipR = new ZipReader(tmpFile);
  Assert.ok(zipR.hasEntry("d0/"));
  Assert.ok(zipR.hasEntry("d" + (MAX_ENTRIES - 1) + "/"));
  Assert.ok(!zipR.hasEntry("full/"));
  Assert.ok(!zipR.hasEntry("full.txt"));
  zipR.close();
});
