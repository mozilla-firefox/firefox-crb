// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

// bug 1360493
// Launch the browser a number of times, testing startup hangs.

"use strict";

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs"
);
const { Subprocess } = ChromeUtils.importESModule(
  "resource://gre/modules/Subprocess.sys.mjs"
);
const { setTimeout, clearTimeout } = ChromeUtils.importESModule(
  "resource://gre/modules/Timer.sys.mjs"
);

// Generous, as launches get several times slower when other tests run at the
// same time; a launch that hangs never exits, whatever the deadline.
const APP_TIMER_TIMEOUT_MS = 1000 * 60;
const TRY_COUNT = 50;

function getFirefoxExecutablePath() {
  let file = Services.dirsvc.get("GreBinD", Ci.nsIFile);
  file.append(
    AppConstants.MOZ_APP_NAME + (AppConstants.platform == "win" ? ".exe" : "")
  );
  return file.path;
}

add_task(async function test_launch_without_hang() {
  let command = getFirefoxExecutablePath();
  let environment = {
    MOZ_CRASHREPORTER_DISABLE: null,
    MOZ_CRASHREPORTER: "1",
    MOZ_CRASHREPORTER_NO_REPORT: "1",
    MOZ_CRASHREPORTER_SHUTDOWN: "1",
    XPCOM_DEBUG_BREAK: "stack-and-abort",
  };

  for (let attempt = 1; attempt <= TRY_COUNT; attempt++) {
    info("Try attempt #" + attempt);
    let proc = await Subprocess.call({
      command,
      arguments: ["-test-launch-without-hang", "-wait-for-browser"],
      environment,
      environmentAppend: true,
      stderr: "stdout",
    });
    info("Launched " + command + " with pid " + proc.pid);

    let timer;
    let timedOut = new Promise(resolve => {
      // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
      timer = setTimeout(() => resolve(null), APP_TIMER_TIMEOUT_MS);
    });
    // Reading the output keeps the application from blocking on a full pipe.
    // It is only logged when the launch fails, to keep it out of the xpcshell
    // log. The crash helper the application starts inherits the pipe and may
    // outlive the application, so the end of the output isn't awaited.
    let output = "";
    (async () => {
      let chunk;
      while ((chunk = await proc.stdout.readString())) {
        output += chunk;
      }
    })();
    let result = await Promise.race([proc.wait(), timedOut]);
    clearTimeout(timer);

    if (!result) {
      await proc.kill();
      info("Application output:\n" + output);
      Assert.ok(false, "Launch application timer expired");
      return;
    }
    if (result.exitCode) {
      info("Application output:\n" + output);
    }
    Assert.equal(
      result.exitCode,
      0,
      "the application process exit value should be 0"
    );
  }
});
