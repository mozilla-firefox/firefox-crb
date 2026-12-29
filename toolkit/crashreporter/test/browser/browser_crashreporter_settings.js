/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

async function test_with_settings_file(settings_content, then) {
  const appD = make_fake_appdir();
  const settings = appD.clone();
  settings.append("Crash Reports");
  settings.append("crashreporter_settings.json");
  settings.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o666);
  writeDataToFile(settings, settings_content);

  await then(settings);

  cleanup_fake_appdir();
}

add_task(async function test_submit_reports_no_file() {
  const crashReporter = Cc["@mozilla.org/toolkit/crash-reporter;1"].getService(
    Ci.nsICrashReporter
  );

  // Reading the property attempts to load the file.
  // Default is true
  Assert.ok(crashReporter.submitReports);
});

add_task(async function test_submit_reports_disabled() {
  await test_with_settings_file("{\"submit_report\":false}", async () => {
    const crashReporter = Cc["@mozilla.org/toolkit/crash-reporter;1"].getService(
      Ci.nsICrashReporter
    );
    Assert.ok(!crashReporter.submitReports);
  });
});

add_task(async function test_submit_reports_enabled() {
  await test_with_settings_file("{\"submit_report\":true}", async () => {
    const crashReporter = Cc["@mozilla.org/toolkit/crash-reporter;1"].getService(
      Ci.nsICrashReporter
    );
    Assert.ok(crashReporter.submitReports);
  });
});

add_task(async function test_submit_reports_invalid() {
  await test_with_settings_file("{\"submit_report\":0", async () => {
    const crashReporter = Cc["@mozilla.org/toolkit/crash-reporter;1"].getService(
      Ci.nsICrashReporter
    );
    Assert.ok(crashReporter.submitReports);
  });

  await test_with_settings_file("[]", async () => {
    const crashReporter = Cc["@mozilla.org/toolkit/crash-reporter;1"].getService(
      Ci.nsICrashReporter
    );
    Assert.ok(crashReporter.submitReports);
  });

  await test_with_settings_file("arbitrary content", async () => {
    const crashReporter = Cc["@mozilla.org/toolkit/crash-reporter;1"].getService(
      Ci.nsICrashReporter
    );
    Assert.ok(crashReporter.submitReports);
  });
});

add_task(async function test_submit_reports_set() {
  await test_with_settings_file("{\"submit_report\":false}", async (settingsFile) => {
    const crashReporter = Cc["@mozilla.org/toolkit/crash-reporter;1"].getService(
      Ci.nsICrashReporter
    );
    crashReporter.submitReports = true;
    const content = readDataFromFile(settingsFile);
    // Whitespace replace is a little brittle, but in this case the rest of the
    // semantic content shouldn't have whitespace.
    Assert.equal(content.replaceAll(/\s/g,""), "{\"submit_report\":true}");
  });
});
