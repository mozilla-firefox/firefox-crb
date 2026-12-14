# Cross-platform checks: install and update review guidance

> The updater, the update service and much of the packaging code are shared by
> Windows, macOS and Linux, and by other applications built on toolkit. A fix
> for one platform is often written and tested on that platform only. Check
> what the change does everywhere the code is compiled or run.

## Where the code runs

- **List the platforms each changed line reaches.** `updater.cpp` and
  `UpdateService.sys.mjs` mix shared code with `#ifdef XP_WIN`, `XP_MACOSX` and
  `AppConstants.platform` branches. Say in the revision summary which platforms
  were built and run, and which were only checked by reading the code. A
  platform-specific workaround goes where the platform decision is made, not in
  shared code that happens to run only on that platform today.
- **The `#ifdef` names the real dependency.** For example
  `MOZ_MAINTENANCE_SERVICE`, `MOZ_BITS_DOWNLOAD`, `MOZ_VERIFY_MAR_SIGNATURE` or
  `MOZ_ZUCCHINI`, rather than an OS check that happens to match today
  (`toolkit/mozapps/update/tests/moz.build` uses the same configure values to
  pick test manifests).
- **Background update runs on Windows only.** `BackgroundUpdate.sys.mjs` reports
  `UNSUPPORTED_OS` on other platforms, and the macOS work is tracked in bug
  1653435. Don't assume a background task exists when reasoning about macOS or
  Linux.
- **Packaged builds turn the updater off at runtime.** MSIX, Snap, Flatpak and
  Mozilla's `.deb` package report `isPackagedApp`, and
  `UpdateServiceStub.updateDisabled` is true for them
  ({doc}`../PackagedBuilds`). A new update code path checks `disabled` the way
  the existing ones do, so it doesn't run where a package manager owns updates.
- **Other applications use the same code.** `UpdateService.sys.mjs` has checks
  for `AppConstants.MOZ_APP_NAME` other than `firefox`, and
  `downloadExtrasNotFirefox.js` tests the non-Firefox case. Thunderbird reports
  update problems of the same shape (bug 1963993, mentioned in bug 1941931
  comment 96). A change to names, paths or strings that assumes Firefox is
  checked against those cases.

## macOS bundle signatures

Apply the signature-preservation requirement in {doc}`change-readiness` to every changed install or update path that can affect an installed macOS bundle. Check intermediate, interrupted and failed states as well as the completed update. Include scratch, draft and backup locations in the review.

## Builds that are easy to miss

- **MinGW builds compile the Windows updater code too.** Bug 1973093 (a new
  `GetInstallationDirLayoutType` export, bug 1891616) and bug 2033931 (a Windows
  header included with the wrong case, which fails on case-sensitive file
  systems) both broke the tier-2 MinGW build. Check the case of new Windows
  header includes, and check new exports and imports against the MinGW job.
- **ESR, Beta and Nightly differ in branding and defaults.** Bug 2049995: an
  installer test failed on ESR after the uninstall key gained an "ESR" suffix
  (bug 1987156). Test expectations that depend on branding, channel or update
  defaults are checked on each.
- **Some build configurations skip the service tests.** `xpcshell_service.toml`
  skips Windows ASan builds (the updater isn't signed in that configuration),
  coverage builds, MSIX and test-verify runs. A green run on those
  configurations says nothing about the skipped tests.

## Before submitting

- **Every caller and entry point is listed.** The updater can be started by
  Firefox at startup, by the About dialog and the doorhanger restart, by the
  background task on Windows, and through the Maintenance Service. The update
  service is used by the About dialog (`aboutDialog-appUpdater.js`), the update
  widgets in `browser/components/preferences`, the doorhangers in
  `UpdateListener.sys.mjs`, enterprise policies and the background task. A
  change in shared code says which of them it was checked with.
- **New behavior can be turned off.** A behavior change in the update service is
  controlled by a pref where possible, and the tests cover both values. The
  updater binary doesn't read prefs (it reads `update-settings.ini`,
  `updater.ini` and its command line), so updater changes that need a switch get
  one from Firefox through an argument or an existing file, or the revision says
  why there is none.
