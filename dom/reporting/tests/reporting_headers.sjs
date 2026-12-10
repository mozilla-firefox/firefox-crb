/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

// Responds with the Reporting-Endpoints and Report-To headers passed in the
// "endpoints" and "reportTo" query parameters.
function handleRequest(request, response) {
  let params = {};
  for (let pair of request.queryString.split("&")) {
    let [key, value] = pair.split("=");
    if (key) {
      params[key] = decodeURIComponent(value || "");
    }
  }

  response.setStatusLine(request.httpVersion, 200, "OK");
  response.setHeader("Content-Type", "text/html", false);
  response.setHeader("Cache-Control", "no-store", false);
  if ("endpoints" in params) {
    response.setHeader("Reporting-Endpoints", params.endpoints, false);
  }
  if ("reportTo" in params) {
    response.setHeader("Report-To", params.reportTo, false);
  }
  response.write("<html><body>reporting headers</body></html>");
}
