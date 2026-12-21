"use strict";

function handleRequest(request, response) {
  response.setStatusLine(request.httpVersion, 302, "Found");
  response.setHeader(
    "Location",
    decodeURIComponent(request.queryString),
    false
  );
}
