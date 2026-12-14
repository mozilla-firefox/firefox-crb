# Updater binary and file operations: install and update review guidance

> The updater replaces the files of an installation that may be in use, on a
> disk that may be full, and it may be killed at any point. Assume every step
> can fail halfway and ask what the installation looks like then. A change
> that can leave a mix of old and new files is the highest-priority class of
> finding, because Firefox may not start afterwards and can't fix itself (bug
> 1941972, bug 2076326).

## The action model

- **Every action goes through all phases.** `Action` in
  `toolkit/mozapps/update/updater/updater.cpp` has `Parse`, `Prepare`, `Draft`,
  `Execute` and `Finish`. `Prepare` checks that the action can run, `Draft`
  writes new contents next to the target in non-staged updates (bug 2060275),
  `Execute` does the change, and `Finish(status)` either discards the backup or
  restores it. A new action type, or a change to an existing one, implements
  each phase and keeps `Execute` reversible from `Finish`, as the comment on
  `Action::Execute` asks.
- **Rollback restores in reverse order.** `ActionList` rolls back from the last
  action to the first (bug 1661556). A change to how the list is built or walked
  keeps that order, and has a test where a later action fails after earlier ones
  replaced files. `marRemoveAddRollbackFailureComplete_win.js` and
  `marFailurePartial.js` are examples.
- **Only restore what this run backed up.** `backup_restore()` only renames a
  `.moz-backup` file back when `mBackupCreated` says this action created it (bug
  2076332). A backup left behind by an earlier, interrupted run can be outdated.
  Code that creates, restores or removes `BACKUP_EXT` (`.moz-backup`) or
  `DRAFT_EXT` (`.moz-draft`) files (`updatedefines.h`) keeps that rule.
  `marFailurePartialStaleBackup.js`, `marSuccessPartialStaleDraft.js` and
  `marStageSuccessPartialStaleDraft.js` cover the leftover cases. Open work on
  leftovers is in bug 2079717 and bug 2079719, so check a patch in this area
  against those bugs.
- **Failures are reported, not swallowed.** Each failing step writes a specific
  code from `toolkit/mozapps/update/common/updatererrors.h` with
  `WriteStatusFile()`, and logs with `LOG(...)`. A
  new failure mode gets its own code if Firefox or telemetry needs to tell it
  apart (see the error code items in {doc}`update-state`).
- **Low disk space is a normal case.** Bug 315278 is still open, and bug 1661556
  was found through a failure while adding files. A change that writes more
  data, or writes it earlier, says what happens when the write fails halfway.

## Complete and partial updates

- **Both update types are handled.** The first line of `updatev3.manifest` gives
  the type. For a complete update the updater also runs the `remove` and `rmdir`
  lines from the installed `precomplete` file (`AddPreCompleteActions()`), and
  `removed-files` instructions come from `browser/installer/removed-files.in`
  through `tools/update-packaging/common.sh`. A change to how files are added,
  removed or listed is checked for both types, with both bspatch and Zucchini
  partials (`MOZ_BSPATCH`, `MOZ_ZUCCHINI` in `updater.cpp`, and the `*Zucchini*`
  tests in `toolkit/mozapps/update/tests/unit_update_binary`).
- **`removed-files.in` is for the cases its header lists.** The update process
  removes files that are no longer packaged on its own, and the header of
  `browser/installer/removed-files.in` says the file "should not be used in the
  vast majority of cases". An entry there is for the listed exceptions (empty
  directories added by mistake, files added after the build), and per the header
  it doesn't remove `distribution/` or `browser/extensions/` recursively,
  because partner builds and custom installations use them. A locked file in the
  list makes the update fail, as the header explains.
- **Instruction order is kept.** `reorder_instructions()` in
  `tools/update-packaging/common.sh` puts `dependentlibs.list` first and
  `xul.dll`, `browser/omni.ja`, `omni.ja`, `mozglue.dll` and the main executable
  last, in that order, to make startup crashes after an interrupted update less
  likely (bug 2058197, bug 2058594). This applies to complete MARs and mbsdiff
  partials (bug 2078664). A change to those generation scripts keeps this order,
  and new files that Firefox loads at startup are considered for the list.
- **Check both partial-generation paths.** Beta, Release and ESR mbsdiff
  partials are built by
  `taskcluster/docker/funsize-update-generator/scripts/funsize.py`, which
  downloads `make_incremental_update.sh` and `common.sh` from the tree at the
  revision it builds for. `mozilla-central` Nightly uses
  `tools/update-packaging/make_incremental_zucchini.py` instead, selected by
  `ZUCCHINI_PARTIALS_PROJECTS` in
  `taskcluster/gecko_taskgraph/transforms/zucchini_partial_rollout.py`. The
  Zucchini generator uses neither `common.sh` nor `reorder_instructions()`, so
  those partials do not get the instruction reordering described here.
  `tools/update-packaging/test` has tests for the generation scripts.

## Staging and applying

- **Staged and non-staged paths both work.** `sStagedUpdate` and
  `sReplaceRequest` in `updater.cpp` change where files are written
  (`gWorkingDirPath` or `gInstallDirPath`), whether backups and drafts are used,
  and what happens at the end. A change on one path says why the other one isn't
  affected, and the tests cover both (`marStage*` and `mar*` without `Stage`).
- **Staging can't always happen.** Firefox doesn't stage when elevation is
  needed (`gCanStageUpdatesSession` in `UpdateService.sys.mjs`). Code that
  assumes an update was staged first also handles the non-staged path that runs
  at startup.
- **The callback executable is protected while it's replaced.** On Windows the
  updater copies the callback application to `CALLBACK_BACKUP_EXT`
  (`.moz-callback`) before patching it, and the order in the MAR keeps the main
  executable last (bug 2058197, open follow-up bug 2058082). A change to how
  `firefox.exe` or the callback path is handled is checked against the
  `marCallbackApp*` and `marAppInUse*` tests.
- **Files in use are expected.** Windows keeps running files locked. The
  `marFileInUse*`, `marFileLocked*` and `marRMRFDirFileInUse*` tests show the
  expected outcome for each case. A change in this area adds the matching case
  instead of relying on the existing ones by luck.
