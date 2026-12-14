# Testing, and what can't be tested locally: install and update review guidance

> Many update failures only happen with a real signed build, a real MAR from
> release automation, a second user account, or an installation that went
> through several versions. A green local run covers less here than in most of
> the tree. Say in the revision summary what was run where, and what still
> needs Nightly, Pine or QA.

## Automated tests

- **There is a test, and it fails without the fix.** Updater binary tests are in
  `toolkit/mozapps/update/tests/unit_update_binary`, update service tests in
  `unit_aus_update`, background task tests in `unit_background_update`, UI tests
  in `browser`, and a Marionette test for restarting without a window in
  `marionette`. A regression fix adds the case that regressed, as bug 1661556
  (non-staged rollback) and bug 2076332 (`marFailurePartialStaleBackup.js`) did.
- **The test runs where the bug happens.** Tests named `*_win.js` or `*_unix.js`
  are limited with `run-if` in `xpcshell_base.toml`, `xpcshell_service.toml`
  only runs when `MOZ_MAINTENANCE_SERVICE` is set, and `unit_background_update`
  only when `MOZ_UPDATE_AGENT` is set
  (`toolkit/mozapps/update/tests/moz.build`). Check that the new test is in a
  manifest that runs on the platform of the bug.
- **Maintenance Service tests need setup to run locally.**
  {doc}`../MaintenanceServiceTests` explains the fallback registry key, the
  build option and the service binary they need. Without that setup a local run
  doesn't exercise the service path.
- **Local runs have known problems.** Bug 2057244 (fixed) made most
  `unit_update_binary` tests fail locally after the move to `moz-src` (bug
  2052740). Bug 1870975 is still open for the base updater tests on macOS, and
  bug 2064110 for a `languagePackUpdates.js` timeout. When a test fails locally,
  check those bugs before changing the test.
- **Timing-dependent tests stay reliable.** Bug 1919455 and bug 1944752 were
  intermittent failures of `marSuccessPartialWhileBackgroundTaskRunning.js` on
  macOS. A test that starts the updater while another process runs waits for an
  event or a file, not for a fixed time.
- **Installer tests run on Windows.**
  `browser/installer/windows/nsis/test/xpcshell/test_stub_installer.js` runs the
  NSIS unit tests in `test_stub.nsi`, and is skipped for MSIX. Python packaging
  code has tests in `python/mozbuild/mozbuild/repackaging/test` and
  `tools/update-packaging/test`.

## What needs real builds

- **Partial MARs come from release automation.** Partials are built by
  `funsize.py` from the scripts in the tree ({doc}`updater-file-operations`).
  The test MARs in `toolkit/mozapps/update/tests/data` are fixed files and don't
  change when the generation scripts change.
- **Nightly update integrity is checked in automation.** `test-update-integrity`
  (`taskcluster/kinds/test-update-integrity`, bug 1837440) checks the MARs of
  nightly builds. Branches whose nightly release type has no watershed don't get
  these tests (bug 2084795).
- **Required Pine rounds test both update transitions.** Follow
  {doc}`../LandingProcess` and {doc}`../Pine` for changes that require Pine,
  including MAR generation in CI. Use P0 as the baseline, P1 with the patch,
  and P2 as the subsequent build. Check P0 to P1 and P1 to P2, including real
  complete and partial MARs where applicable. Installing P1 alone does not
  test the updater shipped in P1. Security fixes follow the security process
  instead, without Pine or public try pushes.
- **`update-test` runs only for releases.**
  `taskcluster/kinds/update-test/kind.yml` runs on the `release`, `beta` and
  `esr153` release types, so it doesn't cover a patch before it reaches Beta.
- **macOS elevated updates need signing.** The elevated updater only runs when
  it is signed as {doc}`../MacElevatedUpdate` describes in its Testing section,
  with a developer certificate and extra `mozconfig` options. Standard user and
  `.pkg` regressions in this area were found by QA (bug 1937806).

## Asking QA

- **Name the install and account combinations.** For update and installer
  changes, list the cases QA should cover: installer type (stub, full, MSI,
  MSIX, DMG, `.pkg`, Linux packages), account type (administrator, standard
  user, administrator without UAC), service on or off, staged or not, complete
  or partial update, and an upgrade from the oldest version still being updated.
- **Plan for time on Nightly.** Several fixes in this area were held back from
  uplift to get more Nightly time (bug 1946968 comment 9). Say in the revision
  whether uplift is wanted and what evidence would support it.
