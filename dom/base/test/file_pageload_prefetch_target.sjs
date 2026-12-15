"use strict";

// Keeps slow responses' timers alive until they fire.
const pendingTimers = new Set();

// "<!DOCTYPE html><title>prefetch target</title>" and "<p id=end>end</p>" as
// one gzip stream, split where the first part has been flushed.
// From zlib: compress(first) + flush(Z_SYNC_FLUSH), compress(second) + flush().
const GZIP_BODY =
  "\x1f\x8b\x08\x00\x00\x00\x00\x00\x02\x13\xb2\x51\x74\xf1\x77\x0e\x89\x0c" +
  "\x70\x55\xc8\x28\xc9\xcd\xb1\xb3\x29\xc9\x2c\xc9\x49\xb5\x2b\x28\x4a\x4d" +
  "\x4b\x2d\x49\xce\x50\x28\x49\x2c\x4a\x4f\x2d\xb1\xd1\x87\x08\x03\x00\x00" +
  "\x00\xff\xff";
const GZIP_END =
  "\xb3\x29\x50\xc8\x4c\xb1\x4d\xcd\x4b\xb1\x03\x62\x1b\xfd\x02\x3b\x00\x49" +
  "\x3d\x13\x4e\x3e\x00\x00\x00";

function hitsKey(token) {
  return `hits-${token}`;
}

function heldKey(token) {
  return `held-${token}`;
}

function handleRequest(request, response) {
  const params = new URLSearchParams(request.queryString);

  // ?count=<token>: report how many times that token's target was requested.
  if (params.has("count")) {
    response.setStatusLine(request.httpVersion, 200, "OK");
    response.setHeader("Content-Type", "text/plain", false);
    response.setHeader("Cache-Control", "no-store", false);
    response.write(getState(hitsKey(params.get("count"))) || "0");
    return;
  }

  // ?release=<token>: let that token's held response end.
  if (params.has("release")) {
    const key = heldKey(params.get("release"));
    getObjectState(key, held => held?.wrappedJSObject.release());
    setObjectState(key, null);
    response.setStatusLine(request.httpVersion, 200, "OK");
    response.setHeader("Cache-Control", "no-store", false);
    return;
  }

  // ?redirectto=<url>: redirect there.
  if (params.has("redirectto")) {
    response.setStatusLine(request.httpVersion, 302, "Found");
    response.setHeader("Cache-Control", "private, max-age=600", false);
    response.setHeader("Location", params.get("redirectto"), false);
    return;
  }

  // ?redirectonce=<url>&then=<url2>&r=<token>: redirect to <url> the first
  // time, and to <url2> from then on.
  if (params.has("redirectonce")) {
    const key = `redirected-${params.get("r")}`;
    const location = params.get(getState(key) ? "then" : "redirectonce");
    setState(key, "1");
    response.setStatusLine(request.httpVersion, 302, "Found");
    response.setHeader("Cache-Control", "no-store", false);
    response.setHeader("Location", location, false);
    return;
  }

  const token = params.get("v");
  setState(hitsKey(token), String(Number(getState(hitsKey(token))) + 1));

  response.setStatusLine(request.httpVersion, 200, "OK");
  response.setHeader("Content-Type", "text/html", false);

  // A no-store target is only reused by a navigation activated from its prefetch.
  const noStore = params.has("nostore");
  response.setHeader(
    "Cache-Control",
    noStore ? "no-store" : "private, max-age=600",
    false
  );

  let body = "<!DOCTYPE html><title>prefetch target</title>";

  // ?large=1: pad the body past a lowered max_body_bytes cap.
  if (params.has("large")) {
    body += "x".repeat(1024);
  }

  // ?held=1: send the headers and the body so far, and hold back the end of
  // the body until ?release=<token> is requested.
  // ?length=1 with it declares the body's length rather than leave it open.
  // ?abort=1 with it sends a chunked response that the release cuts short.
  // ?gzip=1 with it sends the plain body gzip-encoded.
  // ?encoding=<name> with it declares that content encoding for the plain
  // body.
  if (params.has("held")) {
    // ?bigend=1 with it pads the held back part of the body.
    let end = "<p id=end>end</p>";
    if (params.has("bigend")) {
      end =
        `<pre hidden id=padding>${"0123456789abcdef".repeat(32768)}</pre>` +
        end;
    }
    const abort = params.has("abort");
    if (abort) {
      response.seizePower();
      response.write(
        "HTTP/1.1 200 OK\r\n" +
          "Content-Type: text/html; charset=utf-8\r\n" +
          "Cache-Control: private, max-age=600\r\n" +
          "Transfer-Encoding: chunked\r\n\r\n" +
          `${body.length.toString(16)}\r\n${body}\r\n`
      );
    } else {
      // Without a charset the parser waits for more of the body to sniff it.
      response.setHeader("Content-Type", "text/html; charset=utf-8", false);
      if (params.has("gzip")) {
        response.setHeader("Content-Encoding", "gzip", false);
        body = GZIP_BODY;
        end = GZIP_END;
      }
      if (params.has("encoding")) {
        response.setHeader("Content-Encoding", params.get("encoding"), false);
      }
      if (params.has("length")) {
        response.setHeader(
          "Content-Length",
          String(body.length + end.length),
          false
        );
      }
      response.processAsync();
      response.write(body);
    }
    // A token's target can be requested more than once; release them all.
    let previous;
    getObjectState(heldKey(token), state => (previous = state));
    const held = {
      release() {
        try {
          if (!abort) {
            response.write(end);
          }
          response.finish();
        } catch (e) {
          // The client has gone away.
        }
        previous?.wrappedJSObject.release();
      },
      QueryInterface: ChromeUtils.generateQI([]),
    };
    held.wrappedJSObject = held;
    setObjectState(heldKey(token), held);
    return;
  }

  // ?slow=<ms>: hold back the whole response, headers included, so a
  // prefetch of this target is still in flight when the test navigates.
  // ?status=<code> with it answers with that status instead of 200.
  if (params.has("slow")) {
    response.processAsync();
    const timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    pendingTimers.add(timer);
    timer.init(
      () => {
        pendingTimers.delete(timer);
        if (params.has("status")) {
          response.setStatusLine(
            request.httpVersion,
            Number(params.get("status")),
            "Error"
          );
        }
        response.write(body);
        response.finish();
      },
      Number(params.get("slow")),
      Ci.nsITimer.TYPE_ONE_SHOT
    );
    return;
  }

  response.write(body);
}
