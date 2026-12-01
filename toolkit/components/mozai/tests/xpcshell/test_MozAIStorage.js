/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// These tests only give initial coverage of the MozAIStorage round trip and
// are mostly tautological. Do not use them as a template: new tests, including
// those written by coding agents, should exercise the actual integration of
// moz-ai: content with its consumers instead.

const { MozAIStorage } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/mozai/MozAIStorage.sys.mjs"
);
const { NetUtil } = ChromeUtils.importESModule(
  "resource://gre/modules/NetUtil.sys.mjs"
);

const AITAB_TYPE = "application/vnd.mozilla.aitab+json";

function load(spec) {
  const channel = NetUtil.newChannel({
    uri: spec,
    loadUsingSystemPrincipal: true,
  });
  return new Promise(resolve => {
    NetUtil.asyncFetch(channel, (stream, status) => {
      resolve({
        status,
        text: Components.isSuccessCode(status)
          ? NetUtil.readInputStreamToString(stream, stream.available())
          : null,
        contentType: channel.contentType,
      });
    });
  });
}

add_setup(function () {
  do_get_profile();
});

add_task(async function test_put_is_served_by_the_protocol_handler() {
  await MozAIStorage.put("cookie-recipes", "/index.aitab", "v1", AITAB_TYPE);

  const result = await load("moz-ai://cookie-recipes/");
  Assert.equal(result.status, Cr.NS_OK);
  Assert.equal(result.text, "v1");
  Assert.equal(result.contentType, AITAB_TYPE);
});

add_task(async function test_put_replaces_previous_content() {
  await MozAIStorage.put("cookie-recipes", "/index.aitab", "v2", AITAB_TYPE);

  const result = await load("moz-ai://cookie-recipes/");
  Assert.equal(result.text, "v2");
});

add_task(async function test_origins_are_separate() {
  await MozAIStorage.put("other-page", "/notes.txt", "other", "text/plain");

  Assert.equal((await load("moz-ai://other-page/notes.txt")).text, "other");
  Assert.ok(
    !Components.isSuccessCode(
      (await load("moz-ai://cookie-recipes/notes.txt")).status
    )
  );
});

add_task(async function test_clear_removes_only_its_origin() {
  await MozAIStorage.put("to-clear", "/index.aitab", "gone", AITAB_TYPE);

  await MozAIStorage.clear("to-clear");

  Assert.ok(
    !Components.isSuccessCode((await load("moz-ai://to-clear/")).status),
    "The cleared origin has no content left"
  );
  Assert.equal(
    (await load("moz-ai://other-page/notes.txt")).text,
    "other",
    "Other origins keep their content"
  );
});
