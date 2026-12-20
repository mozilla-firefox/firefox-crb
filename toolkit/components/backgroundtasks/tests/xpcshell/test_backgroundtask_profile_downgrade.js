/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

setupProfileService();

add_task(async function test_backgroundtask_runs_on_downgraded_profile() {
  let profileService = Cc["@mozilla.org/toolkit/profile-service;1"].getService(
    Ci.nsIToolkitProfileService
  );

  let profile = profileService.createUniqueProfile(
    do_get_profile(),
    "test_downgraded_profile",
    "tests"
  );

  let compatFile = profile.rootDir.clone();
  compatFile.append("compatibility.ini");
  await IOUtils.writeUTF8(
    compatFile.path,
    "[Compatibility]\nLastVersion=999.0_20991231000000/20991231000000\n"
  );

  // The task exits with 4 when it runs. A blocked downgrade exits with 0.
  let exitCode = await do_backgroundtask("backgroundtask_specific_pref", {
    extraEnv: { XRE_PROFILE_PATH: profile.rootDir.path },
  });
  Assert.equal(4, exitCode);
});
