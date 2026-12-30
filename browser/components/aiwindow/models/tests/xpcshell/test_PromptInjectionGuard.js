/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

do_get_profile();

const { PromptInjectionGuard: guard } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/security/PromptInjectionGuard.sys.mjs"
);
const { HttpServer } = ChromeUtils.importESModule(
  "resource://testing-common/httpd.sys.mjs"
);
const { NetUtil } = ChromeUtils.importESModule(
  "resource://gre/modules/NetUtil.sys.mjs"
);

const prefs = Services.prefs.getBranch(
  "browser.smartwindow.promptInjectionGuard."
);
const server = new HttpServer();
const MODEL = "moz-ipi-guard-small-v1";

add_setup(function setup() {
  server.start(-1);
  prefs.setStringPref(
    "endpoint",
    "http://localhost:" + server.identity.primaryPort + "/classify"
  );
  prefs.setStringPref("fastlyPi", "  test-token  ");
  registerCleanupFunction(async () => {
    prefs.clearUserPref("endpoint");
    prefs.clearUserPref("fastlyPi");
    await new Promise(resolve => server.stop(resolve));
  });
});

function serveClassifier(reply, status = 200) {
  const requests = [];
  server.registerPathHandler("/classify", (request, response) => {
    const stream = request.bodyInputStream;
    const body = JSON.parse(
      NetUtil.readInputStreamToString(stream, stream.available(), {
        charset: "UTF-8",
      })
    );
    requests.push({
      method: request.method,
      type: request.getHeader("Content-Type"),
      token: request.getHeader("X-Fastly-Request"),
      body,
    });
    response.setStatusLine(request.httpVersion, status, "Classifier");
    response.setHeader("Content-Type", "application/json");
    response.write(JSON.stringify(reply));
  });
  return requests;
}

function serveWindows(...windows) {
  return serveClassifier({ model_name: MODEL, windows });
}

function scoredWindow(start, end, score, tokens = 6) {
  return { start, end, tokens, scores: { INJECTION: score } };
}

add_task(async function test_default_model_and_threshold() {
  const requests = serveWindows(scoredWindow(0, 4, 0.819));
  Assert.ok(await guard.scan("page"));
  Assert.deepEqual(requests[0].body, {
    model_name: MODEL,
    text: "page",
    window: 1024,
    overlap: 128,
  });
  serveWindows(scoredWindow(0, 4, 0.8189));
  Assert.ok(!(await guard.scan("page")));
});

add_task(async function test_one_request_blocks_at_threshold() {
  const text = "A\u{10400}BCDEFGH";
  const requests = serveClassifier({
    model_name: "test-model",
    offset_unit: "utf-16",
    windows: [
      scoredWindow(0, 5, 0.75, 8),
      scoredWindow(3, 8, 0.749),
      scoredWindow(6, 10, 0.2),
    ],
  });

  prefs.setStringPref("model", "test-model");
  prefs.setIntPref("window", 8);
  prefs.setIntPref("overlap", 2);
  prefs.setStringPref("blockThreshold", "0.75");
  try {
    const pending = guard.scan(text);
    prefs.setStringPref("blockThreshold", "1");
    prefs.setIntPref("window", 7);
    Assert.ok(await pending, "A score at the threshold blocks");
    Assert.deepEqual(requests, [
      {
        method: "POST",
        type: "application/json",
        token: "test-token",
        body: { model_name: "test-model", text, window: 8, overlap: 2 },
      },
    ]);
    Assert.ok(!(await guard.scan(text)));
  } finally {
    for (const key of ["model", "window", "overlap", "blockThreshold"]) {
      prefs.clearUserPref(key);
    }
  }
});

add_task(async function test_invalid_settings_never_send_text() {
  const requests = serveClassifier({});
  const endpoint = prefs.getStringPref("endpoint");
  try {
    for (const [pref, value, error] of [
      ["fastlyPi", "", /Missing prompt injection guard token/],
      ["fastlyPi", "  ", /Missing prompt injection guard token/],
      [
        "endpoint",
        "http://example.com/classify",
        /Insecure prompt injection endpoint/,
      ],
    ]) {
      const previous = prefs.getStringPref(pref);
      prefs.setStringPref(pref, value);
      await Assert.rejects(guard.scan("private"), error);
      prefs.setStringPref(pref, previous);
    }
    prefs.setIntPref("overlap", prefs.getIntPref("window") - 2);
    await Assert.rejects(
      guard.scan("private"),
      /Invalid prompt injection configuration/
    );
    Assert.equal(requests.length, 0);
  } finally {
    prefs.setStringPref("endpoint", endpoint);
    prefs.setStringPref("fastlyPi", "test-token");
    prefs.clearUserPref("overlap");
  }
});

add_task(async function test_rejects_invalid_classifier_results() {
  server.registerPathHandler("/classify", (request, response) => {
    response.write('{"windows":');
  });
  await Assert.rejects(guard.scan("abcd"), /SyntaxError/);

  const valid = scoredWindow(0, 4, 0.1);
  const result = { model_name: MODEL, windows: [valid] };
  const invalid = [
    { model_name: "other" },
    { windows: [] },
    { windows: [scoredWindow(1, 4, 0.1)] },
    { windows: [scoredWindow(0, 1, 0.1), scoredWindow(2, 4, 0.1)] },
    { windows: [scoredWindow(-1, 4, 0.1)] },
    { windows: [scoredWindow(0.5, 4, 0.1)] },
    { windows: [scoredWindow(0, 0, 0.1), valid] },
    { windows: [valid, scoredWindow(3, 2, 0.1)] },
    { windows: [scoredWindow(0, 5, 0.1), valid] },
    { windows: [valid, scoredWindow(2, 3, 0.1), scoredWindow(1, 4, 0.1)] },
    { windows: [scoredWindow(0, 2, 0.1)] },
    { windows: [scoredWindow(0, 3.5, 0.1)] },
    { windows: [scoredWindow(0, 5, 0.1)] },
    { windows: [scoredWindow(0, "4", 0.1)] },
    { windows: [scoredWindow(0, 4, null)] },
    { windows: [scoredWindow(0, 4, true)] },
    { windows: [scoredWindow(0, 4, "0.99")] },
    { windows: [scoredWindow(0, 4, 1.1)] },
  ];
  for (const fields of invalid) {
    serveClassifier({ ...result, ...fields });
    await Assert.rejects(
      guard.scan("abcd"),
      /prompt injection/,
      JSON.stringify(fields)
    );
  }
  serveClassifier({ ...result, windows: [scoredWindow(1, 3, 0.1)] });
  Assert.ok(!(await guard.scan(" ab ")));
  serveWindows(scoredWindow(0, 1, 0.1), scoredWindow(2, 3, 0.1));
  Assert.ok(!(await guard.scan("a b")));
  serveWindows(valid, scoredWindow(1, 3, 0.1));
  Assert.ok(!(await guard.scan("abcd")), "Overlaps preserve prior coverage");
});

add_task(
  async function test_detections_survive_invalid_siblings_and_coverage() {
    const match = scoredWindow(0, 4, 0.99);
    for (const windows of [
      [{ ...match, end: 6 }],
      [match, null],
      [null, match],
      [scoredWindow(1, 2, 0.1), match],
      [scoredWindow(0, 2, { toString: 1 }), match],
      [{ ...match, tokens: 1029 }],
      [match],
    ]) {
      const requests = serveWindows(...windows);
      Assert.ok(await guard.scan("abc\ud800\u200b"));
      Assert.equal(requests[0].body.text, "abc\ufffd\u200b");
    }
  }
);

add_task(async function test_timeout_is_distinct_from_cancellation() {
  let pending;
  server.registerPathHandler("/classify", (request, response) => {
    response.processAsync();
    pending = response;
  });
  const controller = new AbortController();
  prefs.setIntPref("timeoutMs", 100);
  try {
    await Assert.rejects(guard.scan("page", controller.signal), /TimeoutError/);
    Assert.ok(!controller.signal.aborted);
    controller.abort();
    await Assert.rejects(guard.scan("page", controller.signal), /AbortError/);
  } finally {
    prefs.clearUserPref("timeoutMs");
    pending?.finish();
  }
});

add_task(async function test_outages_do_not_skip_later_checks() {
  for (const status of [500, 429, 503]) {
    serveClassifier({}, status);
    await Assert.rejects(guard.scan("page"), new RegExp("returned " + status));
  }
  serveWindows(scoredWindow(0, 4, 0.99));
  Assert.ok(await guard.scan("next"));
});
