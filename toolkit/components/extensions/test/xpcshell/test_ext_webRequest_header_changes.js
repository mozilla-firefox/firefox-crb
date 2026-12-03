"use strict";

// Edge cases of applying the requestHeaders and responseHeaders results of
// blocking webRequest listeners.

const server = createHttpServer({ hosts: ["example.com"] });

server.registerPathHandler("/", (request, response) => {
  response.setHeader("Content-Type", "text/html");
  response.write("<!DOCTYPE html><title>page</title>");
});

server.registerPathHandler("/echo", (request, response) => {
  response.setStatusLine(request.httpVersion, 200, "OK");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("X-Response", "original");
  let get = name => (request.hasHeader(name) ? request.getHeader(name) : null);
  response.write(
    JSON.stringify({
      keep: get("X-Keep"),
      good: get("X-Good"),
      bad: get("X-Bad"),
      binary: get("X-Binary"),
    })
  );
});

async function fetchEcho(query) {
  let page = await ExtensionTestUtils.loadContentPage("http://example.com/");
  let result = await page.spawn([query], async q => {
    let response = await content.fetch(`/echo?${q}`, {
      headers: { "X-Keep": "1" },
    });
    return {
      body: await response.json(),
      frameOptions: response.headers.get("X-Frame-Options"),
      response: response.headers.get("X-Response"),
    };
  });
  await page.close();
  return result;
}

add_task(async function test_request_header_edge_cases() {
  let extension = ExtensionTestUtils.loadExtension({
    manifest: {
      permissions: ["webRequest", "webRequestBlocking", "<all_urls>"],
    },
    background() {
      browser.webRequest.onBeforeSendHeaders.addListener(
        ({ url, requestHeaders }) => {
          let query = new URL(url).search.slice(1);
          if (query == "invalid") {
            return { requestHeaders: [{ name: 5, value: "x" }] };
          }
          if (query == "bytestring") {
            return {
              requestHeaders: [
                ...requestHeaders,
                { name: "X-Bad", value: "Ā" },
                { name: "X-Good", value: "ok" },
              ],
            };
          }
          if (query == "binary") {
            return {
              requestHeaders: [
                ...requestHeaders,
                { name: "X-Binary", binaryValue: [0x62, 0x69, 0x6e] },
              ],
            };
          }
          return {};
        },
        { urls: ["http://example.com/echo*"] },
        ["blocking", "requestHeaders"]
      );
    },
  });
  await extension.startup();

  let { messages, result } = await promiseConsoleOutput(() =>
    fetchEcho("invalid")
  );
  Assert.deepEqual(
    result.body,
    { keep: "1", good: null, bad: null, binary: null },
    "An invalid header array changes nothing"
  );
  Assert.ok(
    messages.some(m => /Invalid header array/.test(m.message)),
    "The invalid header array is reported"
  );

  ({ messages, result } = await promiseConsoleOutput(() =>
    fetchEcho("bytestring")
  ));
  Assert.deepEqual(
    result.body,
    { keep: "1", good: "ok", bad: null, binary: null },
    "A value that is not a ByteString only fails its own header"
  );
  Assert.ok(
    messages.some(m => /Error setting request header X-Bad/.test(m.message)),
    "The failed header is reported"
  );

  result = await fetchEcho("binary");
  Assert.equal(result.body.binary, "bin", "binaryValue is applied");

  await extension.unload();
});

add_task(async function test_mv3_restricted_response_headers() {
  let extension = ExtensionTestUtils.loadExtension({
    manifest: {
      manifest_version: 3,
      permissions: ["webRequest", "webRequestBlocking"],
      host_permissions: ["<all_urls>"],
      granted_host_permissions: true,
      background: { scripts: ["background.js"] },
    },
    files: {
      "background.js"() {
        browser.webRequest.onHeadersReceived.addListener(
          ({ responseHeaders }) => {
            return {
              responseHeaders: responseHeaders.map(h => {
                let name = h.name.toLowerCase();
                if (name == "x-frame-options" || name == "x-response") {
                  return { name: h.name, value: "changed" };
                }
                return h;
              }),
            };
          },
          { urls: ["http://example.com/echo*"] },
          ["blocking", "responseHeaders"]
        );
        browser.test.sendMessage("ready");
      },
    },
  });
  await extension.startup();
  await extension.awaitMessage("ready");

  let { messages, result } = await promiseConsoleOutput(() => fetchEcho("mv3"));
  Assert.equal(result.frameOptions, "DENY", "Restricted header is unchanged");
  Assert.equal(result.response, "changed", "Other headers can be changed");
  Assert.ok(
    messages.some(m =>
      /Disallowed change restricted response header X-Frame-Options/i.test(
        m.message
      )
    ),
    "The disallowed change is reported"
  );

  await extension.unload();
});
