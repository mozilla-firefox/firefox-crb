/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const CHAT_PROVIDER_PREF = "browser.ml.chat.provider";

add_task(async function test_SET_SIDEBAR_CHAT_PROVIDER() {
  ok(!SidebarController.isOpen, "Sidebar initially closed");

  await SMATestUtils.executeAndValidateAction({
    type: "SET_SIDEBAR_CHAT_PROVIDER",
    data: {
      value: "https://chat.mistral.ai/chat",
    },
  });

  ok(SidebarController.isOpen, "Now open");
  Assert.ok(
    Services.prefs.prefHasUserValue(
      CHAT_PROVIDER_PREF,
      "https://chat.mistral.ai/chat"
    ),
    "Chat provider is set to the correct value"
  );

  await SMATestUtils.executeAndValidateAction({
    type: "SET_SIDEBAR_CHAT_PROVIDER",
    data: {
      value: "",
    },
  });

  Assert.ok(
    !Services.prefs.prefHasUserValue(CHAT_PROVIDER_PREF),
    "Chat provider is unset"
  );

  await Services.prefs.clearUserPref(CHAT_PROVIDER_PREF);
  SidebarController.hide();
});
