"use strict";

const { WebRequest } = ChromeUtils.importESModule(
  "resource://gre/modules/WebRequest.sys.mjs"
);

const server = createHttpServer({ hosts: ["example.com"] });

server.registerPathHandler("/", (request, response) => {
  response.setHeader("Content-Type", "text/html");
  response.write("<!DOCTYPE html><title>page</title>");
});

server.registerPathHandler("/dummy", (request, response) => {
  response.setStatusLine(request.httpVersion, 200, "OK");
  response.setHeader("X-Remove-Me", "1");
  response.setHeader("X-Change-Me", "old");
  response.write("dummy");
});

server.registerPathHandler("/echo", (request, response) => {
  response.setStatusLine(request.httpVersion, 200, "OK");
  let get = name => (request.hasHeader(name) ? request.getHeader(name) : null);
  response.write(
    JSON.stringify({
      removed: get("X-Remove-Me"),
      changed: get("X-Change-Me"),
      added: get("X-Added"),
      binary: get("X-Binary"),
    })
  );
});

server.registerPathHandler("/redirected", (request, response) => {
  response.setStatusLine(request.httpVersion, 200, "OK");
  response.write("redirected");
});

function setNative(enabled) {
  Services.prefs.setBoolPref("extensions.webRequest.native_dispatch", enabled);
}

function loadRecorder() {
  return ExtensionTestUtils.loadExtension({
    manifest: {
      permissions: ["webRequest", "webRequestBlocking", "<all_urls>"],
    },
    background() {
      browser.webRequest.onBeforeRequest.addListener(
        details => {
          if (details.url.includes("/dummy")) {
            browser.test.sendMessage("details", details);
          }
        },
        { urls: ["http://example.com/*"] },
        ["blocking"]
      );
    },
  });
}

async function recordDetails(native) {
  setNative(native);
  let ext = loadRecorder();
  await ext.startup();
  Assert.equal(
    WebRequest.nativeBeforeRequestActive,
    native,
    `native dispatch active: ${native}`
  );
  let page = await ExtensionTestUtils.loadContentPage("http://example.com/");
  let [, details] = await Promise.all([
    page.spawn([], () => content.fetch("/dummy?x").then(r => r.text())),
    ext.awaitMessage("details"),
  ]);
  await page.close();
  await ext.unload();
  return details;
}

add_task(async function test_details_match_js_path() {
  let jsDetails = await recordDetails(false);
  let nativeDetails = await recordDetails(true);

  for (let key of ["requestId", "timeStamp"]) {
    Assert.equal(typeof nativeDetails[key], typeof jsDetails[key], key);
    delete jsDetails[key];
    delete nativeDetails[key];
  }
  Assert.deepEqual(
    Object.keys(nativeDetails).sort(),
    Object.keys(jsDetails).sort(),
    "same properties"
  );
  for (let key of Object.keys(jsDetails)) {
    if (key == "frameId" || key == "parentFrameId" || key == "documentId") {
      // These depend on the page instance.
      Assert.equal(
        typeof nativeDetails[key],
        typeof jsDetails[key],
        `same type: ${key}`
      );
      continue;
    }
    Assert.deepEqual(nativeDetails[key], jsDetails[key], `same value: ${key}`);
  }
});

async function recordNotifications(native) {
  setNative(native);
  let ext = ExtensionTestUtils.loadExtension({
    manifest: {
      permissions: ["webRequest", "webRequestBlocking", "<all_urls>"],
    },
    background() {
      let events = [];
      let filter = { urls: ["http://example.com/dummy*"] };
      let record = name => details => {
        events.push({ name, details });
        // onCompleted and onErrorOccurred are the last events of the two
        // requests.
        let done = events.filter(e =>
          ["onCompleted", "onErrorOccurred"].includes(e.name)
        );
        if (done.length == 2) {
          browser.test.sendMessage("done");
        }
      };
      browser.webRequest.onResponseStarted.addListener(
        record("onResponseStarted"),
        filter
      );
      browser.webRequest.onCompleted.addListener(
        record("onCompleted"),
        filter,
        ["responseHeaders"]
      );
      browser.webRequest.onErrorOccurred.addListener(
        record("onErrorOccurred"),
        filter
      );
      browser.webRequest.onHeadersReceived.addListener(
        record("onHeadersReceived"),
        filter,
        ["blocking", "responseHeaders"]
      );
      browser.webRequest.onBeforeRequest.addListener(
        details => {
          if (details.url.endsWith("?fail")) {
            return { cancel: true };
          }
        },
        filter,
        ["blocking"]
      );
      browser.test.onMessage.addListener(() => {
        browser.test.sendMessage("events", events);
      });
    },
  });
  await ext.startup();
  let expected = native
    ? [
        "onBeforeRequest",
        "onCompleted",
        "onErrorOccurred",
        "onHeadersReceived",
        "onResponseStarted",
      ]
    : [];
  Assert.deepEqual(
    WebRequest.nativeEventsActive.sort(),
    expected,
    `native events with native=${native}`
  );
  let page = await ExtensionTestUtils.loadContentPage("http://example.com/");
  await page.spawn([], async () => {
    await content.fetch("/dummy?ok").then(r => r.text());
    await content.fetch("/dummy?fail").catch(() => {});
  });
  await page.close();
  await ext.awaitMessage("done");
  ext.sendMessage("dump");
  let events = await ext.awaitMessage("events");
  await ext.unload();
  return events;
}

add_task(async function test_notification_details_match_js_path() {
  let js = await recordNotifications(false);
  let native = await recordNotifications(true);
  let describe = events =>
    events.map(e => `${e.name} ${e.details.url}`).join(", ");
  info(`JS path events: ${describe(js)}`);
  info(`native path events: ${describe(native)}`);
  Assert.deepEqual(
    native.map(e => `${e.name} ${e.details.url}`),
    js.map(e => `${e.name} ${e.details.url}`),
    "same events in the same order"
  );
  for (let i = 0; i < Math.min(js.length, native.length); i++) {
    let event = js[i].name;
    let a = js[i].details;
    let b = native[i].details;
    for (let key of [
      "requestId",
      "timeStamp",
      "frameId",
      "parentFrameId",
      "documentId",
    ]) {
      Assert.equal(typeof b[key], typeof a[key], `${event}: type of ${key}`);
      delete a[key];
      delete b[key];
    }
    Assert.deepEqual(
      Object.keys(b).sort(),
      Object.keys(a).sort(),
      `${event}: same properties`
    );
    for (let key of Object.keys(a)) {
      if (key == "responseHeaders") {
        let names = h => h.map(x => x.name.toLowerCase()).sort();
        Assert.deepEqual(
          names(b[key]),
          names(a[key]),
          `${event}: header names`
        );
        continue;
      }
      if (key == "requestSize" || key == "responseSize") {
        // The JS path reads ChannelWrapper's [Cached] size attributes, which
        // are only refreshed by ChannelWrapper.get(), so it can report a
        // value from an earlier event. The native path reads them fresh.
        Assert.greaterOrEqual(b[key], a[key], `${event}: ${key}`);
        continue;
      }
      Assert.deepEqual(b[key], a[key], `${event}: same value for ${key}`);
    }
  }
});

add_task(async function test_cancel_and_redirect() {
  setNative(true);
  let ext = ExtensionTestUtils.loadExtension({
    manifest: {
      permissions: ["webRequest", "webRequestBlocking", "<all_urls>"],
    },
    background() {
      browser.webRequest.onBeforeRequest.addListener(
        details => {
          if (details.url.endsWith("?cancel")) {
            return { cancel: true };
          }
          if (details.url.endsWith("?redirect")) {
            return { redirectUrl: "http://example.com/redirected" };
          }
          return {};
        },
        { urls: ["http://example.com/dummy*"] },
        ["blocking"]
      );
    },
  });
  await ext.startup();
  Assert.ok(WebRequest.nativeBeforeRequestActive, "native dispatch active");

  let page = await ExtensionTestUtils.loadContentPage("http://example.com/");
  let results = await page.spawn([], async () => {
    let get = url =>
      content.fetch(url).then(
        r => r.text(),
        e => `error: ${e.name}`
      );
    return {
      plain: await get("/dummy"),
      cancel: await get("/dummy?cancel"),
      redirect: await get("/dummy?redirect"),
    };
  });
  await page.close();

  Assert.equal(results.plain, "dummy", "unmodified request");
  Assert.equal(results.cancel, "error: TypeError", "canceled request");
  Assert.equal(results.redirect, "redirected", "redirected request");
  await ext.unload();
});

async function runHeaderChanges(native) {
  setNative(native);
  let ext = ExtensionTestUtils.loadExtension({
    manifest: {
      permissions: ["webRequest", "webRequestBlocking", "<all_urls>"],
    },
    background() {
      browser.webRequest.onHeadersReceived.addListener(
        details => {
          if (details.url.endsWith("?cancel")) {
            return { cancel: true };
          }
          if (details.url.endsWith("?redirect")) {
            return { redirectUrl: "http://example.com/redirected" };
          }
          let headers = details.responseHeaders.filter(
            h => h.name.toLowerCase() != "x-remove-me"
          );
          for (let h of headers) {
            if (h.name.toLowerCase() == "x-change-me") {
              h.value = "new";
            }
          }
          headers.push({ name: "X-Added", value: "added" });
          headers.push({
            name: "X-Binary",
            binaryValue: [...new TextEncoder().encode("bin")],
          });
          return { responseHeaders: headers };
        },
        { urls: ["http://example.com/dummy*"] },
        ["blocking", "responseHeaders"]
      );
    },
  });
  await ext.startup();
  Assert.equal(
    WebRequest.nativeEventsActive.includes("onHeadersReceived"),
    native,
    `native onHeadersReceived: ${native}`
  );
  let page = await ExtensionTestUtils.loadContentPage("http://example.com/");
  let results = await page.spawn([], async () => {
    let get = url =>
      content.fetch(url).then(
        async r => ({
          body: await r.text(),
          removed: r.headers.get("X-Remove-Me"),
          changed: r.headers.get("X-Change-Me"),
          added: r.headers.get("X-Added"),
          binary: r.headers.get("X-Binary"),
        }),
        e => `error: ${e.name}`
      );
    return {
      plain: await get("/dummy"),
      cancel: await get("/dummy?cancel"),
      redirect: await get("/dummy?redirect"),
    };
  });
  await page.close();
  await ext.unload();
  return results;
}

add_task(async function test_onHeadersReceived_changes() {
  let js = await runHeaderChanges(false);
  let native = await runHeaderChanges(true);
  Assert.deepEqual(
    js.plain,
    {
      body: "dummy",
      removed: null,
      changed: "new",
      added: "added",
      binary: "bin",
    },
    "JS path header changes"
  );
  Assert.deepEqual(native, js, "native path matches the JS path");
  Assert.equal(native.cancel, "error: TypeError", "canceled request");
  Assert.equal(native.redirect.body, "redirected", "redirected request");
});

async function runRequestHeaderChanges(native) {
  setNative(native);
  let ext = ExtensionTestUtils.loadExtension({
    manifest: {
      permissions: ["webRequest", "webRequestBlocking", "<all_urls>"],
    },
    background() {
      let sent = [];
      browser.webRequest.onBeforeSendHeaders.addListener(
        details => {
          if (details.url.endsWith("?cancel")) {
            return { cancel: true };
          }
          let headers = details.requestHeaders.filter(
            h => h.name.toLowerCase() != "x-remove-me"
          );
          for (let h of headers) {
            if (h.name.toLowerCase() == "x-change-me") {
              h.value = "new";
            }
          }
          headers.push({ name: "X-Added", value: "added" });
          headers.push({
            name: "X-Binary",
            binaryValue: [...new TextEncoder().encode("bin")],
          });
          return { requestHeaders: headers };
        },
        { urls: ["http://example.com/echo*"] },
        ["blocking", "requestHeaders"]
      );
      browser.webRequest.onSendHeaders.addListener(
        details => {
          let names = details.requestHeaders.map(h => h.name.toLowerCase());
          sent.push({
            url: details.url.replace(/.*\//, ""),
            removed: names.includes("x-remove-me"),
            added: names.includes("x-added"),
          });
        },
        { urls: ["http://example.com/echo*"] },
        ["requestHeaders"]
      );
      browser.test.onMessage.addListener(() => {
        browser.test.sendMessage("sent", sent);
      });
    },
  });
  await ext.startup();
  Assert.equal(
    WebRequest.nativeEventsActive.includes("onBeforeSendHeaders"),
    native,
    `native onBeforeSendHeaders: ${native}`
  );
  let page = await ExtensionTestUtils.loadContentPage("http://example.com/");
  let results = await page.spawn([], async () => {
    let get = url =>
      content
        .fetch(url, { headers: { "X-Remove-Me": "1", "X-Change-Me": "old" } })
        .then(
          r => r.json(),
          e => `error: ${e.name}`
        );
    return {
      plain: await get("/echo"),
      cancel: await get("/echo?cancel"),
    };
  });
  await page.close();
  ext.sendMessage("get");
  results.sent = await ext.awaitMessage("sent");
  await ext.unload();
  return results;
}

add_task(async function test_onBeforeSendHeaders_changes() {
  let js = await runRequestHeaderChanges(false);
  let native = await runRequestHeaderChanges(true);
  Assert.deepEqual(
    js.plain,
    { removed: null, changed: "new", added: "added", binary: "bin" },
    "JS path header changes"
  );
  Assert.deepEqual(
    js.sent,
    [{ url: "echo", removed: false, added: true }],
    "JS path onSendHeaders sees the changes, not for canceled requests"
  );
  Assert.deepEqual(native, js, "native path matches the JS path");
  Assert.equal(native.cancel, "error: TypeError", "canceled request");
});

add_task(async function test_listener_order() {
  setNative(true);
  // The first extension answers late without changes, the second cancels.
  // Results must be applied in registration order.
  let slow = ExtensionTestUtils.loadExtension({
    manifest: {
      permissions: ["webRequest", "webRequestBlocking", "<all_urls>"],
    },
    background() {
      browser.webRequest.onBeforeRequest.addListener(
        () => {
          browser.test.sendMessage("slow-called");
          // The delay makes this listener answer after the next one.
          // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
          return new Promise(resolve => setTimeout(() => resolve({}), 200));
        },
        { urls: ["http://example.com/dummy*"] },
        ["blocking"]
      );
    },
  });
  let canceler = ExtensionTestUtils.loadExtension({
    manifest: {
      permissions: ["webRequest", "webRequestBlocking", "<all_urls>"],
    },
    background() {
      browser.webRequest.onBeforeRequest.addListener(
        () => ({ cancel: true }),
        { urls: ["http://example.com/dummy*"] },
        ["blocking"]
      );
    },
  });
  await slow.startup();
  await canceler.startup();
  Assert.ok(WebRequest.nativeBeforeRequestActive, "native dispatch active");

  let page = await ExtensionTestUtils.loadContentPage("http://example.com/");
  let [result] = await Promise.all([
    page.spawn([], () =>
      content.fetch("/dummy").then(
        r => r.text(),
        e => `error: ${e.name}`
      )
    ),
    slow.awaitMessage("slow-called"),
  ]);
  await page.close();
  Assert.equal(result, "error: TypeError", "second extension canceled");

  await slow.unload();
  await canceler.unload();
});

add_task(async function test_requestBody_stays_on_js_path() {
  setNative(true);
  let ext = ExtensionTestUtils.loadExtension({
    manifest: {
      permissions: ["webRequest", "webRequestBlocking", "<all_urls>"],
    },
    background() {
      browser.webRequest.onBeforeRequest.addListener(
        () => {},
        { urls: ["http://example.com/*"] },
        ["blocking", "requestBody"]
      );
    },
  });
  await ext.startup();
  Assert.ok(
    !WebRequest.nativeBeforeRequestActive,
    "requestBody listeners use the JS path"
  );
  await ext.unload();
  Services.prefs.clearUserPref("extensions.webRequest.native_dispatch");
});
