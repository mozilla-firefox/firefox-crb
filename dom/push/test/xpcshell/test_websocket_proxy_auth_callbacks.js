/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

// The push WebSocket hands out an auth prompt for proxy authentication only,
// and stops prompting once the user has cancelled one.

const { MockRegistrar } = ChromeUtils.importESModule(
  "resource://testing-common/MockRegistrar.sys.mjs"
);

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

function getProxyPrompt() {
  return getPromptProvider().getAuthPrompt(
    Ci.nsIAuthPromptProvider.PROMPT_PROXY,
    Ci.nsIAuthPrompt2
  );
}

// Shows one proxy prompt that ends with onAuthCancelled(userCancel), and
// returns whether the caller's callback was told.
function cancelProxyPrompt(userCancel) {
  let prompt = {
    QueryInterface: ChromeUtils.generateQI(["nsIAuthPrompt2"]),
    asyncPromptAuth(channel, callback, context) {
      callback.onAuthCancelled(context, userCancel);
      return null;
    },
  };
  let cid = MockRegistrar.register("@mozilla.org/prompter;1", {
    QueryInterface: ChromeUtils.generateQI(["nsIPromptFactory"]),
    getPrompt(win, iid) {
      return prompt.QueryInterface(iid);
    },
  });
  try {
    let cancelled = false;
    getProxyPrompt().asyncPromptAuth(
      null,
      {
        QueryInterface: ChromeUtils.generateQI(["nsIAuthPromptCallback"]),
        onAuthAvailable() {},
        onAuthCancelled() {
          cancelled = true;
        },
      },
      null,
      Ci.nsIAuthPrompt2.LEVEL_NONE,
      null
    );
    return cancelled;
  } finally {
    MockRegistrar.unregister(cid);
  }
}

add_task(function test_aborted_prompt_prompts_again() {
  Assert.ok(cancelProxyPrompt(false), "The callback was told");
  Assert.ok(
    getProxyPrompt() instanceof Ci.nsIAuthPrompt2,
    "A prompt that wasn't cancelled by the user doesn't stop later prompts"
  );
});

// Runs last: the cancellation lasts for the rest of the session.
add_task(function test_cancelled_prompt_is_not_shown_again() {
  Assert.ok(cancelProxyPrompt(true), "The callback was told");
  Assert.throws(
    getProxyPrompt,
    /NS_ERROR_NOT_AVAILABLE/,
    "Reconnects don't prompt again after the user cancelled"
  );
});
