/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

function handleRequest(request, response) {
  response.setHeader("Content-Type", "application/x-msdownload");
  response.setHeader(
    "Content-Disposition",
    'attachment; filename="sample.exe"'
  );
  response.write("Test file");
}
