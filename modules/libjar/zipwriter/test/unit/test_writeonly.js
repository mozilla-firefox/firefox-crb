/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

// An archive that can't be read can still be written from scratch.
add_task(function test_write_only_archive() {
  tmpFile.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o200);

  zipW.open(tmpFile, PR_WRONLY | PR_TRUNCATE);
  addString("a.txt", "hello");
  zipW.close();

  tmpFile.permissions = 0o600;
  Assert.equal(readEntry("a.txt"), "hello");
});
