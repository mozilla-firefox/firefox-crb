# Elevation and privileges: install and update review guidance

> Several update paths run with more privileges than the user who started
> them: the Mozilla Maintenance Service and the elevated updater on Windows,
> and the privileged helper on macOS. They share code with the unelevated
> paths, and a change for one of them reaches the others. Read every change
> here as a change to all of them.

## Before anything else

- **Say in the revision summary when a patch touches a privileged path.** That
  includes new arguments, files, registry keys, IPC messages or code that runs
  in the Maintenance Service (`toolkit/components/maintenanceservice`), in the
  elevated updater, or in the macOS privileged helper (`launchchild_osx.mm`,
  `toolkit/mozapps/dmgInstallHelper`). It lets reviewers decide whether more
  review is needed, and adding privileged surface is a design decision, not a
  detail.
- **Existing checks stay in place.** The Maintenance Service only starts an
  updater that passes `UpdaterIsValid()` in `workmonitor.cpp`, which ends with
  `DoesBinaryMatchAllowedCertificates()` against certificate data the installer
  wrote to the registry (see the Maintenance Service section of
  {doc}`../Implementation`). The updater verifies the MAR with
  `ArchiveReader::VerifySignature()` and then `VerifyProductInformation()`
  before applying it (`updater.cpp`, under `MOZ_VERIFY_MAR_SIGNATURE`). A patch
  that moves, reorders or adds a path around these calls keeps them on every
  path that applies an update.
- **Arguments are validated where they are parsed.** The Maintenance Service
  parses the updater arguments in `parseUpdaterArgs()` (`workmonitor.cpp`). A
  new or changed argument gets the same treatment as the existing ones, with an
  `invalidArg*` test like those in
  `toolkit/mozapps/update/tests/unit_update_binary/xpcshell_service.toml`.

## Which process is which

- **The first and the second updater process have different jobs.** The
  unelevated updater sets the status to applying, starts the elevated one,
  copies its results back and relaunches Firefox. Bug 1923376 showed what
  happens when the second-process check uses "has administrator rights" as a
  stand-in: on an account with UAC turned off, the updater skipped all of that,
  and Firefox tried the update again at every launch and never started. A change
  to how the updater decides which instance it is checks both kinds of accounts:
  a standard user, and an administrator without a split token.
- **The elevated helper may have more than one caller.** Bug 2031817: a change
  to the macOS elevated updater broke installing Firefox from the DMG, which
  also relied on it. The DMG install now has its own helper in
  `toolkit/mozapps/dmgInstallHelper`. Before changing what a privileged binary
  accepts, list who calls it.

## Windows

- **Not every install uses the service.** The unelevated updater decides whether
  to use the Maintenance Service based on whether elevation looks needed and
  where Firefox is installed ({doc}`../Implementation`). There is also a
  fallback when the service fails (`fallbackOnSvcFailure.js`). A change is
  checked with and without the service.
- **Service error codes are a range.** Error codes 24 to 33 and 49 to 58 belong
  to the Maintenance Service, and adding one means updating
  `IsServiceSpecificErrorCode` in `updater.cpp` and `isServiceSpecificErrorCode`
  in `UpdateService.sys.mjs`, as `updatererrors.h` says.
- **`getCanApplyUpdates()` decides whether Firefox even tries.** It was broken
  by bug 1832834 and fixed in bug 1922129. A change to the elevation checks in
  `UpdateService.sys.mjs` is run against `canCheckForAndCanApplyUpdates.js`.

## macOS

- **Read {doc}`../MacElevatedUpdate` first.** It describes when elevation is
  needed, the `pending-elevate` state, `SMJobBless`, and the code signing
  requirements from `build/moz.configure/update-programs.configure` that both
  sides check. A change to bundle identifiers, `SMPrivilegedExecutables` in
  `browser/app/macbuild/Contents/Info.plist.in` or `SMAuthorizedClients` in
  `toolkit/mozapps/update/updater/macbuild/Contents/Info.plist.in` is checked on
  both sides.
- **Standard users and `.pkg` installs are separate cases.** A `.pkg` install is
  owned by `root`, so every update needs the administrator prompt for users
  outside the `admin` group (bug 1812480, bug 1937806). A DMG install owned by
  another admin needs it too (bug 394984). After an elevated update the updater
  gives the `admin` group write access (`SetGroupOwnershipAndPermissions` in
  `launchchild_osx.mm`). Test the admin and standard user cases separately, for
  both `.dmg` and `.pkg` installs.
- **No elevated update during a silent restart.** The updater writes
  `SILENT_UPDATE_NEEDED_ELEVATION_ERROR` (105) when it is asked to update
  silently and would need elevation. A new restart or relaunch path keeps that
  behavior.
