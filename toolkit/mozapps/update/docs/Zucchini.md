# Zucchini Partial Updates

A [partial MAR](MarFiles.md#types-of-mars) mostly contains binary patches that turn a file of the installed version into the same file of the new version. The updater can apply patches in two formats: the older mbsdiff format (a bsdiff variant) and Zucchini. This page explains how Zucchini support is built, how CI generates Zucchini partials, how the updater applies them, and where the rollout stands.

Some of this is already documented elsewhere and isn't repeated here:

- [`third_party/zucchini/README.md`](https://searchfox.org/firefox-main/source/third_party/zucchini/README.md) covers the vendoring, how our copy differs from upstream, the build artifacts, and why MinGW builds can't use SEH.
- [Partial Update Generation](../../../../taskcluster/partials.md) covers the CI tasks that generate partials.
- [MAR Files](MarFiles.md) covers the MAR format and has steps for [making Zucchini test data](MarFiles.md#generate-zucchini-partials).

## What Zucchini Is

Zucchini is a binary diffing algorithm from the Chromium project. Its patches are designed to be small after compression. It parses PE (Windows) and ELF (Linux) executables to describe changes more compactly, and it treats anything else, including macOS Mach-O binaries, as raw data. Upstream also supports DEX and ZTF, but our copy turns those off in `third_party/zucchini/chromium-shim/components/zucchini/buildflags.h`.

The case for using it in Firefox was made in bug 1632374. Comment 0 there compares patch sizes for a few Firefox 68 to 70 updates and finds Zucchini patches 22% to 62% smaller than mbsdiff ones. Bug 1946753 vendored it.

The code lives in `third_party/zucchini/`. Upstream files are in `third_party/zucchini/chromium/`, and `third_party/zucchini/chromium/moz.yaml` records the Chromium revision they come from (`b6d2f6e088c83d18a5988ca565608bc5b1dd2440`, August 2023). Bug 2071766 is about moving to a newer upstream revision. The updater doesn't call upstream's integration code. It calls our own interface in `third_party/zucchini/moz_zucchini.h` and `moz_zucchini.cc` instead, which is shaped like the bspatch interface.

## How the Two Formats Differ

| | mbsdiff | Zucchini |
| --- | --- | --- |
| Magic at the start of the patch | `MBDIFF10` | `Zucc` |
| Header checked by | `MBS_ReadHeader` in `toolkit/mozapps/update/updater/bspatch/bspatch.cpp` | `EnsemblePatchReader::Initialize` in `third_party/zucchini/chromium/components/zucchini/patch_reader.cc` |
| Generated in CI by | `partials` kind (`funsize-update-generator` image, `mbsdiff`) | `partials-zucchini` and `partials-zucchini-l10n` kinds (`zucchini -gen`) |
| Build flag | `MOZ_BSPATCH` | `MOZ_ZUCCHINI` |

Both headers carry the size and CRC32 of the old file and the size of the new file. The update manifest doesn't record the format: a Zucchini patch uses the same `patch "<file>.patch" "<file>"` instruction as an mbsdiff patch. The updater looks at the patch itself, as described in [Applying a Patch](#applying-a-patch).

## Build Configuration

`build/moz.configure/zucchini.configure` defines `zucchini_is_available`, which is true on desktop Linux, macOS and Windows and false on Android and other systems. On those three, `--enable-zucchini` is on by default and sets `MOZ_ZUCCHINI`. `build/moz.configure/update-programs.configure` includes that file when `--enable-updater` is set, and adds `--enable-bspatch`, also on by default, which sets `MOZ_BSPATCH`. Where Zucchini isn't available, `MOZ_BSPATCH` is set with no option. Configure fails if both formats are turned off, and `updater.cpp` has an `#error` for the same case.

There is no channel-specific setting: with the defaults, every desktop Linux, macOS and Windows build with the updater can apply both formats. Beta and Release partials are still mbsdiff patches (see [Rollout Status](#rollout-status)), so a build configured with `--disable-bspatch` can't apply them.

When `MOZ_ZUCCHINI` is set, `toolkit/toolkit.mozbuild` builds `third_party/zucchini`, the updater links the `zucchini` library (`toolkit/mozapps/update/updater/updater-common.build`), and `third_party/zucchini/executable/moz.build` builds a standalone `zucchini` program into `<objdir>/dist/bin/`. That program is a developer and CI tool, not part of the Firefox package.

`third_party/zucchini/moz.build` builds Zucchini with C++ exceptions and RTTI turned on, so that `moz_zucchini.cc` can turn a `std::bad_alloc` into an out-of-memory status.

CI builds its own `zucchini` binary for partials generation. The `linux64-zucchini-bin` toolchain task (`taskcluster/kinds/toolchain/misc.yml`) runs `taskcluster/scripts/misc/build-zucchini.sh`, which builds the `tools/zucchini` project (`--enable-project=tools/zucchini`) and publishes `public/build/zucchini.tar.xz`.

## Generating Partials in CI

[Partial Update Generation](../../../../taskcluster/partials.md) explains the overall flow. In short, a partials task fetches the new complete MAR from `repackage`, reads the list of older builds from the `release_history` parameter, and runs `tools/update-packaging/make_incremental_zucchini.py` in the `partials-zuc` Docker image (`taskcluster/docker/partials-zucchini/`). The script builds one partial MAR per older build, in parallel. The rest of this section covers details that page leaves out.

### Kinds

- `partials-zucchini` (`taskcluster/kinds/partials-zucchini/kind.yml`) makes the en-US partials. It passes `--generate-hashes`, so the script also writes `hashes.json` with the SHA-256 of every file in the old and new MARs.
- `partials-zucchini-l10n` (`taskcluster/kinds/partials-zucchini-l10n/kind.yml`) makes the partials for the other locales. It depends on the en-US task for the same platform and fetches its partial MARs and `hashes.json`. When both the old and new versions of a file have the same hashes as in en-US, the script reuses the en-US patch (or the full file) instead of running `zucchini` again. This came from bug 2035606.
- Both kinds are limited to `nightly` and `shippable` builds for macOS, 32-bit and 64-bit Windows, Windows on ARM, and x86-64 and AArch64 Linux, for Firefox and Developer Edition. Their Treeherder symbol is `pz(N)` for en-US and `pz(<locale>)` for other locales. The `partials_zucchini` transform turns them into real tasks and drops a task when there is no release history for its platform and locale.
- `partials-signing` signs the partials from either implementation with the `gcp_prod_autograph_hash_only_mar384` format (`taskcluster/gecko_taskgraph/transforms/mar_signing.py`).

### Choosing Between Zucchini and mbsdiff

`taskcluster/gecko_taskgraph/transforms/zucchini_partial_rollout.py` decides which implementation a project uses, based on the `ZUCCHINI_PARTIALS_PROJECTS` set:

- `partials_transforms`, used by the legacy `partials` kind, drops the mbsdiff tasks on projects in the set.
- `zucchini_transforms`, used by `partials-signing`, drops the signing tasks whose upstream task comes from the implementation that isn't in use.

On a project in the set, only Zucchini partials are generated and signed. On every other project, only mbsdiff partials are. Since bug 2072956 this is an allow-list, so a new branch gets mbsdiff partials unless someone adds it.

### Which Older Builds Get Partials

For Nightly, the decision task calls `populate_release_history` in `taskcluster/gecko_taskgraph/util/partials.py`, which asks Balrog for up to four earlier nightlies per platform and locale. For releases, the list comes from the `partial_updates` input of the release promotion action, which Release Management sets in Ship It.

### What `make_incremental_zucchini.py` Does for Each File

The files inside a complete MAR are xz-compressed one by one. For each file that exists in both the old and the new MAR:

1. Files that `check_for_add_if_not_update` matches (`channel-prefs.js`, `update-settings.ini`, `distribution.ini`, and the `ChannelPrefs.framework` and `UpdateSettings.framework` contents on macOS) get an `add-if-not` instruction.
2. Files that `check_for_forced_update` matches are added in full. These are `precomplete`, `removed-files`, `Contents/CodeResources`, any `.chk` file, any `--force` argument, and `Contents/MacOS/firefox`, which `make_partial` always adds.
3. Any other file whose compressed bytes differ is decompressed, diffed with `zucchini -gen`, and the patch is compressed with `xz -7 -e`. If the compressed patch is bigger than the compressed new file, the script adds the full file instead. Otherwise it writes a `patch` instruction.

Files under `distribution/extensions/` get `add-if` and `patch-if` instructions instead (bug 2074534). Files that are only in the new MAR are added, and files that are only in the old one are removed, along with what the new `removed-files` lists. The script writes only an `updatev3.manifest`, then packages the result with the `mar` tool.

## Applying a Patch

The `PatchFile` action in `toolkit/mozapps/update/updater/updater.cpp` handles `patch` and `patch-if` instructions for both formats.

1. `Prepare` extracts the patch from the MAR, which also decompresses it, into `<working dir>/updating/<n>.patch`. On Windows it locks that file.
2. `ApplyPatchTo` picks a decoder. It tries `BSPatchFileDecoder` first if `MOZ_BSPATCH` is set, then `ZucchiniPatchFileDecoder` if `MOZ_ZUCCHINI` is set. Each decoder's `Load` checks its own magic value, so a patch can't load in the wrong format. If neither loads, `ApplyPatchTo` returns the error of the last decoder it tried.
3. `LoadSourceFile` reads the whole installed file into memory and checks its size and CRC32 against the patch header.
4. `ZucchiniPatchFileDecoder::Apply` calls `MappedPatch::ApplyUnsafe` in `moz_zucchini.cc`. The patch file and the output file are both memory-mapped. After writing the new file, Zucchini checks it against the CRC32 in the patch.
5. `Finalize` frees the decoder, which also unmaps the patch, before the next action runs.

For a non-staged update, the patch is applied during the Draft phase into a `.moz-draft` file next to the installed file, and Execute renames it into place. For a staged update, the patch is applied in the staging directory during Execute.

On Windows builds with SEH support, `moz_zucchini.cc` catches `EXCEPTION_IN_PAGE_ERROR` while it reads or writes the mapped files and returns a disk-full or I/O error status. See the README for MinGW.

### Error Codes

`FromZucchiniStatus` in `updater.cpp` maps Zucchini status codes to the updater codes in `toolkit/mozapps/update/common/updatererrors.h`. These are the values written to `update.status`.

| Zucchini status | Updater error |
| --- | --- |
| `kStatusFileReadError`, `kStatusPatchReadError` | `READ_ERROR` (6) |
| `kStatusFileWriteError` | `WRITE_ERROR` (7) |
| `kStatusPatchWriteError` | `WRITE_ERROR_PATCH_FILE` (64) |
| `kStatusInvalidOldImage`, `kStatusInvalidNewImage` | `CRC_ERROR` (4) |
| `kStatusOutOfMemory` | `BSPATCH_MEM_ERROR` (12) |
| `kStatusInvalidParam`, `kStatusDiskFull`, `kStatusIoError`, `kStatusFatal`, anything else | `UNEXPECTED_BSPATCH_ERROR` (41) |

`PatchFile` adds its own checks: `LOADSOURCE_ERROR_WRONG_SIZE` (2) or `CRC_ERROR` (4) when the installed file doesn't match the patch header, `UPDATER_MEM_ERROR` (13) when it can't allocate the buffer for the installed file, and `WRITE_ERROR_OPEN_PATCH_FILE` (63) when it can't create the new file. The `BSPATCH` codes are shared with mbsdiff, so `update.status` doesn't tell you which format failed. The update log does: `FromZucchiniStatus` logs the original Zucchini status.

`kStatusOutOfMemory` (100) is a Mozilla addition. `moz_zucchini.cc` returns it when it catches `std::bad_alloc`, and returns `kStatusFatal` for any other C++ exception. A failed Zucchini `CHECK` isn't caught and crashes the updater. Because non-staged updates write new files as drafts first, a crash in that phase leaves the installed files as they were.

### What Firefox Does After a Failed Patch

The handling isn't specific to Zucchini. It's in `UpdateService.sys.mjs`, and [Implementation](Implementation.md) describes the overall flow.

- Memory errors (`isMemoryAllocationErrorCode`, codes 10 to 14, which includes `BSPATCH_MEM_ERROR` and `UPDATER_MEM_ERROR`) during staging set the update back to pending, so it's applied at the next startup without staging.
- Write errors in `WRITE_ERRORS`, which include `WRITE_ERROR`, `WRITE_ERROR_PATCH_FILE` and `WRITE_ERROR_OPEN_PATCH_FILE`, are retried by `handleUpdateFailure` up to `MAX_TOTAL_INSTALL_ATTEMPTS` (2) times.
- Other failures, such as `CRC_ERROR`, `LOADSOURCE_ERROR_WRONG_SIZE` or `UNEXPECTED_BSPATCH_ERROR`, go to `handleFallbackToCompleteUpdate`. When the failed patch was the partial and the update offered both a partial and a complete, it downloads the complete MAR.

## Rollout Status

This describes the code on `origin/main` as of October 2026.

- Updater: support for applying Zucchini patches has been on by default on desktop Linux, macOS and Windows since bug 1950060 (Firefox 143). Later updater fixes for crashes and out-of-memory cases during patching include bug 2060275 (Firefox 156), and bug 2043122 and bug 2070478 (Firefox 158).
- Nightly: `ZUCCHINI_PARTIALS_PROJECTS` contains only `mozilla-central`, so Nightly partials are Zucchini patches. Bug 2000262 made that switch.
- Beta, Release and ESR: these get mbsdiff partials. Beta used Zucchini partials after bug 2024488, then went back to mbsdiff in bug 2059015. Bug 2072956 did the same for ESR 153.
- Bug 2073519 tracks letting Zucchini partials ride the trains. Its dependencies list the remaining partials-generation issues.

## Working With Zucchini Locally

A default build gives you `<objdir>/dist/bin/zucchini` (`zucchini.exe` on Windows). Run it without arguments to list its commands. The two you'll use most:

```
zucchini -gen <old_file> <new_file> <patch_file>
zucchini -apply <old_file> <patch_file> <new_file>
```

`zucchini -verify <patch_file>` checks that a file is a readable Zucchini patch, and `zucchini -crc32 <file>` prints the CRC32 that Zucchini compares against.

To look inside a partial MAR, use the Python `mar` tool as in [Modifying Test MARs](MarFiles.md#modifying-test-mars): `mar -T` lists the contents, and `mar -J -x` extracts and decompresses them. The first bytes of each extracted `.patch` file (`head -c 8 <file>.patch`) show `MBDIFF10` or `Zucc`. To reproduce a failure outside the updater, run `zucchini -apply` on the installed file and the extracted patch, and compare the output with the file from the new complete MAR.

[Generate Zucchini Partials](MarFiles.md#generate-zucchini-partials) shows how the test MARs were made.

## Tests

- Updater xpcshell tests in `toolkit/mozapps/update/tests/unit_update_binary/` with `Zucchini` in the name use `partial_zucchini.mar` (Windows and Linux) or `partial_zucchini_mac.mar` (macOS) from `toolkit/mozapps/update/tests/data/`. They cover successful and failing patches, staged and non-staged updates, and a patch while a background task is running. The `_win` tests cover files that are in use or locked, the callback app, and rollback, and run only on Windows. `xpcshell_service.toml` runs some of them again with the Maintenance Service.
- `marFailurePartialZucchiniBadAlloc.js` and `marFailurePartialZucchiniBadAllocDestructor.js` set `MOZ_TEST_ZUCCHINI_BAD_ALLOC` to make Zucchini throw `std::bad_alloc` in the middle of a patch, and check for `BSPATCH_MEM_ERROR`. They're skipped on ASan and TSan. `marFailurePartialZucchiniCheck.js` sets `MOZ_TEST_ZUCCHINI_CHECK_FAILURE` to make a `CHECK` fail, and checks that the installed files are unchanged after the crash. These variables only have an effect in the test updater (`updater-xpcshell`, built with `TEST_UPDATER`).
- `tools/update-packaging/test/test_make_incremental_zucchini.py` (subsuite `update-packaging`) has unit tests for parts of the generation script, such as the cache lookup, `removed-files` handling, the `add-if-not` file list and download retries.
- The `test-update-integrity` kind, which only runs in graphs that have a release history, runs `tools/update-verify/release/common/check_updates.sh` against the signed complete and partial MARs.

Not covered today:

- The upstream unit tests (`zucchini-gtest`) build but don't run in CI. That's bug 1976057.
- There is no test of the manifest that the generation script writes as a whole. Bug 2074542 is about adding one.
- The updater test MARs patch small test files, not real Firefox binaries.

## Where the Code Is

- `third_party/zucchini/`: vendored Zucchini, our interface (`moz_zucchini.h`, `moz_zucchini.cc`), the `zucchini` program (`executable/`) and upstream tests (`tests/`).
- `build/moz.configure/zucchini.configure` and `build/moz.configure/update-programs.configure`: build options.
- `toolkit/mozapps/update/updater/updater.cpp`: `PatchFileDecoder`, `ZucchiniPatchFileDecoder`, `FromZucchiniStatus` and `PatchFile`.
- `toolkit/mozapps/update/updater/bspatch/`: the mbsdiff patch reader.
- `toolkit/mozapps/update/UpdateService.sys.mjs`: what happens after a failed update.
- `tools/update-packaging/make_incremental_zucchini.py`: partial generation.
- `tools/zucchini/` and `taskcluster/scripts/misc/build-zucchini.sh`: the `linux64-zucchini-bin` toolchain.
- `taskcluster/kinds/partials-zucchini/`, `taskcluster/kinds/partials-zucchini-l10n/`, `taskcluster/kinds/partials-signing/`, `taskcluster/gecko_taskgraph/transforms/partials_zucchini.py` and `taskcluster/gecko_taskgraph/transforms/zucchini_partial_rollout.py`: CI tasks and rollout.
- `taskcluster/docker/partials-zucchini/`: the Docker image for partials generation.
