/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// A Cloudflare-style challenge until "?solve", then the page; "?reset" puts
// the challenge back. It has text, so only its header says it isn't the page.
// "?frame" serves the check as a Turnstile widget frame with no header.
const PAGEEXTRACTOR_TESTS =
  "https://example.org/browser/toolkit/components/pageextractor/tests/browser";

function handleRequest(request, response) {
  response.setHeader("Cache-Control", "no-store", false);
  if (request.queryString === "solve" || request.queryString === "reset") {
    setState("captcha_gate_solved", request.queryString === "solve" ? "1" : "");
    response.write("ok");
    return;
  }
  response.setHeader("Content-Type", "text/html", false);
  if (getState("captcha_gate_solved")) {
    response.write("<!DOCTYPE html><p>The article behind the check.</p>");
    return;
  }
  if (request.queryString === "frame") {
    response.write(
      `<!DOCTYPE html><p>Verify you are human.</p>` +
        `<script src="${PAGEEXTRACTOR_TESTS}/captcha_loader.js"></script>` +
        `<iframe src="${PAGEEXTRACTOR_TESTS}/captcha_frame.html"></iframe>`
    );
    return;
  }
  response.setStatusLine(request.httpVersion, "403", "Forbidden");
  response.setHeader("cf-mitigated", "challenge", false);
  response.write("<!DOCTYPE html><p>Verify you are human.</p>");
}
