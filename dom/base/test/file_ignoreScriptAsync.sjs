// Serves a script which records its name in the test window's order array.
//   name=N     the name to record
//   hold=K     don't finish the response until unblock=K is requested
//   release=K  the script requests unblock=K after recording its name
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

  const name = JSON.stringify(query.get("name"));
  let body = `(window.order ?? parent.order).push(${name});`;
  if (query.has("release")) {
    body += `fetch("file_ignoreScriptAsync.sjs?unblock=${query.get("release")}");`;
  }

  if (query.has("hold")) {
    response.processAsync();
    const state = {
      response,
      QueryInterface() {
        return this;
      },
    };
    state.wrappedJSObject = state;
    setObjectState("ignoreScriptAsync_" + query.get("hold"), state);
  }
  response.write(body);
}
