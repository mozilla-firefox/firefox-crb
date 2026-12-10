/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

function nativeFile(name) {
  let base = Services.io.newFileURI(tmpDir).spec;
  return Services.io.newURI(`${base}/${name}`).QueryInterface(Ci.nsIFileURL)
    .file;
}

add_task(function test_native_archive_path() {
  let archive = nativeFile("archive-%FF.zip");
  let other = nativeFile("archive-%EF%BF%BD.zip");
  archive.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o600);
  other.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o600);
  registerCleanupFunction(() => {
    archive.remove(false);
    other.remove(false);
  });

  zipW.open(archive, PR_RDWR | PR_TRUNCATE);
  zipW.addEntryDirectory("entry", Date.now() * 1000, false);
  zipW.close();

  Assert.greater(archive.fileSize, 0, "Write to the requested native path");
  Assert.equal(
    other.fileSize,
    0,
    "Leave the Unicode replacement path untouched"
  );
  zipW.open(archive, PR_RDWR);
  Assert.ok(zipW.hasEntry("entry/"));
  zipW.close();
});

add_task(function test_native_source_path() {
  let source = nativeFile("source-%FF.txt");
  source.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o600);
  registerCleanupFunction(() => source.remove(false));

  zipW.open(tmpFile, PR_RDWR | PR_CREATE_FILE | PR_TRUNCATE);
  zipW.addEntryFile("source", Ci.nsIZipWriter.COMPRESSION_NONE, source, false);
  Assert.ok(zipW.hasEntry("source"));
  zipW.close();
});
