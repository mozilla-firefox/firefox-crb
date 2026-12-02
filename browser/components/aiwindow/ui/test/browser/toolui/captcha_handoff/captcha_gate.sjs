/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Serves a Cloudflare-style challenge until "?solve" is requested, then the
// page itself, the way a site lets a visitor through once they pass its check.
// "?reset" puts the check back. Like Cloudflare's, the challenge has text
// before its widget loads, so only its header says it isn't the page.
// "?frame" serves the check as a captcha widget frame with no header instead,
// loaded the way a page with Turnstile on it loads one.
// "?busy" never goes idle once solved, so a read waits out its idle timeout.
const BUSY_SCRIPT = `<script>
  addEventListener("load", function spin() {
    const end = performance.now() + 20;
    while (performance.now() < end) {}
    setTimeout(spin, 0);
  });
</script>`;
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
    if (request.queryString === "busy") {
      response.write(BUSY_SCRIPT);
    }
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
