/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { HttpServer } = ChromeUtils.importESModule(
  "resource://testing-common/httpd.sys.mjs"
);

const BODY = '{"secret": 1}';

function get(url) {
  const channel = NetUtil.newChannel({
    uri: url,
    loadUsingSystemPrincipal: true,
  }).QueryInterface(Ci.nsIHttpChannel);
  return new Promise(resolve => {
    channel.asyncOpen(
      new ChannelListener(
        (request, buffer) =>
          resolve({ status: channel.responseStatus, buffer }),
        null,
        CL_ALLOW_UNKNOWN_CL
      )
    );
  });
}

add_task(async function test_http10_no_content_body_is_dropped() {
  const server = new HttpServer();
  server.registerPrefixHandler("/status/", (request, response) => {
    const status = request.path.split("/").pop();
    const raw =
      `HTTP/1.0 ${status} Status\r\n` +
      "Content-Type: application/json\r\n" +
      `\r\n${BODY}`;
    response.seizePower();
    response.write(raw);
    response.finish();
  });
  server.start(-1);
  registerCleanupFunction(() => server.stop());

  const base = `http://localhost:${server.identity.primaryPort}/status/`;

  const ok = await get(`${base}200`);
  Assert.equal(ok.status, 200);
  Assert.equal(ok.buffer, BODY, "a 200 response keeps its body");

  for (const status of [204, 205]) {
    const { status: actual, buffer } = await get(`${base}${status}`);
    Assert.equal(actual, status);
    Assert.equal(buffer, "", `the body of a ${status} response is dropped`);
  }
});
