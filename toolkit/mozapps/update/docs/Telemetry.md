# Update Telemetry

This page lists the Glean pings and metrics that describe application update, what each group of them can tell you, and what they can't. Each metric's full definition is in the YAML files below, and the [Glean Dictionary](https://dictionary.telemetry.mozilla.org/apps/firefox_desktop) shows where its data can be queried.

## Where the definitions live

- [`toolkit/mozapps/update/metrics.yaml`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/metrics.yaml): metrics recorded by the browser's update service.
- [`toolkit/mozapps/update/shared_metrics.yaml`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/shared_metrics.yaml): metrics recorded both by the browser and by the background update task.
- [`toolkit/mozapps/update/background_task_metrics.yaml`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/background_task_metrics.yaml) and the `background_update` category in [`browser/components/metrics.yaml`](https://searchfox.org/firefox-main/source/browser/components/metrics.yaml): metrics about the background update task.
- [`toolkit/mozapps/update/pings.yaml`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/pings.yaml) and [`shared_pings.yaml`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/shared_pings.yaml): the two update pings.

Most of the update check, download and result metrics are recorded through the helper object in [`UpdateTelemetry.sys.mjs`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/UpdateTelemetry.sys.mjs), which also defines the code values (`CHK_*`, `DWNLD_*` and the others) that the distributions record. The updater's own error codes are defined in [`toolkit/mozapps/update/common/updatererrors.h`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/common/updatererrors.h).

## Pings

`update`
: Submitted with the reason `ready` when an update has been downloaded and is waiting to be applied (`submitUpdateReadyPing` in `UpdateService.sys.mjs`), and with the reason `success` on the first startup after an update was installed (`BrowserContentHandler.sys.mjs`). It carries the `update.target_*` metrics for `ready` and the `update.previous_*` metrics for `success`, plus the `update.settings.*` metrics. It replaced the legacy Telemetry `update` ping, which was removed in bug 2065633.

`background-update`
: Submitted by the background update task each time it runs (`BackgroundTask_backgroundupdate.sys.mjs`). It carries the `background_update.*` metrics and the shared metrics from `shared_metrics.yaml`.

Everything else is sent in the `metrics` or `events` ping.

## What the metrics tell you

### Update checks

Each background update check increases `update.ping_count_*` and records the state of the installation at that moment: whether updates can be applied (`update.unable_to_apply_*`) or staged (`update.cannot_stage_*`), whether BITS can be used on Windows (`update.can_use_bits_*`), and whether automatic download, staging or the Maintenance Service have been turned off (`update.not_pref_*`). The result of the check goes to `update.check_code_*`, or to `update.check_no_update_*` when no update was found.

Each of these metrics exists three times, with a suffix that says what started the check:

- `_notify`: the regular update timer.
- `_external`: something other than the timer, for example the check at startup when the build is older than `app.update.checkInstallTime.days`.
- `_subsequent`: any check after an update has already been downloaded and is waiting for a restart.

The suffix is chosen by `_pingSuffix` in `UpdateService.sys.mjs`. Use `update.ping_count_*` with the same suffix as the denominator when you turn the other counters into a share of checks.

### Downloads

`update.download_code_complete`, `_partial` and `_unknown` record the result of each download, split by the type of update (a complete update with the whole application, or a partial update with only the changes from the previous version). On Windows, `update.bits_result_*` and the `update.bits_error` event describe downloads through BITS. `update.move_result` records whether a finished download could be moved to the directory for updates that are ready to install.

### Applying the update

When Firefox starts, it reads the result the updater wrote to `update.status` and records it:

- `update.state_code_*_startup` and `update.status_error_code_*_startup` after the updater ran at startup.
- `update.state_code_*_stage` and `update.status_error_code_*_stage` after an update was staged.

`update.update_outcome` is an event recorded at the same point when the update succeeded or failed (`UpdateService.sys.mjs`), with whether it succeeded, whether staging is possible, and whether it ran from the background update task.

### Notifications

`update.notification_shown`, `update.notification_badge_shown`, `update.notification_dismissed`, `update.notification_main_action_doorhanger` and `update.notification_main_action_menu` count the update doorhangers and badges shown and what the user did with them. The labels are the notification type, for example `restart` or `manual`.

### Settings

The `update.settings.*` metrics and the boolean metrics in `shared_metrics.yaml`, such as `update.auto_download`, `update.background_update`, `update.enabled` and `update.version_pin`, describe how updates are configured, including by enterprise policy.

### Installation

The `installation.first_seen.*` metrics and the `installation.first_seen_full`, `_stub` and `_msix` events in [`browser/modules/metrics.yaml`](https://searchfox.org/firefox-main/source/browser/modules/metrics.yaml) describe how Firefox was installed on Windows. The default browser agent reports similar values in the `install` category of the `default-agent` ping.

## Known problems

These are open or recently fixed problems that change how the data should be read.

- `update.not_pref_update_service_enabled_*` counts every check, not only the ones with the Maintenance Service turned off (bug 2083981).
- `update.update_outcome` never fills in `is_patch`, `target_version`, `previous_version` or the retry count (bug 2074867).
- `update.status_error_code_*_startup` recorded no real updater error codes in the releases affected by bug 1928229. Bug 2066420 fixed it.
- `update.status_error_code_*` has 101 buckets, so updater error codes of 100 and above all land in the last one (bug 2068198).

## What isn't measured

- The updater binary sends no telemetry of its own. Everything above is recorded by Firefox before the updater runs or after it has finished. An update that leaves Firefox unable to start is invisible here.
- Whether an update was actually staged. `update_outcome`'s `can_stage` says staging is possible, not that it happened.
- Why staging isn't possible. `update.cannot_stage_*` counts it without a reason.

## Changing an update metric

Add a test that checks the recorded value with Glean's test API (`testGetValue()`), so a metric that stops recording fails in CI. The existing tests in [`toolkit/mozapps/update/tests/unit_aus_update`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/tests/unit_aus_update) show how. New and changed metrics need a [data review](https://wiki.mozilla.org/Data_Collection).

## Monitoring handoff

For behavior changes, assess whether existing probes can detect failure and measure the intended result. Follow {doc}`the telemetry and monitoring checks <review/change-readiness>` for probes, tests, documentation and the record for the forthcoming monitoring work, including when there is no existing monitor.
