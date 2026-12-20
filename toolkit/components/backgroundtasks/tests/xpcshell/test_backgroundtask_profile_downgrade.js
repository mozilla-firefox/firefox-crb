/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

setupProfileService();

add_task(async function test_backgroundtask_runs_on_downgraded_profile() {
  let profileService = Cc["@mozilla.org/toolkit/profile-service;1"].getService(
    Ci.nsIToolkitProfileService
  );

  let profD = do_get_profile();
  profD.append("test_downgraded_profile");
  let profile = profileService.createUniqueProfile(
    profD,
    "test_downgraded_profile",
    "tests"
  );
  registerCleanupFunction(() => {
    profile.remove(true);
  });

  let compatFile = profile.rootDir.clone();
  compatFile.append("compatibility.ini");
  await IOUtils.writeUTF8(
    compatFile.path,
    "[Compatibility]\nLastVersion=999.0_20991231000000/20991231000000\n"
  );

  // When the task runs, it exits with the default value of
  // `test.backgroundtask_specific_pref.exitCode`. A blocked downgrade exits
  // with 0.
  let exitCode = await do_backgroundtask("backgroundtask_specific_pref", {
    extraEnv: { XRE_PROFILE_PATH: profile.rootDir.path },
  });
  Assert.equal(79, exitCode);
});
