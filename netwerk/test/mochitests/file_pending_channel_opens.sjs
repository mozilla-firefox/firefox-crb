"use strict";

// Answers with the query string, so that a test can tell the responses apart,
// or with a 2x2 PNG for "image" requests.
function handleRequest(request, response) {
  response.setHeader("Cache-Control", "no-store", false);
  if (request.queryString.startsWith("image")) {
    response.setHeader("Content-Type", "image/png", false);
    response.write(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAE0lEQVQIW2P4//+/N8MkBiAGsgA1bAe1SzDY8gAAAABJRU5ErkJggg=="
      )
    );
    return;
  }
  response.setHeader("Content-Type", "text/plain", false);
  response.write(request.queryString);
}
