/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

function handleRequest(request, response) {
  function header(name) {
    return request.hasHeader(name) ? request.getHeader(name) : null;
  }

  // Every response echoes the request it came from, so give it a fresh ETag.
  const etag = `"${Math.random()}"`;
  const body = JSON.stringify({
    etag,
    ifNoneMatch: header("If-None-Match"),
    pragma: header("Pragma"),
    cacheControl: header("Cache-Control"),
  });
  response.setHeader("Content-Type", "text/plain; charset=utf-8", false);
  response.setHeader("Cache-Control", "max-age=3600", false);
  response.setHeader("ETag", etag, false);
  response.setHeader("Content-Length", String(body.length), false);
  response.write(body);
}
