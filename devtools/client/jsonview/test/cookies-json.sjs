/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

function handleRequest(request, response) {
  response.setHeader("Content-Type", "application/json", false);
  const cookieHeaderValue = request.hasHeader("Cookie")
    ? request.getHeader("Cookie")
    : "";
  // we need to build a random value that will always be the same length because we
  // do check download.currentBytes in browser_downloads_jsonview.js
  const random = Math.floor(Math.random() * 100000)
    .toString()
    .padStart(5, "0");
  response.write(JSON.stringify({ cookieHeaderValue, random }));
}
