/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * Tests downloads whose target file is written by some other component.
 */

"use strict";

const TEST_SOURCE_URL = "https://example.com/document.html";
const TEST_DATA = "Some PDF data";

async function createExternalDownload(promise, abort) {
  let targetFile = getTempFile(TEST_TARGET_FILE_NAME);
  let download = await Downloads.createDownload({
    source: TEST_SOURCE_URL,
    target: targetFile,
    saver: { type: "external", promise, abort },
  });
  return { download, path: targetFile.path };
}

add_task(async function test_external_success() {
  let { promise, resolve } = Promise.withResolvers();
  let { download, path } = await createExternalDownload(promise);
  let started = download.start();
  Assert.ok(!download.stopped, "Download should be in progress");

  await IOUtils.writeUTF8(path, TEST_DATA);
  resolve();
  await started;

  Assert.ok(download.stopped, "Download should be stopped");
  Assert.ok(download.succeeded, "Download should have succeeded");
  Assert.ok(download.target.exists, "Target should exist");
  Assert.equal(download.target.size, TEST_DATA.length);
  Assert.equal(download.progress, 100);
  Assert.equal(await IOUtils.readUTF8(path), TEST_DATA);
});

add_task(async function test_external_failure() {
  let { promise, reject } = Promise.withResolvers();
  let { download, path } = await createExternalDownload(promise);
  let started = download.start();

  await IOUtils.writeUTF8(path, TEST_DATA);
  reject(new Error("Writing failed"));
  await Assert.rejects(started, ex => ex instanceof Downloads.Error);

  Assert.ok(download.stopped, "Download should be stopped");
  Assert.ok(!download.succeeded, "Download should not have succeeded");
  Assert.ok(download.error, "Download should have an error");
  Assert.ok(!(await IOUtils.exists(path)), "Partial file should be removed");

  await Assert.rejects(
    download.start(),
    ex => ex instanceof Downloads.Error,
    "Download can't be restarted"
  );
});

add_task(async function test_external_cancel() {
  let { promise, reject } = Promise.withResolvers();
  let awaited = Promise.withResolvers();
  // Lets us know when the saver started waiting for the writer.
  let thenable = {
    then(onResolve, onReject) {
      awaited.resolve();
      return promise.then(onResolve, onReject);
    },
  };
  let aborted = false;
  let { download, path } = await createExternalDownload(thenable, () => {
    aborted = true;
    reject(new Error("Aborted"));
  });
  let started = download.start();
  await IOUtils.writeUTF8(path, TEST_DATA);
  await awaited.promise;
  await download.cancel();

  Assert.ok(aborted, "The writer should have been aborted");
  Assert.ok(download.stopped, "Download should be stopped");
  Assert.ok(download.canceled, "Download should be canceled");
  Assert.ok(!download.succeeded, "Download should not have succeeded");
  Assert.ok(!(await IOUtils.exists(path)), "Partial file should be removed");
  await Assert.rejects(started, ex => ex instanceof Downloads.Error);
});

add_task(async function test_external_serialization() {
  let { download } = await createExternalDownload(new Promise(() => {}));
  let serializable = download.toSerializable();
  Assert.equal(serializable.saver, "external");

  let restored = await Downloads.createDownload(serializable);
  await Assert.rejects(
    restored.start(),
    ex => ex instanceof Downloads.Error,
    "Restored download can't be restarted"
  );
});
