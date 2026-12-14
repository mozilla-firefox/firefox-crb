# macOS

Firefox for macOS ships in two package formats: a disk image (`.dmg`) and an Installer package (`.pkg`). Both contain the same signed `Firefox.app` bundle. The DMG is what Mozilla offers by default, because a disk image is the traditional way to install apps from outside the App Store on macOS. The `.pkg` is meant mostly for managed deployments, for example through mobile device management (MDM) tools, but anyone can use it. This page describes how each one is built, what's inside, and what happens when someone runs Firefox straight from the mounted disk image.

## The disk image

### Layout

A Firefox DMG contains:

- The app bundle, for example `Firefox.app`.
- A symlink to `/Applications`. Its name is a single space, so it doesn't need to be localized. Finder shows the Applications folder icon for it.
- `.DS_Store`, which stores the Finder window layout.
- `.background/background.png`, the window background.
- `.VolumeIcon.icns`, the volume icon. The root folder has its custom icon attribute set.

The idea is that the user drags the app onto the Applications link. Nothing else is installed.

The `.DS_Store`, background and icon come from the branding directory: `dsstore`, `background.png` and `disk.icns` in `browser/branding/official`, `nightly`, `aurora` and `unofficial`. When Mozilla builds update MAR files from a DMG, these extra files and the symlink are left out.

### How it's built

There are two places where a DMG gets made.

The first is the build itself. On macOS the default package format is `DMG` (see `moz_pkg_format` in [toolkit/moz.configure](https://searchfox.org/firefox-main/source/toolkit/moz.configure)). Local builds with developer options get a `TAR` instead, because DMG packaging is slow. For `DMG`, `moz_package_extra_args` passes the branding `dsstore`, `background.png` and `disk.icns` files and the app display name as the volume name. `./mach package` then runs [mozbuild/action/package.py](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/action/package.py), which calls [mozbuild/action/make_dmg.py](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/action/make_dmg.py).

The second is the `repackage` task in CI. The build's app bundle is first signed (and, for production shippable and Developer Edition builds, notarized) by the `build-mac-signing` and `build-mac-notarization` tasks. The `repackage` task then takes the signed bundle as a tarball and turns it back into a DMG with [mozbuild/repackaging/dmg.py](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/repackaging/dmg.py). The branding files are already part of that tarball, so they aren't added again. Here the volume name comes from `application.ini` (`CodeName`, or `Name` if there is no `CodeName`). The task formats are listed in [taskcluster/kinds/repackage/kind.yml](https://searchfox.org/firefox-main/source/taskcluster/kinds/repackage/kind.yml): opt builds produce an attributable DMG (`dmg-attrib`), debug builds a plain one (`dmg`). Both use LZMA compression.

Both paths end up in [mozpack/dmg.py](https://searchfox.org/firefox-main/source/python/mozbuild/mozpack/dmg.py). `create_dmg()` copies the app into a staging directory, adds the extra files, creates the `/Applications` symlink, sets permissions and builds the image:

- On macOS it uses `hdiutil makehybrid` and `hdiutil convert`.
- On Linux, which is where the CI `repackage` task runs, it uses the `dmg`, `hfsplus` and `newfs_hfs` tools from the `libdmg-hfsplus` and `hfsplus` toolchains.

The app bundle inside the DMG is signed, uses the hardened runtime, and is notarized with the ticket stapled to it. The DMG file itself isn't signed or notarized: `codesign` reports it as "not signed at all", and no ticket is stapled to it. Its checksum is listed in the release's `SHA256SUMS` file, which has a detached GPG signature. For signing and notarization in general, see {doc}`/taskcluster/signing`.

### Attribution

Release DMGs can carry an attribution code. The `dmg-attrib` format passes the sentinel `__MOZCUSTOM__` to `create_dmg()`. It pads the sentinel and writes it into the `com.apple.application-instance` extended attribute of the app bundle inside the image. Later, the `attribution` task (see [taskcluster/kinds/attribution/kind.yml](https://searchfox.org/firefox-main/source/taskcluster/kinds/attribution/kind.yml)) fills in the default code from [browser/installer/attribution.yml](https://searchfox.org/firefox-main/source/browser/installer/attribution.yml), and the download service can replace it again at download time.

At runtime, [MacAttribution.sys.mjs](https://searchfox.org/firefox-main/source/browser/components/attribution/MacAttribution.sys.mjs) reads that attribute and keeps whatever follows `__MOZCUSTOM__`. The whole flow, including how codes are set at download time, is described in {doc}`/browser/components/attribution/docs/index`.

## The Installer package

### How it's built

The `.pkg` is made by the same `repackage` task as the DMG, from the same signed app tarball. [mozbuild/repackaging/pkg.py](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/repackaging/pkg.py) checks that the tarball contains exactly one `.app` and calls `create_pkg()` in [mozpack/pkg.py](https://searchfox.org/firefox-main/source/python/mozbuild/mozpack/pkg.py). That function builds a flat package by hand, without Apple's packaging tools, so it can run on Linux:

- `Payload`: the app bundle as a `cpio` archive, compressed in the `pbzx` format.
- `Bom`: a bill of materials made with `mkbom`.
- `PackageInfo` and `Distribution`: filled in from the templates in [mozpack/apple_pkg](https://searchfox.org/firefox-main/source/python/mozbuild/mozpack/apple_pkg), using values from the app's `Info.plist`.
- The whole thing is wrapped with `xar`.

After repackaging, the `.pkg` gets its own signing and notarization tasks: `repackage-pkg-signing` and `repackage-pkg-notarization`, and `repackage-l10n-pkg-signing` and `repackage-l10n-pkg-notarization` for localized builds. Notarization runs for shippable builds only.

### What it installs

The package has one component, the app bundle. According to `PackageInfo.template`:

- The install location is `/Applications`.
- The `auth` attribute is `root`.
- `postinstall-action="none"`.

`Distribution.template` sets `customize="never"` and `hostArchitectures="x86_64,arm64"`.

All files in the payload are owned by `root` with group `admin` (`cpio --owner 0:80` and `mkbom -u 0 -g 80`). Permissions are set with `a+rX,a-st,ug+w,o-w`, so members of the `admin` group can write to the installed bundle and other users can't.

### What it doesn't do

The package has no preinstall or postinstall scripts. `create_pkg()` adds no `Scripts` to the package, and `Distribution.template` sets `require-scripts="false"`. So the `.pkg` doesn't register any launchd job, doesn't install a privileged helper, and doesn't write any files outside the app bundle. It doesn't add anything next to the app either, such as an enterprise policies file.

## Localized builds

Each locale gets its own DMG and `.pkg`. The `repackage-l10n` kind ([taskcluster/kinds/repackage-l10n/kind.yml](https://searchfox.org/firefox-main/source/taskcluster/kinds/repackage-l10n/kind.yml)) uses the same package formats as `repackage`. Its `split_locales` transform ([repackage_l10n.py](https://searchfox.org/firefox-main/source/taskcluster/gecko_taskgraph/transforms/repackage_l10n.py)) creates one task per locale, starting from the signed (and, in production, notarized) localized app.

## Running from the disk image

Some users double-click Firefox inside the mounted DMG instead of dragging it to Applications. On startup, official builds call `MaybeInstallAndRelaunch()` from [toolkit/xre/MacRunFromDmgUtils.mm](https://searchfox.org/firefox-main/source/toolkit/xre/MacRunFromDmgUtils.mm) (the call is in `nsAppRunner.cpp`). The check runs only in `MOZILLA_OFFICIAL` builds, or in builds configured with `--enable-dmg-install-helper-debug`. There is no pref for it.

The function acts when one of these is true:

- `IsAppRunningFromDmg()` returns true. It checks that the app is on a read-only file system and that the device behind it is a disk image, using IOKit.
- The bundle path contains `/AppTranslocation/`.

In all other cases it returns right away and Firefox starts normally.

If an app with the same name already exists in the local Applications folder, Firefox asks "Open existing Firefox application?". If the user picks "Open existing", Firefox launches the installed copy and quits. If they pick "No thanks", Firefox keeps running from the disk image.

Otherwise Firefox asks "Finish installing Firefox?". If the user picks "Don’t Install", it keeps running from the disk image. If they pick "Install":

1. Firefox copies the app bundle into the Applications folder as the current user.
2. If the copy fails and the Applications folder isn't writable, Firefox installs the DMG Install Helper (`org.mozilla.dmgInstallHelper`, shipped inside the bundle in `Contents/Library/LaunchServices/`) with `SMJobBless`, and asks it over XPC to do the copy. The helper checks that the bundle it copies has a valid signature that meets the helper's code requirement and the same code directory hash as the Firefox that asked, copies it to `/Applications`, removes the `com.apple.quarantine` attribute, sets the group to `admin` with mode `0775`, registers the app with Launch Services, and removes itself. See {doc}`/toolkit/mozapps/dmgInstallHelper/docs/dmgInstallHelper`.
3. On success, Firefox makes sure the installed app is in the Dock, launches it, and quits. On failure it shows "Firefox installation failed." and keeps running from the disk image.

The dialog strings are in [run-from-dmg.ftl](https://searchfox.org/firefox-main/source/toolkit/locales/en-US/toolkit/global/run-from-dmg.ftl).

## Who owns the installed app

How Firefox got into `/Applications` decides who owns the files:

- Dragged from the DMG, or copied by the "Install" prompt without elevation: the copy is made by the user. As {doc}`/toolkit/mozapps/update/docs/MacElevatedUpdate` puts it, when an admin user installs Firefox, the updater can write to the installation files as that user.
- Copied by the DMG Install Helper: the group is `admin` and the mode is `0775`.
- Installed from the `.pkg`: owner `root`, group `admin`, writable by the group.

This matters for updates, because the updater writes into the app bundle. When the current user can't write to it, Firefox needs an elevated update. That flow is described in {doc}`/toolkit/mozapps/update/docs/MacElevatedUpdate`.

## Where the code is

- [python/mozbuild/mozpack/dmg.py](https://searchfox.org/firefox-main/source/python/mozbuild/mozpack/dmg.py): creates and extracts DMGs.
- [python/mozbuild/mozpack/pkg.py](https://searchfox.org/firefox-main/source/python/mozbuild/mozpack/pkg.py) and [python/mozbuild/mozpack/apple_pkg/](https://searchfox.org/firefox-main/source/python/mozbuild/mozpack/apple_pkg): creates the `.pkg`.
- [python/mozbuild/mozbuild/action/make_dmg.py](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/action/make_dmg.py) and [package.py](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/action/package.py): build-time packaging.
- [python/mozbuild/mozbuild/repackaging/dmg.py](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/repackaging/dmg.py) and [pkg.py](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/repackaging/pkg.py): repackaging in CI.
- [taskcluster/gecko_taskgraph/transforms/repackage.py](https://searchfox.org/firefox-main/source/taskcluster/gecko_taskgraph/transforms/repackage.py): the `dmg`, `dmg-attrib` and `pkg` formats.
- `taskcluster/kinds/repackage`, `repackage-l10n`, `repackage-pkg-signing`, `repackage-pkg-notarization`, `build-mac-signing`, `build-mac-notarization` and `attribution`: the CI tasks.
- `browser/branding/*/dsstore`, `background.png` and `disk.icns`: DMG window layout and artwork.
- [browser/components/attribution/MacAttribution.sys.mjs](https://searchfox.org/firefox-main/source/browser/components/attribution/MacAttribution.sys.mjs): reads the DMG attribution code.
- [toolkit/xre/MacRunFromDmgUtils.mm](https://searchfox.org/firefox-main/source/toolkit/xre/MacRunFromDmgUtils.mm): the run-from-disk-image prompts.
- [toolkit/mozapps/dmgInstallHelper/](https://searchfox.org/firefox-main/source/toolkit/mozapps/dmgInstallHelper): the elevated install helper.
