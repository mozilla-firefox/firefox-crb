/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

// Removing an entry from the queue must not move all of the data that follows
// it from a single event.
add_task(async function test_removal_yields() {
  const BIG = "0123456789abcdef".repeat(256 * 1024);
  zipW.open(tmpFile, PR_RDWR | PR_CREATE_FILE | PR_TRUNCATE);
  addString("first.txt", "first");
  addString("big.bin", BIG);
  addString("last.txt", "last");
  zipW.close();

  zipW.open(tmpFile, PR_RDWR);
  zipW.removeEntry("first.txt", true);
  let done = processQueue();
  let inQueue = await new Promise(resolve =>
    Services.tm.dispatchToMainThread(() => resolve(zipW.inQueue))
  );
  await done;
  Assert.ok(inQueue, "Other events run while the data is being moved");
  zipW.close();

  let zipR = new ZipReader(tmpFile);
  Assert.ok(!zipR.hasEntry("first.txt"));
  zipR.close();
  Assert.equal(readEntry("big.bin"), BIG);
  Assert.equal(readEntry("last.txt"), "last");
});
