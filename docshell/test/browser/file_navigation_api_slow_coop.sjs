"use strict";

let timer;

function handleRequest(request, response) {
  response.processAsync();
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Type", "text/html");
  if (request.queryString === "coop") {
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  }
  timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
  timer.initWithCallback(
    () => {
      response.write("<!doctype html><title>New page</title>");
      response.finish();
    },
    500,
    Ci.nsITimer.TYPE_ONE_SHOT
  );
}
