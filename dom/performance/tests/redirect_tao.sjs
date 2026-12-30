/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

function handleRequest(request, response) {
  const params = new URLSearchParams(request.queryString);
  response.setStatusLine(request.httpVersion, 302, "Found");
  response.setHeader("Cache-Control", "no-store", false);
  response.setHeader("Location", params.get("location"), false);
  if (params.has("tao")) {
    response.setHeader("Timing-Allow-Origin", params.get("tao"), false);
  }
}
