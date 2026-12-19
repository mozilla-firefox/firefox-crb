/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

function handleRequest(request, response) {
  response.setHeader("Content-Type", "application/json", false);
  response.setHeader("Cache-Control", "no-store", false);
  response.write(JSON.stringify({ ok: true }));
}
