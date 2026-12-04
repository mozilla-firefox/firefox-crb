let timer;

function handleRequest(request, response) {
  if (request.queryString == "reset") {
    setState("count", "0");
    response.write("");
    return;
  }
  if (request.queryString == "count") {
    response.setHeader("Cache-Control", "no-store", false);
    response.write(getState("count") || "0");
    return;
  }

  setState("count", String(Number(getState("count") || "0") + 1));
  response.setHeader("Cache-Control", "no-store", false);
  response.setHeader("Content-Type", "text/javascript", false);
  response.processAsync();
  timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
  timer.initWithCallback(
    () => {
      response.write(
        "window.Lib = { id: (window.libCount = (window.libCount || 0) + 1) };" +
          "log.push('lib ' + Lib.id);"
      );
      response.finish();
    },
    300,
    Ci.nsITimer.TYPE_ONE_SHOT
  );
}
