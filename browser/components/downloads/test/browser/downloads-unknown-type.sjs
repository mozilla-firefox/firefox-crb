/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// A type that no other test sets up a handler for, so the file is saved
// without asking what to do with it.
function handleRequest(request, response) {
  response.setHeader("Content-Type", "application/x-test-download");
  response.setHeader(
    "Content-Disposition",
    'attachment; filename="sample.testdownload"'
  );
  response.write("Test file");
}
