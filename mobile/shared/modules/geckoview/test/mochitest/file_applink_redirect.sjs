function handleRequest(request, response) {
  response.setStatusLine(request.httpVersion, 302, "Found");
  response.setHeader(
    "Location",
    "file_applink_page.html?" + request.queryString,
    false
  );
}
