/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { MozAIStorage } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/mozai/MozAIStorage.sys.mjs"
);
const { NetUtil } = ChromeUtils.importESModule(
  "resource://gre/modules/NetUtil.sys.mjs"
);

const GENTAB_TYPE = "application/vnd.mozilla.gentab+json";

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
  await MozAIStorage.put("cookie-recipes", "/index.gentab", "v1", GENTAB_TYPE);

  const result = await load("moz-ai://cookie-recipes/");
  Assert.equal(result.status, Cr.NS_OK);
  Assert.equal(result.text, "v1");
  Assert.equal(result.contentType, GENTAB_TYPE);
});

add_task(async function test_put_replaces_previous_content() {
  await MozAIStorage.put("cookie-recipes", "/index.gentab", "v2", GENTAB_TYPE);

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
  await MozAIStorage.put("to-clear", "/index.gentab", "gone", GENTAB_TYPE);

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
