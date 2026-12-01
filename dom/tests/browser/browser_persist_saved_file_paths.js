/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const TEST_PATH = getRootDirectory(gTestPath).replace(
  "chrome://mochitests/content",
  "https://example.com"
);

async function listFilesRecursively(dirPath) {
  let files = [];
  for (let child of await IOUtils.getChildren(dirPath)) {
    let { type } = await IOUtils.stat(child);
    if (type == "directory") {
      files.push(...(await listFilesRecursively(child)));
    } else {
      files.push(child);
    }
  }
  return files;
}

// savedFilePaths must list every file written by a save, including the main
// document, its resources, and the files of a subframe saved in a nested
// "_data" directory, by the time the final STATE_STOP is sent.
add_task(async function test_saved_file_paths() {
  await BrowserTestUtils.withNewTab(
    TEST_PATH + "file_browserPersist_saved_file_paths.html",
    async function (browser) {
      let doc = await new Promise(resolve => {
        browser.frameLoader.startPersistence(null, {
          onDocumentReady: resolve,
          onError(e) {
            ok(false, "startPersistence failed: " + e);
          },
        });
      });

      let persist = Cc[
        "@mozilla.org/embedding/browser/nsWebBrowserPersist;1"
      ].createInstance(Ci.nsIWebBrowserPersist);
      Assert.deepEqual(
        persist.savedFilePaths,
        [],
        "No files are listed before saving"
      );

      let tmp = Services.dirsvc.get("TmpD", Ci.nsIFile);
      let savedFile = tmp.clone();
      savedFile.append("browserPersist_saved_file_paths.html");
      savedFile.createUnique(Ci.nsIFile.NORMAL_FILE_TYPE, 0o600);
      let savedDir = tmp.clone();
      savedDir.append(
        PathUtils.filename(savedFile.path).replace(/\.html$/, "_files")
      );

      registerCleanupFunction(async () => {
        await IOUtils.remove(savedFile.path, { ignoreAbsent: true });
        await IOUtils.remove(savedDir.path, {
          ignoreAbsent: true,
          recursive: true,
        });
      });

      let pathsAtStop = await new Promise(resolve => {
        persist.progressListener = {
          onProgressChange() {},
          onLocationChange() {},
          onStatusChange() {},
          onSecurityChange() {},
          onContentBlockingEvent() {},
          onStateChange(_persist, _req, state) {
            const done =
              Ci.nsIWebProgressListener.STATE_STOP |
              Ci.nsIWebProgressListener.STATE_IS_NETWORK;
            if ((state & done) === done) {
              resolve(persist.savedFilePaths);
            }
          },
        };
        persist.saveDocument(doc, savedFile, savedDir, null, 0, 0);
      });

      let filesOnDisk = [
        savedFile.path,
        ...(await listFilesRecursively(savedDir.path)),
      ];
      Assert.ok(
        filesOnDisk.some(path =>
          PathUtils.filename(PathUtils.parent(path)).endsWith("_data")
        ),
        "The subframe should have saved a file in a nested _data directory"
      );
      Assert.deepEqual(
        [...pathsAtStop].sort(),
        filesOnDisk.sort(),
        "savedFilePaths should list exactly the files that were written"
      );
      Assert.equal(
        new Set(pathsAtStop).size,
        pathsAtStop.length,
        "savedFilePaths should not contain duplicates"
      );
      Assert.deepEqual(
        persist.savedFilePaths,
        pathsAtStop,
        "savedFilePaths should still be available after the save"
      );
    }
  );
});
