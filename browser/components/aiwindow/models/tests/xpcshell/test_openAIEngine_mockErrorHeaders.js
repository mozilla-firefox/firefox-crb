/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { openAIEngine } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs"
);

const PREF_MOCK_ERROR = "browser.smartwindow.mlpa.mockError";

registerCleanupFunction(() => Services.prefs.clearUserPref(PREF_MOCK_ERROR));

add_task(function test_no_pref() {
  Services.prefs.clearUserPref(PREF_MOCK_ERROR);
  Assert.deepEqual(openAIEngine.mockErrorHeaders("chat"), {});
});

add_task(function test_invalid_json() {
  Services.prefs.setStringPref(PREF_MOCK_ERROR, "chat:12");
  Assert.deepEqual(openAIEngine.mockErrorHeaders("chat"), {});
});

add_task(function test_codes_per_target() {
  // Stores the string '{"chat":12,"refresh":"upstream-501"}'.
  Services.prefs.setStringPref(
    PREF_MOCK_ERROR,
    JSON.stringify({ chat: 12, refresh: "upstream-501" })
  );
  Assert.deepEqual(openAIEngine.mockErrorHeaders("chat"), {
    "x-mlpa-mock-error": "12",
  });
  Assert.deepEqual(
    openAIEngine.mockErrorHeaders("chat", "x-mlpa-mock-error-after-chunks"),
    { "x-mlpa-mock-error-after-chunks": "12" }
  );
  Assert.deepEqual(openAIEngine.mockErrorHeaders("refresh"), {
    "x-mlpa-mock-error": "upstream-501",
  });
  Assert.deepEqual(openAIEngine.mockErrorHeaders("issue"), {});
});
