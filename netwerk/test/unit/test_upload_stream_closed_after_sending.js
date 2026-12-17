/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Firefox should close an uploaded file as soon as it's fully sent,
// not wait for the response. The server here delays its reply after
// getting the whole body, so we can check the file while the request
// is still "in flight".
//
// Two separate bugs leave the file open: one has nsHttpTransaction
// read a clone instead of the channel's own stream, so the channel's
// copy (checked below) never reaches EOF. The other wraps that clone
// in something that stops one read short of EOF, so even the clone
// doesn't close -- but that one isn't visible from script. On
// Windows we can also catch it by trying to rename the file out from
// under the still-open handle.

const { HttpServer } = ChromeUtils.importESModule(
  "resource://testing-common/httpd.sys.mjs"
);

add_task(async function test_upload_file_closed_once_sent() {
  const server = new HttpServer();
  server.start(-1);
  const port = server.identity.primaryPort;

  // Work on a private copy so the rename attempt below can't disturb
  // the shared test-data file.
  const testfile = do_get_tempdir();
  testfile.append("upload_stream_closed_after_sending.txt");
  if (testfile.exists()) {
    testfile.remove(false);
  }
  do_get_file("../unit/data/test_readline6.txt").copyTo(
    testfile.parent,
    testfile.leafName
  );
  registerCleanupFunction(() => {
    try {
      testfile.remove(false);
    } catch (e) {
      // already renamed away by the Windows check, or already gone
    }
  });

  let resolveHandlerRan;
  const handlerRan = new Promise(resolve => {
    resolveHandlerRan = resolve;
  });

  server.registerPathHandler("/upload", (metadata, response) => {
    // By the time this handler runs, httpd.js has already read the whole
    // request body off the wire, so the channel has finished sending the
    // file. Delay the response to mirror the bug's manual repro, which
    // checks whether the file is still open while the server stays quiet.
    response.processAsync();
    resolveHandlerRan();
    do_timeout(200, () => {
      response.setStatusLine(metadata.httpVersion, 200, "OK");
      response.setHeader("Content-Type", "text/plain", false);
      response.setHeader("Content-Length", "2", false);
      response.bodyOutputStream.write("ok", 2);
      response.finish();
    });
  });

  const fileStream = Cc[
    "@mozilla.org/network/file-input-stream;1"
  ].createInstance(Ci.nsIFileInputStream);
  // CLOSE_ON_EOF | REOPEN_ON_REWIND is what a real file upload (e.g. a DOM
  // File/Blob) is created with -- see dom/file/FileBlobImpl.cpp. The former
  // is what should close the underlying file handle as soon as the stream
  // has been fully read; the latter is what lets the channel safely close
  // its own copy early too, since it transparently reopens on any later
  // rewind.
  fileStream.init(
    testfile,
    -1,
    -1,
    Ci.nsIFileInputStream.CLOSE_ON_EOF | Ci.nsIFileInputStream.REOPEN_ON_REWIND
  );

  const chan = NetUtil.newChannel({
    uri: `http://localhost:${port}/upload`,
    loadUsingSystemPrincipal: true,
  }).QueryInterface(Ci.nsIHttpChannel);
  chan
    .QueryInterface(Ci.nsIUploadChannel2)
    .explicitSetUploadStream(fileStream, "application/octet-stream", -1, "PUT");

  // The channel keeps its own reference to the stream it was handed (see
  // HttpBaseChannel::mUploadStream); this is that same object, which is
  // what we check below. nsHttpTransaction must not be the only one who
  // ever gets to finish reading -- and closing -- the real file.
  const uploadStream = chan.QueryInterface(Ci.nsIUploadChannel).uploadStream;

  const channelDone = new Promise((resolve, reject) => {
    chan.asyncOpen(
      new ChannelListener((req, buffer, ctx, isFromCache, status) => {
        if (Components.isSuccessCode(status)) {
          resolve();
        } else {
          reject(new Error(`channel failed with status ${status}`));
        }
      })
    );
  });

  await handlerRan;

  // The whole file has now reached the server, but our response is still
  // pending. The file should already be closed at this point.
  let closed = false;
  try {
    uploadStream.QueryInterface(Ci.nsIInputStream).available();
  } catch (e) {
    closed = e.result == Cr.NS_BASE_STREAM_CLOSED;
  }
  Assert.ok(
    closed,
    "the upload stream should be closed once its data has been sent, " +
      "not left open until the response arrives"
  );

  // On Windows, an open handle (from either regressor) blocks a rename.
  // This is the same check the bug report itself uses, and it catches
  // both regressors regardless of which object -- the channel's or
  // nsHttpTransaction's -- is still holding the file open.
  if (mozinfo.os == "win") {
    const renamed = testfile.clone();
    renamed.leafName = testfile.leafName + ".renamed";
    let renameFailed = false;
    try {
      testfile.moveTo(null, renamed.leafName);
      // The move succeeded: point the cleanup at the new path.
      testfile.initWithPath(renamed.path);
    } catch (e) {
      renameFailed = true;
    }
    Assert.ok(
      !renameFailed,
      "the file should not still be open, so renaming it should succeed"
    );
  }

  await channelDone;
  await server.stop();
});
