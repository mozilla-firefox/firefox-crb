/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

function run_test() {
  const [webLocale] = Services.locale.acceptLanguages;
  const nullLocale = Cu.evalInSandbox(
    "new Intl.NumberFormat().resolvedOptions().locale",
    Cu.Sandbox(null)
  );
  equal(nullLocale, webLocale, "Default locale is the first accept-languages locale");

  const rpLocale = Services.locale.regionalPrefsLocale;
  const systemLocale = Cu.evalInSandbox(
    "new Intl.NumberFormat().resolvedOptions().locale",
    Cu.Sandbox(Services.scriptSecurityManager.getSystemPrincipal())
  );
  equal(systemLocale, rpLocale, "System locale is the regional prefs locale");

  Services.prefs.setCharPref("intl.accept_languages", "fr, de");
  const prefLocale = Cu.evalInSandbox(
    "new Intl.NumberFormat().resolvedOptions().locale",
    Cu.Sandbox(null)
  );
  equal(prefLocale, "fr", "Default locale follows changes to the web locales");

  const systemLocaleAfter = Cu.evalInSandbox(
    "new Intl.NumberFormat().resolvedOptions().locale",
    Cu.Sandbox(Services.scriptSecurityManager.getSystemPrincipal())
  );
  equal(
    systemLocaleAfter,
    rpLocale,
    "System locale is unaffected by changes to the web locales"
  );
}
