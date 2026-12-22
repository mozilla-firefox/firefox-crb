requestLongerTimeout(4);

let rootDir = getRootDirectory(gTestPath);
let jar = getJar(rootDir);
if (jar) {
  let tmpdir = extractJarToTmp(jar);
  rootDir = "file://" + tmpdir.path + "/";
}
Services.scriptloader.loadSubScript(
  /* import-globals-from privacypane_tests_perwindow.js */
  rootDir + "privacypane_tests_perwindow.js",
  this
);

run_test_subset([
  test_custom_retention("rememberHistory"),
  test_custom_retention("rememberHistory"),
  test_custom_retention("rememberForms"),
  test_custom_retention("rememberForms"),
]);
