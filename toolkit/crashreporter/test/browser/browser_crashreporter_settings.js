/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

async function with_settings_file(settings_content, then) {
  return await with_fake_appdir(async appD => {
    const settings = appD.clone();
    settings.append("Crash Reports");
    settings.append("crashreporter_settings.json");
    settings.create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o666);
    writeDataToFile(settings, settings_content);

    return await then(settings);
  });
}

add_task(async function test_submit_reports_no_file() {
  await with_fake_appdir(async () => {
    const crashReporter = Services.appinfo;

    // Reading the property attempts to load the file.
    // Default is true
    Assert.ok(crashReporter.submitReports);
  });
});

add_task(async function test_submit_reports_disabled() {
  await with_settings_file('{"submit_report":false}', async () => {
    const crashReporter = Services.appinfo;
    Assert.ok(!crashReporter.submitReports);
  });
});

add_task(async function test_submit_reports_enabled() {
  await with_settings_file('{"submit_report":true}', async () => {
    const crashReporter = Services.appinfo;
    Assert.ok(crashReporter.submitReports);
  });
});

add_task(async function test_submit_reports_invalid() {
  await with_settings_file('{"submit_report":0', async () => {
    const crashReporter = Services.appinfo;
    Assert.ok(crashReporter.submitReports);
  });

  await with_settings_file("[]", async () => {
    const crashReporter = Services.appinfo;
    Assert.ok(crashReporter.submitReports);
  });

  await with_settings_file("arbitrary content", async () => {
    const crashReporter = Services.appinfo;
    Assert.ok(crashReporter.submitReports);
  });
});

add_task(async function test_submit_reports_set() {
  await with_settings_file('{"submit_report":false}', async settingsFile => {
    const crashReporter = Services.appinfo;
    crashReporter.submitReports = true;
    const content = readDataFromFile(settingsFile);
    // Whitespace replace is a little brittle, but in this case the rest of the
    // semantic content shouldn't have whitespace.
    Assert.equal(content.replaceAll(/\s/g, ""), '{"submit_report":true}');
  });
});
