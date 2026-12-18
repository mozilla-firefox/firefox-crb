/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

const TOPIC = "intl:web-locales-changed";

function expectNotification(fn) {
  let count = 0;
  const observer = () => ++count;
  Services.obs.addObserver(observer, TOPIC);
  try {
    fn();
  } finally {
    Services.obs.removeObserver(observer, TOPIC);
  }
  return count;
}

add_task(function test_web_locales_changed() {
  Services.locale.availableLocales = ["en-US", "fr"];
  Services.prefs.clearUserPref("intl.accept_languages");
  Services.locale.requestedLocales = ["en-US"];
  // Prime the cached value.
  Services.locale.acceptLanguages;

  Assert.equal(
    expectNotification(() => {
      Services.locale.requestedLocales = ["fr"];
    }),
    1,
    "Changing the app locale changes the default web locales"
  );

  Assert.equal(
    expectNotification(() => {
      Services.prefs.setCharPref("intl.accept_languages", "de, it");
    }),
    1,
    "Setting the pref changes the web locales"
  );
  Assert.deepEqual(Services.locale.acceptLanguages, ["de", "it"]);

  Assert.equal(
    expectNotification(() => {
      Services.locale.requestedLocales = ["en-US"];
    }),
    0,
    "App locale changes do not matter while the pref is set"
  );

  Assert.equal(
    expectNotification(() => {
      Services.prefs.clearUserPref("intl.accept_languages");
    }),
    1,
    "Clearing the pref changes the web locales"
  );
});
