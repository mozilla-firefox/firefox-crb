# Telemetry: install and update review guidance

> Update telemetry is how we find out that updates stopped working for part of
> the population, often before anyone files a bug. Probes in this area have
> been silently wrong for whole release cycles (bug 2066420, bug 2043426).
> Treat a probe change like a behavior change, with a test that fails when the
> value stops being recorded.

## Every behavior change

Complete the telemetry and monitoring assessment in {doc}`change-readiness`.
Check whether the current probes can reveal failures of the changed behavior,
including clients missing from the data. Add useful missing telemetry and its
documentation on the same bug. Prepare new, changed and retired probes for the
planned monitoring inventory, with their meaning, coverage and responsible person.

## Every probe change

- **Look for an existing probe first.** {doc}`../Telemetry` lists the update
  pings and metrics and what each group can tell you. The definitions are in
  `toolkit/mozapps/update/metrics.yaml`, `shared_metrics.yaml`,
  `background_task_metrics.yaml`, `pings.yaml` and `shared_pings.yaml`. Extend
  one of those rather than adding a second probe that measures almost the same
  thing.
- **There is a test that reads the value.** A new or changed metric gets a test
  using the API appropriate to its implementation, including Glean's
  `testGetValue()` or the NSIS tests below, so a probe that stops recording
  fails in CI. `statusErrorCodeTelemetry.js` (added with bug
  2066420) and `test_backgroundupdate_glean.js` are examples. Check that the
  test fails without the patch.
- **New and changed metrics need a data review.** Every metric in `metrics.yaml`
  carries `data_reviews` and `expires`. See [Data
  Collection](https://wiki.mozilla.org/Data_Collection).
- **The metric measures what the question asks.** Write down which question the
  probe answers and check that the recorded value answers it in every case,
  including the error paths. Bug 2083981:
  `update.not_pref_update_service_enabled_*` counts every check, not only checks
  with the service turned off.
- **The value reaches the probe.** Bug 2066420 is the example: the error code
  was parsed and stored in `update.errorCode`, but the string passed to
  `pingStateAndStatusCodes()` had already lost it.
- **Pings are submitted before shutdown can cut them off.** Bug 1917651 added a
  shutdown blocker so the update success ping is sent before Firefox exits. Code
  that records or submits a ping late in a session, or right after an update,
  checks the same thing.

## Known problems

Read these before using a probe as evidence, and before changing code next to
it.

- `update.not_pref_update_service_enabled_*` counts every check (bug 2083981).
- `update.update_outcome` never fills in `is_patch`, `target_version`,
  `previous_version` or the retry count (bug 2074867).
- `update.status_error_code_*` has 101 buckets, so codes of 100 and above land
  in the last one (bug 2068198).
- `update.status_error_code_*_startup` recorded no real updater error codes from
  Firefox 136 until bug 2066420.
- The updater binary sends no telemetry of its own. Everything is recorded by
  Firefox before the updater runs or after it finished, so an update that leaves
  Firefox unable to start doesn't show up ({doc}`../Telemetry`).

## Installer telemetry

- **Every field the ping declares is set.** The stub installer reuses the full
  installer's telemetry since bug 2020016, and several fields stopped being
  sent: bug 2030755 (missing metrics), bug 2046553 (`ERR_INSTALL_TIMEOUT` not
  mapped to `install_timeout`). Compare the list of fields in
  `browser/installer/windows/nsis/telemetry.nsh` with what each installer path
  actually sets.
- **NSIS error flags are checked right after the call that sets them.** Bug
  2043426: `windows_ubr` was usually `-1` because an error flag set earlier was
  still set when the value was read. The fix isolated the error checks in
  `telemetry.nsh`.
- **New fields get an NSIS unit test.**
  `browser/installer/windows/nsis/test_telemetry.nsh` has `${UnitTest}` entries
  such as `TestWindowsUBR` and `TestManualDownloadTelemetryField`, run on
  Windows through
  `browser/installer/windows/nsis/test/xpcshell/test_stub_installer.js`.
