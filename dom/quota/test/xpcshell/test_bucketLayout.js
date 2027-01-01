/**
 * Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/**
 * This test verifies the bucket storage layout
 * (dom.quotaManager.shelfBucketLayout.enabled is set in the manifest): an
 * origin lives in a shelf under storage/shelves that is not named after it,
 * with one bucket directory per kind of data, private browsing origins get
 * their shelves under storage/private-shelves, the origin to shelf mapping
 * survives a storage reset, and clearing removes buckets and empty shelves.
 */

function getShelfDirectories(isPrivate = false) {
  const shelvesDir = getRelativeFile(
    isPrivate ? "storage/private-shelves" : "storage/shelves"
  );
  if (!shelvesDir.exists()) {
    return [];
  }

  const result = [];
  for (const entry of shelvesDir.directoryEntries) {
    if (entry.isDirectory()) {
      result.push(entry);
    }
  }
  return result;
}

function getBucketDirectory(shelfDir, bucketName) {
  const bucketDir = shelfDir.clone();
  bucketDir.append(bucketName);
  return bucketDir;
}

async function testSteps() {
  const principal = getPrincipal("https://foo.example.com");
  const otherPrincipal = getPrincipal("https://bar.example.com");
  const privatePrincipal = getPrincipal("https://foo.example.com", {
    privateBrowsingId: 1,
  });

  info("Clearing");

  let request = clear();
  await requestFinished(request);

  info("Initializing storage and temporary storage");

  request = init();
  await requestFinished(request);

  request = initTemporaryStorage();
  await requestFinished(request);

  ok(
    !getRelativeFile("storage/default").exists(),
    "The default repository directory is not created"
  );

  info("Initializing a temporary origin");

  request = initTemporaryOrigin("default", principal);
  await requestFinished(request);

  let shelfDirs = getShelfDirectories();
  Assert.equal(shelfDirs.length, 1, "One shelf directory exists");

  const shelfDir = shelfDirs[0];
  const shelfName = shelfDir.leafName;
  ok(
    shelfName.startsWith("uuid+++"),
    "Shelf directory is named by a uuid:// storage origin"
  );
  Assert.equal(
    shelfName.length,
    43,
    "Shelf directory name is a sanitized uuid:// origin"
  );
  ok(
    !shelfName.includes("example.com"),
    "Shelf directory name does not contain the origin"
  );
  ok(
    getBucketDirectory(shelfDir, "_default").exists(),
    "Default bucket directory exists"
  );
  ok(
    !getBucketDirectory(shelfDir, "_permanent").exists(),
    "Permanent bucket directory does not exist yet"
  );

  const metadataFile = shelfDir.clone();
  metadataFile.append(".metadata-v2");
  ok(metadataFile.exists(), "The shelf has a .metadata-v2 file");

  const bucketMetadataFile = getBucketDirectory(shelfDir, "_default");
  bucketMetadataFile.append(".metadata-v2");
  ok(!bucketMetadataFile.exists(), "The bucket has no .metadata-v2 file");

  info("Initializing the persistent origin of the same principal");

  request = initPersistentOrigin(principal);
  await requestFinished(request);

  shelfDirs = getShelfDirectories();
  Assert.equal(shelfDirs.length, 1, "Still one shelf directory");
  ok(
    getBucketDirectory(shelfDir, "_permanent").exists(),
    "Permanent bucket directory exists in the same shelf"
  );

  info("Writing data through SimpleDB");

  const database = getSimpleDatabase(principal, "default");

  request = database.open("data");
  await requestFinished(request);

  const dataSize = 4096;

  request = database.write(new ArrayBuffer(dataSize));
  await requestFinished(request);

  request = database.close();
  await requestFinished(request);

  const sdbDir = getBucketDirectory(shelfDir, "_default");
  sdbDir.append("sdb");
  ok(sdbDir.exists(), "SimpleDB client directory exists in the bucket");

  info("Verifying usage");

  request = getOriginUsage(principal);
  let result = await requestFinished(request);
  Assert.greaterOrEqual(
    result.usage,
    dataSize,
    "Usage covers the written data"
  );

  info("Resetting storage");

  request = reset();
  await requestFinished(request);

  info("Reinitializing");

  request = init();
  await requestFinished(request);

  request = initTemporaryStorage();
  await requestFinished(request);

  request = initTemporaryOrigin("default", principal);
  await requestFinished(request);

  shelfDirs = getShelfDirectories();
  Assert.equal(shelfDirs.length, 1, "Mapping was restored, no new shelf");
  Assert.equal(
    shelfDirs[0].leafName,
    shelfName,
    "The same shelf directory is used after a reset"
  );

  request = getOriginUsage(principal);
  result = await requestFinished(request);
  Assert.greaterOrEqual(
    result.usage,
    dataSize,
    "Usage is still reported after a reset"
  );

  info("Reading the data back");

  const database2 = getSimpleDatabase(principal, "default");

  request = database2.open("data");
  await requestFinished(request);

  request = database2.read(dataSize);
  result = await requestFinished(request);
  Assert.equal(
    result.getAsArrayBuffer().byteLength,
    dataSize,
    "Data survived the reset"
  );

  request = database2.close();
  await requestFinished(request);

  info("Initializing another origin");

  request = initTemporaryOrigin("default", otherPrincipal);
  await requestFinished(request);

  shelfDirs = getShelfDirectories();
  Assert.equal(shelfDirs.length, 2, "Each origin gets its own shelf");

  info("Listing origins");

  // Origins are reported once per repository they have data in, so the first
  // principal shows up for both its default and its permanent bucket.
  request = listOrigins();
  result = await requestFinished(request);
  Assert.deepEqual(
    [...new Set(result)].sort(),
    [principal.origin, otherPrincipal.origin].sort(),
    "Both origins are listed"
  );

  info("Persisting the origin");

  request = persist(principal);
  await requestFinished(request);

  request = persisted(principal);
  result = await requestFinished(request);
  ok(result, "Origin is persisted");

  shelfDirs = getShelfDirectories();
  Assert.equal(shelfDirs.length, 2, "Persisting does not move directories");
  ok(
    getBucketDirectory(shelfDir, "_default").exists(),
    "Default bucket directory still exists after persisting"
  );

  info("Initializing a private browsing origin");

  request = initTemporaryOrigin("private", privatePrincipal);
  await requestFinished(request);

  Assert.equal(
    getShelfDirectories().length,
    2,
    "The private origin did not get a shelf among the regular ones"
  );

  const privateShelfDirs = getShelfDirectories(/* isPrivate */ true);
  Assert.equal(privateShelfDirs.length, 1, "One private shelf exists");
  Assert.notEqual(
    privateShelfDirs[0].leafName,
    shelfName,
    "The private origin has a shelf of its own"
  );
  ok(
    getBucketDirectory(privateShelfDirs[0], "_default").exists(),
    "The private origin uses the default bucket"
  );

  info("Clearing private browsing");

  request = clearPrivateBrowsing();
  await requestFinished(request);

  Assert.equal(
    getShelfDirectories(/* isPrivate */ true).length,
    0,
    "Private shelves were removed"
  );
  ok(
    getBucketDirectory(shelfDir, "_default").exists(),
    "Regular data was kept when private browsing was cleared"
  );

  info("Clearing the default storage of the origin");

  request = clearOrigin(principal, "default");
  await requestFinished(request);

  ok(
    !getBucketDirectory(shelfDir, "_default").exists(),
    "Default bucket directory was removed"
  );
  ok(
    getBucketDirectory(shelfDir, "_permanent").exists(),
    "Permanent bucket directory was kept"
  );

  request = getOriginUsage(principal);
  result = await requestFinished(request);
  Assert.equal(result.usage, 0, "Usage is zero after clearing");

  info("Clearing everything");

  request = clear();
  await requestFinished(request);

  ok(
    !getRelativeFile("storage/shelves").exists(),
    "Shelves directory was removed"
  );
}
