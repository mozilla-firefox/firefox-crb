/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const TYPES = {
  apk: "application/vnd.android.package-archive",
  epub: "application/epub+zip",
};

function handleRequest(request, response) {
  const extension = request.queryString;
  response.setHeader("Content-Type", TYPES[extension]);
  response.setHeader(
    "Content-Disposition",
    `attachment; filename="sample.${extension}"`
  );
  response.write("Test file");
}
