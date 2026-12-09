function handleRequest(request, response) {
  if (request.queryString == "cache") {
    response.setHeader("Cache-Control", "max-age=3600", false);
  } else {
    response.setHeader("Cache-Control", "no-store", false);
  }
  response.setHeader("Content-Type", "text/plain", false);
  response.write("x");
}
