/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

/**
 * nsIGIOService.getMimeTypeFromExtension must not return a type GLib is
 * uncertain about, e.g. when several types claim the same extension.
 */

const PREF = "widget.gtk.gio-reject-uncertain-mime-type";

add_setup(async function () {
  const root = await IOUtils.createUniqueDirectory(
    PathUtils.tempDir,
    "gio-uncertain-type"
  );
  registerCleanupFunction(() => IOUtils.remove(root, { recursive: true }));

  await IOUtils.makeDirectory(PathUtils.join(root, "mime"));
  await IOUtils.writeUTF8(
    PathUtils.join(root, "mime", "globs2"),
    "50:application/x-moz-certain:*.mozcertain\n" +
      "50:application/x-moz-ambiguous-a:*.mozambiguous\n" +
      "50:application/x-moz-ambiguous-b:*.mozambiguous\n"
  );
  Services.env.set("XDG_CONFIG_HOME", root);
  Services.env.set("XDG_CONFIG_DIRS", root);
  Services.env.set("XDG_DATA_HOME", root);
  Services.env.set("XDG_DATA_DIRS", root);
  registerCleanupFunction(() => Services.prefs.clearUserPref(PREF));
});

add_task(function test_uncertain_type_rejected() {
  const gio = Cc["@mozilla.org/gio-service;1"].getService(Ci.nsIGIOService);
  Services.prefs.setBoolPref(PREF, true);
  Assert.equal(
    gio.getMimeTypeFromExtension("mozcertain"),
    "application/x-moz-certain"
  );
  Assert.throws(
    () => gio.getMimeTypeFromExtension("mozambiguous"),
    /NS_ERROR_FAILURE/
  );
  Assert.throws(
    () => gio.getMimeTypeFromExtension("mozunknown"),
    /NS_ERROR_FAILURE/
  );
});

add_task(function test_uncertain_type_allowed_with_pref_off() {
  const gio = Cc["@mozilla.org/gio-service;1"].getService(Ci.nsIGIOService);
  Services.prefs.setBoolPref(PREF, false);
  Assert.ok(
    gio
      .getMimeTypeFromExtension("mozambiguous")
      .startsWith("application/x-moz-ambiguous-")
  );
  Assert.equal(
    gio.getMimeTypeFromExtension("mozunknown"),
    "application/octet-stream"
  );
});
