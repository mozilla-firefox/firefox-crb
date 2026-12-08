/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// The push WebSocket hands out an auth prompt for proxy authentication only.

add_setup(function () {
  do_get_profile();
  setPrefs();
});

function getPromptProvider() {
  let socket = PushServiceWebSocket._makeWebSocket(
    Services.io.newURI("wss://push.example.org")
  );
  Assert.ok(socket.notificationCallbacks, "Socket has notification callbacks");
  return socket.notificationCallbacks.getInterface(Ci.nsIAuthPromptProvider);
}

add_task(function test_proxy_prompt() {
  let prompt = getPromptProvider().getAuthPrompt(
    Ci.nsIAuthPromptProvider.PROMPT_PROXY,
    Ci.nsIAuthPrompt2
  );
  Assert.ok(
    prompt instanceof Ci.nsIAuthPrompt2,
    "Proxy authentication gets a prompt"
  );
});

add_task(function test_no_server_prompt() {
  Assert.throws(
    () =>
      getPromptProvider().getAuthPrompt(
        Ci.nsIAuthPromptProvider.PROMPT_NORMAL,
        Ci.nsIAuthPrompt2
      ),
    /NS_ERROR_NOT_AVAILABLE/,
    "Server authentication gets no prompt"
  );
});
