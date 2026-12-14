# Update state and `update.status`: install and update review guidance

> The update state lives in files in the update directory (`update.status`,
> `update.version`, `active-update.xml`, `updates.xml`) and is read by four
> different programs: Firefox's update service, the startup code in
> `nsUpdateDriver.cpp`, the updater, and the Windows Maintenance Service.
> Several Firefox processes and profiles can share one installation. A state
> change that one reader doesn't expect can make Firefox update in a loop or
> not start.

## Reading and writing `update.status`

- **The file contains a state and sometimes an error code.** The states are the
  `STATE_*` constants in `UpdateService.sys.mjs`. A failure is written as
  `failed: <code>` (see `WriteStatusFile(int)` in `updater.cpp`). Code that
  splits or trims the string keeps the code for whoever needs it. Bug 1928229
  split the value at the colon for a new `switch`, and the startup error code
  telemetry recorded no updater codes until bug 2066420 passed the full string
  to `pingStateAndStatusCodes()` again.
- **The updater writes the status before `output_finish()`.** The comment on
  `WriteStatusFile(int)` explains that `output_finish()` copies the status file
  for the elevated updater, so a status written after it overwrites that copy. A
  new exit path in `NS_main` writes its status first.
- **Startup matches states by prefix.** `GetUpdateStatus()` in
  `toolkit/xre/nsUpdateDriver.cpp` compares the start of the file with
  `strncmp`, and checks `pending-elevate` and `pending-service` before
  `pending`, and `applied-service` before `applied`. A new state whose name
  starts with an existing one goes before it in that list, or it will be read as
  the shorter state.
- **Every reader handles a new state.** Bug 1907127 added a state to delay
  installations, and bug 1941931 (Firefox wouldn't update on restart) was fixed
  by backing the feature out (bug 1941931 comment 104). Before adding or reusing
  a state, check `nsUpdateDriver.cpp`, `UpdateService.sys.mjs`
  (`readStatusFile()`, `getBestPendingState()` and the startup handling in
  `#asyncInit`), the updater, `IsStatusApplying()` in
  `toolkit/components/maintenanceservice/workmonitor.cpp`, and the UI in
  `AppUpdater.sys.mjs` and `UpdateListener.sys.mjs`.
- **Write failures are handled.** `writeStatusFile()` returns the exception
  instead of throwing, and reports it through `onStateAccessFailure()`. A new
  write follows the same pattern, so a read-only update directory doesn't turn
  into an exception halfway through a state change.

## Error codes

- **Codes are shared between C++ and JavaScript.**
  `toolkit/mozapps/update/common/updatererrors.h` defines them, and
  `UpdateService.sys.mjs` repeats the ones it uses as constants. Retired codes
  aren't reused while client code still refers to them, as the header says.
  Codes 80 to 99, 110 and 111 are reserved for `UpdateService.sys.mjs`.
- **Some code ranges have helper functions.** Memory allocation errors (10 to
  14) need `isMemoryAllocationErrorCode` in `UpdateService.sys.mjs` updated, and
  service errors need both `IsServiceSpecificErrorCode` functions (see
  {doc}`elevation`). A new code in those ranges updates them in the same patch.
- **Codes of 100 and above share one telemetry bucket.**
  `update.status_error_code_*` has 101 buckets, so codes from 100 up can't be
  told apart (bug 2068198). Keep that in mind before relying on telemetry to
  measure a new code.

## Several instances and profiles

- **Another Firefox may be running from the same installation.** Bug 1480452 (a
  second instance applies an update the first one downloaded) is the canonical
  bug, and bug 1941931 also depended on whether another channel was running. A
  change to when an update is downloaded, staged or applied says what the other
  instances see.
- **Locks have a defined behavior when the directory isn't writable.** The
  update mutex for macOS and Linux (bug 1900726) made read-only Linux installs
  report that "another instance" was updating (bug 1940481, still open). A new
  lock or mutex says what happens when it can't be created.
- **Checks are tested against what they guard.** `getCanApplyUpdates()` was
  broken without anyone noticing until bug 1922129.
  `canCheckForAndCanApplyUpdates.js` and `initialStateValidation.js` in
  `toolkit/mozapps/update/tests/unit_aus_update` are where such tests go.

## Update checks

- **The update check still works when something unusual is set.** Bug 1928229
  and its clone bug 1946968 were update checks that failed on Linux in some
  setups, and bug 1946968 comment 9 explains why the fix was held back from
  uplift. Changes to update check, download or state code are a good reason to
  let a patch ride Nightly before uplift.
