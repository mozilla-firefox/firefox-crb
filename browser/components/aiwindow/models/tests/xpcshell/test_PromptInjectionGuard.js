/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

do_get_profile();

const { PromptInjectionGuard: guard } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/security/PromptInjectionGuard.sys.mjs"
);
const { ToolBroker } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/tools/ToolBroker.sys.mjs"
);
const { ChatConversation } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/ChatConversation.sys.mjs"
);
const { getActionLogConfigForTool } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/ui/modules/ToolActionLog.sys.mjs"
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
  Services.fog.initializeFOG();
  ToolBroker.init();
  prefs.setBoolPref("enabled", true);
  server.start(-1);
  prefs.setStringPref(
    "endpoint",
    "http://localhost:" + server.identity.primaryPort + "/classify"
  );
  prefs.setStringPref("fastlyPi", "  test-token  ");
  registerCleanupFunction(async () => {
    prefs.clearUserPref("enabled");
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

async function withStalledClassifier(task) {
  let pending;
  server.registerPathHandler("/classify", (request, response) => {
    response.processAsync();
    pending = response;
  });
  prefs.setIntPref("timeoutMs", 100);
  try {
    await task();
  } finally {
    prefs.clearUserPref("timeoutMs");
    pending?.finish();
  }
}

add_task(async function test_timeout_is_distinct_from_cancellation() {
  const controller = new AbortController();
  await withStalledClassifier(async () => {
    await Assert.rejects(guard.scan("page", controller.signal), /TimeoutError/);
  });
  Assert.ok(!controller.signal.aborted);
  controller.abort();
  await Assert.rejects(guard.scan("page", controller.signal), /AbortError/);
});

function assertCheckEvents(expected) {
  const events = Glean.smartWindow.promptInjectionCheck.testGetValue() ?? [];
  Assert.deepEqual(
    events.map(event => event.extra.status),
    expected
  );
  for (const { extra } of events) {
    Assert.deepEqual(Object.keys(extra).sort(), ["duration_ms", "status"]);
    Assert.greaterOrEqual(Number(extra.duration_ms), 0);
  }
}

add_task(async function test_concurrent_checks_start_immediately() {
  Services.fog.testResetFOG();
  const requests = serveWindows(scoredWindow(0, 4, 0.1));
  const checks = Array.from({ length: 8 }, () => guard.check(null, ["page"]));
  prefs.setBoolPref("enabled", false);
  try {
    await Promise.all(checks);
    assertCheckEvents(checks.map(() => "clear"));
    Assert.equal(
      requests.length,
      checks.length,
      "Every check started before the guard was disabled"
    );
  } finally {
    prefs.setBoolPref("enabled", true);
  }
});

add_task(async function test_action_log_and_model_messages() {
  Services.fog.testResetFOG();
  const conversation = new ChatConversation({});
  conversation.addUserMessage("Summarize");
  const before = conversation.getMessagesInChatCompletionsFormat();
  const requests = serveWindows(
    scoredWindow(0, 3, 0.82),
    scoredWindow(2, 5, 0.99),
    scoredWindow(4, 7, 0.8199)
  );
  const texts = ["a", " ", "b", "c"];
  prefs.setBoolPref("enabled", false);
  await guard.check(conversation, texts);
  prefs.setBoolPref("enabled", true);
  await guard.check(conversation, [" ", ""]);
  Assert.equal(requests.length, 0);
  assertCheckEvents([]);

  prefs.setStringPref("blockThreshold", "invalid");
  try {
    await Assert.rejects(guard.check(conversation, texts), /withheld/);
    const { name, body } = conversation.messages.at(-1).content;
    Assert.deepEqual(body, { status: "blocked" });
    const { label } = getActionLogConfigForTool(name, body);
    Assert.equal(label.l10nId, "action-log-injection-blocked");
    Assert.deepEqual(
      requests.map(r => r.body.text),
      ["a\n\nb\n\nc"]
    );

    prefs.setStringPref("blockThreshold", "1");
    await guard.check(conversation, texts);
    Assert.equal(conversation.messages.at(-1).content.body.status, "clear");

    prefs.clearUserPref("fastlyPi");
    await guard.check(conversation, texts);
    Assert.equal(
      conversation.messages.at(-1).content.body.status,
      "unavailable"
    );
    Assert.equal(requests.length, 2);
    assertCheckEvents(["blocked", "clear", "unavailable"]);
    Assert.deepEqual(conversation.getMessagesInChatCompletionsFormat(), before);
  } finally {
    prefs.clearUserPref("blockThreshold");
    prefs.setStringPref("fastlyPi", "test-token");
  }
});

add_task(async function test_timeout_allows_content_with_warning() {
  Services.fog.testResetFOG();
  const conversation = new ChatConversation({});
  conversation.addUserMessage("Read");
  await withStalledClassifier(async () => {
    const { name, body } = await guard.check(conversation, ["page"]);
    Assert.equal(body.status, "timeout");
    Assert.equal(
      getActionLogConfigForTool(name, body).label.l10nId,
      "action-log-injection-unavailable"
    );
  });
  assertCheckEvents(["timeout"]);
});

add_task(async function test_cancel_during_classification() {
  Services.fog.testResetFOG();
  const conversation = new ChatConversation({});
  conversation.addUserMessage("Summarize");
  const controller = new AbortController();
  server.registerPathHandler("/classify", () => controller.abort());

  await Assert.rejects(
    guard.check(conversation, ["sample"], controller.signal),
    /AbortError/
  );
  Assert.equal(conversation.messages.at(-1).content.body.status, "canceled");
  assertCheckEvents(["canceled"]);
});

add_task(async function test_custom_endpoint() {
  Services.fog.testResetFOG();
  const custom = "browser.smartwindow.customEndpoint";
  const conversation = new ChatConversation({});
  conversation.engine = { isCustomEndpoint: true };
  conversation.addUserMessage("Read");
  try {
    Services.prefs.setStringPref(custom, "https://example.org/");
    const requests = serveWindows(scoredWindow(0, 4, 0.99));
    await Assert.rejects(guard.check(conversation, ["test"]), /withheld/);
    Assert.equal(requests.length, 1, "Custom endpoints are checked by default");

    prefs.setBoolPref("applyToCustomEndpoint", false);
    await guard.check(conversation, ["test"]);
    const { name, body } = conversation.messages.at(-1).content;
    Assert.equal(body.status, "skipped");
    Assert.equal(
      getActionLogConfigForTool(name, body).label.l10nId,
      "action-log-injection-skipped"
    );
    await guard.check(null, ["test"]);
    Assert.equal(
      requests.length,
      1,
      "The opt-out also applies to background checks with a custom endpoint configured"
    );

    conversation.engine = { isCustomEndpoint: false };
    await Assert.rejects(guard.check(conversation, ["test"]), /withheld/);
    conversation.engine = null;
    await Assert.rejects(guard.check(conversation, ["test"]), /withheld/);
    Assert.equal(
      requests.length,
      3,
      "Chats without an active custom endpoint are still checked"
    );
    assertCheckEvents(["blocked", "skipped", "skipped", "blocked", "blocked"]);
  } finally {
    prefs.clearUserPref("applyToCustomEndpoint");
    Services.prefs.clearUserPref(custom);
  }
});

add_task(async function test_input_rejection_is_not_an_outage() {
  Services.fog.testResetFOG();
  const conversation = new ChatConversation({});
  conversation.addUserMessage("Read");
  for (const status of [400, 413, 422]) {
    serveClassifier({}, status);
    await Assert.rejects(
      guard.check(conversation, ["test"]),
      /withheld/,
      "HTTP " + status
    );
    Assert.equal(conversation.messages.at(-1).content.body.status, "rejected");
  }
  serveClassifier({ detail: "Unknown model_name" }, 400);
  await guard.check(conversation, ["test"]);
  Assert.equal(conversation.messages.at(-1).content.body.status, "unavailable");
  assertCheckEvents(["rejected", "rejected", "rejected", "unavailable"]);
});

add_task(async function test_outages_do_not_skip_later_checks() {
  for (const status of [500, 429, 503]) {
    serveClassifier({}, status);
    await Assert.rejects(guard.scan("page"), new RegExp("returned " + status));
  }
  serveWindows(scoredWindow(0, 4, 0.99));
  Assert.ok(await guard.scan("next"));
});
