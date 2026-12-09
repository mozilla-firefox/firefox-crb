// Serves a script which records its name in window.order.
//   name=N     the name to record
//   hold=K     don't finish the response until unblock=K is requested
//   unblock=K  finish the response held with hold=K
//   delay=MS   with unblock, wait this long before finishing

// Global to avoid getting GCed, which would cancel the timer.
var timer;

function unblock(key, delay = 0) {
  let held = null;
  getObjectState("ignoreScriptAsync_" + key, x => {
    held = x?.wrappedJSObject.response;
  });
  if (!held || delay) {
    timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    timer.initWithCallback(
      () => unblock(key),
      delay || 50,
      Ci.nsITimer.TYPE_ONE_SHOT
    );
    return;
  }
  setObjectState("ignoreScriptAsync_" + key, null);
  held.finish();
}

function handleRequest(request, response) {
  const query = new URLSearchParams(request.queryString);

  response.setHeader("Cache-Control", "no-cache", false);
  response.setHeader("Content-Type", "text/javascript", false);

  if (query.has("unblock")) {
    unblock(query.get("unblock"), Number(query.get("delay") ?? 0));
    return;
  }

  if (query.has("hold")) {
    response.processAsync();
    const state = {
      response,
      QueryInterface: ChromeUtils.generateQI([]),
    };
    state.wrappedJSObject = state;
    setObjectState("ignoreScriptAsync_" + query.get("hold"), state);
  }
  response.write(`window.order.push(${JSON.stringify(query.get("name"))});`);
}
