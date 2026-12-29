/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// Serves the pages that `servePage()` in head.js describes. The query string
// says what the page does.

const STATUS_TEXT = { 200: "OK", 204: "No Content", 302: "Found" };

const NAVIGATIONS = {
  "location.replace": target => `location.replace(${target})`,
  "location.assign": target => `location.assign(${target})`,
  "location.href": target => `location.href = ${target}`,
  "location.hash": target => `location.hash = ${target}`,
  "history.pushState": target => `history.pushState({}, "", ${target})`,
  "history.replaceState": target => `history.replaceState({}, "", ${target})`,
};

const TIMINGS = {
  parse: statement => statement,
  DOMContentLoaded: statement =>
    `addEventListener("DOMContentLoaded", () => { ${statement}; })`,
  // Queued, so that the page's own load has fully ended first.
  load: statement =>
    `addEventListener("load", () => setTimeout(() => { ${statement}; }))`,
};

function handleRequest(request, response) {
  const params = new URLSearchParams(request.queryString);

  if (params.has("release")) {
    const id = params.get("release");
    setState(`released-page-${id}`, "true");
    getObjectState(`held-page-${id}`, held => held?.wrappedJSObject.release());
    return;
  }

  // The release can overtake the request it is for.
  if (!params.has("hold") || getState(`released-page-${params.get("id")}`)) {
    answer(request, response, params);
    return;
  }

  response.processAsync();
  const held = {
    release() {
      answer(request, response, params);
      response.finish();
    },
    QueryInterface: ChromeUtils.generateQI([]),
  };
  held.wrappedJSObject = held;
  setObjectState(`held-page-${params.get("id")}`, held);
}

function answer(request, response, params) {
  const status = params.get("status") ?? "200";
  response.setStatusLine(request.httpVersion, status, STATUS_TEXT[status]);

  if (params.has("location")) {
    response.setHeader("Location", params.get("location"), false);
    return;
  }
  if (params.has("download")) {
    response.setHeader(
      "Content-Disposition",
      `attachment; filename="${params.get("download")}"`,
      false
    );
    response.setHeader("Content-Type", "text/plain", false);
    response.write("A download.");
    return;
  }
  if (status === "204") {
    return;
  }
  if (params.has("refresh-header")) {
    response.setHeader("Refresh", params.get("refresh-header"), false);
  }
  response.setHeader("Content-Type", "text/html; charset=utf-8", false);
  response.write(buildDocument(params));
}

function buildDocument(params) {
  const via = params.get("via");
  const target = params.get("navigate");
  let head = "";
  let script = "";
  if (via === "meta refresh") {
    head += `<meta http-equiv="refresh" content="0; url=${target}">`;
  } else if (via) {
    const timing = TIMINGS[params.get("when") ?? "parse"];
    script = `<script>${timing(NAVIGATIONS[via](JSON.stringify(target)))};</script>`;
  }
  if (params.has("refresh-meta")) {
    head += `<meta http-equiv="refresh" content="${params.get("refresh-meta")}">`;
  }
  return `<!DOCTYPE html><html><head>${head}</head><body>${params.get("body")}${script}</body></html>`;
}
