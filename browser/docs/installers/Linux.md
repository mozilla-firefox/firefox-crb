# Linux

Firefox for Linux reaches users in several forms. Mozilla builds a tarball, a `.deb` package, an `.rpm` package and a Flatpak. The Snap packaging lives outside mozilla-central. Linux distributions also build their own Firefox packages from source.

All of Mozilla's packages start from the same signed tarball. The repackaging steps add packaging metadata around it, and some of them add a few files that change how Firefox behaves, mostly around updates.

How each kind of build gets updated is described in more detail in {doc}`/toolkit/mozapps/update/docs/PackagedBuilds`.

## The tarball

On Linux, `./mach package` produces a `.tar.xz` archive: the default package format for the GTK toolkit is `XZ` ([`toolkit/moz.configure`](https://searchfox.org/firefox-main/source/toolkit/moz.configure), `moz_pkg_format`), which maps to the `.tar.xz` suffix in [`python/mozbuild/mozbuild/action/package.py`](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/action/package.py). The archive contains a single top-level `firefox` directory with the whole application in it.

The tarball has no installer. It can be unpacked into any directory, and Firefox runs from there.

The tarball includes the in-app updater. On Linux the update directory is the installation directory itself ([`nsXREDirProvider::GetUpdateRootDir`](https://searchfox.org/firefox-main/source/toolkit/xre/nsXREDirProvider.cpp)). Before it applies an update, `getCanApplyUpdates()` in [`UpdateService.sys.mjs`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/UpdateService.sys.mjs) checks that it can write to the update directory and to the installation directory. Unlike macOS and Windows, Linux has no elevation path. So the updater works when the user who runs Firefox can write to the directory the tarball was unpacked into. When it can't, the About dialog shows "Updates available at" followed by a download link once an update is found.

## The install script

[`browser/installer/linux/script/install-firefox.sh`](https://searchfox.org/firefox-main/source/browser/installer/linux/script/install-firefox.sh) is a POSIX shell script that installs Firefox with whichever package format suits the system. It takes these options:

- `--channel`: `release` (the default), `beta`, `devedition` or `nightly`.
- `--install-method`: `apt`, `rpm`, `flatpak`, `snap` or `tarball`. Without it, the script picks the first that applies: `apt` if `apt-get` exists, `rpm` if `dnf` or `zypper` exists, then `snap`, then `flatpak`, then `tarball`.
- `--lang`: a locale. Without it, the script derives one from the environment and also installs the matching language pack package when there is one.

What each method does:

- `apt` adds Mozilla's APT repository at `https://packages.mozilla.org/apt` with its signing key, checks the key fingerprint when `gpg` is available, pins the repository with priority 1000 so its packages win over the distribution's, and installs the package with `apt-get`.
- `rpm` adds `https://packages.mozilla.org/rpm/firefox` as a repository for `dnf` or `zypper` and installs the package. It refuses `yum`-only systems.
- `flatpak` adds the Flathub remote (and the Flathub beta remote for the beta channel) and installs or updates `org.mozilla.firefox`. It supports only the release and beta channels.
- `snap` runs `snap install` or `snap refresh` for `firefox` on the channel's snap channel.
- `tarball` downloads the tarball from `download.mozilla.org`, verifies its GPG signature when `gpg` is available, unpacks it to `/opt/<package name>` and links `/usr/local/bin/<package name>` to it.

The script needs `sudo` (or root) for each of these. Package names follow the channel: `firefox`, `firefox-beta`, `firefox-devedition` and `firefox-nightly`.

The `linux-install-test` kind ([`taskcluster/kinds/linux-install-test/kind.yml`](https://searchfox.org/firefox-main/source/taskcluster/kinds/linux-install-test/kind.yml)) runs the script across distributions, install methods, channels, locales and architectures. [`install-firefox-test-unit.sh`](https://searchfox.org/firefox-main/source/browser/installer/linux/script/install-firefox-test-unit.sh) contains its unit tests.

## The `.deb` package

`mach repackage deb` turns the signed tarball into a Debian package. The code is `repackage_deb()` in [`python/mozbuild/mozbuild/repackaging/deb.py`](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/repackaging/deb.py), with shared helpers in [`utils.py`](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/repackaging/utils.py) and templates in [`browser/installer/linux/app/debian/`](https://searchfox.org/firefox-main/source/browser/installer/linux/app/debian). It runs `dpkg-buildpackage`, inside a Debian chroot when the build image has one.

In automation:

- `repackage-deb` builds the Firefox package from signed Linux builds.
- `repackage-deb-l10n` builds one language pack package per locale, named `<package>-l10n-<locale>`.
- `beetmover-apt` publishes the packages to Mozilla's APT repositories. It runs in the `ship` phase for the shippable and Developer Edition builds, on x86-64 and AArch64.

What the package installs:

- The application in `/usr/lib/<package name>`, for example `/usr/lib/firefox` ([`get_build_variables()`](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/repackaging/utils.py), `PKG_INSTALL_PATH`).
- A link `/usr/bin/<package name>` to the `firefox` binary, icons under `/usr/share/icons/hicolor`, a desktop entry in `/usr/share/applications` and a man page ([`links.in`](https://searchfox.org/firefox-main/source/browser/installer/linux/app/debian/links.in), [`install.in`](https://searchfox.org/firefox-main/source/browser/installer/linux/app/debian/install.in)).
- `x-www-browser` and `gnome-www-browser` alternatives with priority 100, registered in [`postinst.in`](https://searchfox.org/firefox-main/source/browser/installer/linux/app/debian/postinst.in) and removed in `prerm.in`.

The repackaging also adds three files to the application directory:

- `is-packaged-app`. Its presence tells Firefox that a package manager owns the installation (see [How Firefox detects how it was packaged](#how-firefox-detects-how-it-was-packaged)).
- `distribution/distribution.ini` with the distribution ID `mozilla-deb`. It sets `intl.locale.requested` to an empty string, so Firefox follows the system locale, and turns on `browser.gnome-search-provider.enabled` ([`distribution.ini`](https://searchfox.org/firefox-main/source/browser/installer/linux/app/debian/distribution.ini)).
- `defaults/pref/package-prefs.js`, which turns on `dom.ipc.forkserver.enable`.

The package is updated by APT like any other package from the repository. The in-app updater is turned off for it through the `is-packaged-app` file, a change made in [bug 1799503](https://bugzilla.mozilla.org/show_bug.cgi?id=1799503).

Because of the `distribution.ini`, the About dialog shows "Mozilla Firefox Debian Package" and `mozilla-deb - 1.0` under the version, and `about:support` shows `mozilla-deb` as the "Distribution ID".

## The `.rpm` package

`mach repackage rpm` builds an RPM package from the signed tarball and the signed language packs. The code is in [`python/mozbuild/mozbuild/repackaging/rpm.py`](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/repackaging/rpm.py) and the spec template is [`browser/installer/linux/app/rpm/firefox.spec.j2`](https://searchfox.org/firefox-main/source/browser/installer/linux/app/rpm/firefox.spec.j2).

In automation:

- `repackage-rpm` builds the packages, and `repackage-rpm-signing` signs them.
- `beetmover-repackage-rpm` copies them to the candidates directory.
- `beetmover-rpm` publishes them to Mozilla's RPM repositories, in the `ship` phase, for the shippable and Developer Edition builds on x86-64 and AArch64.

The package installs the application in `/usr/lib/<package name>`, links `/usr/bin/<package name>` to it, and adds a desktop entry, a man page and icons. Each language pack is a separate `<package>-l10n-<locale>` package that puts its XPI in the application's `distribution/extensions` directory. The spec marks these with `Supplements`, so a package manager that supports it can pull in the language pack that matches the system's `langpacks-<locale>` package.

The package includes `distribution/distribution.ini` with the distribution ID `mozilla-rpm` ([`distribution.ini`](https://searchfox.org/firefox-main/source/browser/installer/linux/app/rpm/distribution.ini)).

`rpm.py` also writes an `is-packaged-app` file and copies `package-prefs.js`, as the `.deb` repackaging does. But it writes them into the unpacked tarball, while the spec's `%prep` step unpacks and installs `Source0`, which is a copy of the original tarball. So the package doesn't contain either file. The Nightly `.rpm` on archive.mozilla.org (Firefox 161.0a1, checked on 2026-10-24) has neither, while the `.deb` of the same build has both. As a result, the packaged-app check doesn't turn off the in-app updater for the `.rpm`.

The package is meant to be updated by `dnf` or `zypper` from Mozilla's repository.

## Flatpak

`mach repackage flatpak` builds a Flatpak from the signed tarball and language packs. The code is in [`python/mozbuild/mozbuild/repackaging/flatpak.py`](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/repackaging/flatpak.py) and the templates are in [`browser/installer/linux/app/flatpak/`](https://searchfox.org/firefox-main/source/browser/installer/linux/app/flatpak). {doc}`/build/buildsystem/flatpak` explains how to build one locally.

Details from the repackaging:

- The application ID is `org.mozilla.firefox`. The Flatpak branch is `stable` or `beta` ([`taskcluster/kinds/repackage-flatpak/kind.yml`](https://searchfox.org/firefox-main/source/taskcluster/kinds/repackage-flatpak/kind.yml)). The same file also names an `org.mozilla.firefox_nightly` ID and a `nightly` branch, but Nightly automation doesn't build or publish a Flatpak: the `repackage-flatpak` tasks aren't marked as nightly tasks, and only beta and release are pushed.
- The app runs on the `org.freedesktop.Platform` runtime with `org.mozilla.firefox.BaseApp` as its base. Firefox itself is in `/app/lib/firefox` inside the sandbox.
- For the `firefox` product, `distribution.ini` comes from the `mozilla-partners/flatpak` repository on GitHub, cloned at build time.
- Language packs are stored in the app's `.Locale` extension, which Flatpak installs only for the user's languages, and are linked from the `distribution/extensions` directory.

`release-flatpak-push` ([`taskcluster/kinds/release-flatpak-push/kind.yml`](https://searchfox.org/firefox-main/source/taskcluster/kinds/release-flatpak-push/kind.yml)) pushes the beta and release Flatpaks to Flathub, on the `beta` and `stable` channels. Users then get updates from Flathub through Flatpak (`flatpak update`).

## Snap

The Firefox snap is published on the Snap Store as [`firefox`](https://snapcraft.io/firefox) by the verified publisher "Mozilla". Its packaging lives in [Canonical's firefox-snap repository](https://github.com/canonical/firefox-snap/), not in mozilla-central ({doc}`/build/buildsystem/snap`), and the snaps are built on [Launchpad](https://launchpad.net/~mozilla-snaps/+snaps). Mozilla's release automation stopped pushing the snap to the store with Firefox 92 ([bug 1728330](https://bugzilla.mozilla.org/show_bug.cgi?id=1728330)). Bugs go to the "Third Party Packaging" component in Bugzilla.

The snap is built from source, not repackaged from Mozilla's tarball. For release, beta and ESR, upstream's `snapcraft.yaml` downloads the source tarball of a build from the `candidates` directory on `ftp.mozilla.org`. For Nightly it clones mozilla-central at the revision of the latest Nightly. The upstream mozconfigs pass `--disable-updater`, so updates come only from the store.

Snap channels and the matching branches of the upstream repository:

| Firefox | Snap channel | Upstream branch |
| --- | --- | --- |
| Release | `latest/stable` (the default) | `stable` |
| Beta | `latest/beta` | `beta` |
| Nightly | `latest/edge` | `nightly` |
| ESR | `esr/stable` | `esr`, `esr-153` |

There's no Developer Edition snap. The install script refuses `--channel devedition` with `--install-method snap`.

How a new version reaches the store, from the workflows in the upstream repository's `.github/workflows/` and its Launchpad recipes:

- A GitHub workflow checks every hour for a new build in the `candidates` directory, or for a new Nightly in product-details, and commits the new version to `snapcraft.yaml` on the matching branch. For release and ESR it only does this within the same major version. New major versions are committed by hand.
- Each push triggers a Launchpad import. Launchpad then builds the snap and uploads it to the store. Release builds go to `latest/candidate`, beta builds to `latest/beta`, and ESR builds to `esr/candidate`. Nightly builds are requested twice a day and go to `latest/edge`.
- Release builds wait in `candidate` until the release. Mozilla makes them available on `stable` on release day and doesn't use progressive releases for the snap ([bug 1937089 comment 2](https://bugzilla.mozilla.org/show_bug.cgi?id=1937089#c2)).

On users' machines, `snapd` updates the snap. According to the [snap documentation](https://snapcraft.io/docs/how-to-guides/manage-snaps/manage-updates/):

- `snapd` checks for updates four times a day by default. The `refresh.timer` system option changes the schedule.
- `snap refresh --hold=<duration> firefox` postpones updates for a time, or `forever`. `snap refresh firefox` still updates a held snap when run by hand. The system-wide `refresh.hold` option delays refreshes by up to 90 days.
- `snap revert firefox` goes back to the previous revision.

If Firefox is running when an update arrives, `snapd` downloads it in the background, shows a desktop notification, and applies it once Firefox exits. It waits at most 14 days, then applies the update even if Firefox is still running ([refresh awareness](https://snapcraft.io/docs/explanation/how-snaps-work/refresh-awareness/)).

The tree has these related pieces. None of them publishes to the store:

- `mach repackage snap` ([`python/mozbuild/mozbuild/repackaging/snap.py`](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/repackaging/snap.py)) builds a local snap, by default named `firefox-devel`, from the upstream `snapcraft.yaml`.
- The `snap-upstream-build` and `snap-upstream-test` kinds run daily on mozilla-central (the `snap-upstream` entry in [`.cron.yml`](https://searchfox.org/firefox-main/source/.cron.yml)). They build the snap from each upstream branch for opt and debug, then test it on Ubuntu 22.04 and 24.04. The build script is [`taskcluster/docker/snap-coreXX-build/run.sh`](https://searchfox.org/firefox-main/source/taskcluster/docker/snap-coreXX-build/run.sh). Because they build upstream's definition, they build the version that branch names, not the mozilla-central revision of the push.
- Upstream's `snapcraft.yaml` runs `mach repackage desktop-file --flavor snap` to generate the snap's desktop entry, so changes to that command affect the published snap.
- The `linux-install-test` kind doesn't cover the install script's `snap` method yet, because its CI workers have no `snapd`.

The install script uses `snap install`, or `snap refresh` when the snap is already installed, to move it to the channel it was asked for.

## Packages built by Linux distributions

Distributions build Firefox from source with their own configuration. The tree gives them these controls:

- `--disable-updater` at configure time turns off `MOZ_UPDATER` ([`build/moz.configure/update-programs.configure`](https://searchfox.org/firefox-main/source/build/moz.configure/update-programs.configure)). Without it, `toolkit/mozapps/update` and the updater binary aren't built at all.
- `policies.json`. If `/etc/firefox/policies/policies.json` exists, Firefox uses it. Otherwise it uses `distribution/policies.json` in the installation directory ([`EnterprisePoliciesParent.sys.mjs`](https://searchfox.org/firefox-main/source/toolkit/components/enterprisepolicies/EnterprisePoliciesParent.sys.mjs), `JSONPoliciesProvider`). The `/etc/firefox` path is read unless the build uses `--disable-system-policies`. The `DisableAppUpdate` policy turns off the in-app updater.
- System preferences. JavaScript preference files in `/etc/firefox/defaults/pref/` are loaded after the built-in defaults, unless the build uses `--disable-system-preferences` ([`Preferences.cpp`](https://searchfox.org/firefox-main/source/modules/libpref/Preferences.cpp)).
- `distribution/distribution.ini` in the installation directory sets a distribution ID, an "about" text and default preferences ([`browser/components/distribution.sys.mjs`](https://searchfox.org/firefox-main/source/browser/components/distribution.sys.mjs)).
- An `is-packaged-app` file in the installation directory marks the build as packaged, as Mozilla's `.deb` does.

Under Flatpak, the system configuration directory is `/app/etc/firefox` instead of `/etc/firefox` ([`SpecialSystemDirectory.cpp`](https://searchfox.org/firefox-main/source/xpcom/io/SpecialSystemDirectory.cpp)).

## How Firefox detects how it was packaged

[`widget/gtk/WidgetUtilsGtk.cpp`](https://searchfox.org/firefox-main/source/widget/gtk/WidgetUtilsGtk.cpp) has the checks:

- `IsRunningUnderSnap()` is true when `SNAP_NAME` is set to the app name (`firefox`) or the app name followed by `-devel`.
- `IsRunningUnderFlatpak()` is true when `/.flatpak-info` exists.
- `IsPackagedAppFileExists()` is true when an `is-packaged-app` file exists in the application directory (`NS_GRE_DIR`).

`nsSystemInfo` combines them into the `isPackagedApp` property ([`xpcom/base/nsSystemInfo.cpp`](https://searchfox.org/firefox-main/source/xpcom/base/nsSystemInfo.cpp)). JavaScript reads it with `Services.sysinfo.getProperty("isPackagedApp")`. The update service, the About dialog, Settings and `about:support` use it. Other features use the Snap and Flatpak checks to choose portals, file pickers and default browser handling.

## Where the code is

| What | Where |
| --- | --- |
| Tarball format | [`toolkit/moz.configure`](https://searchfox.org/firefox-main/source/toolkit/moz.configure) (`moz_pkg_format`), [`python/mozbuild/mozbuild/action/package.py`](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/action/package.py) |
| Install script | [`browser/installer/linux/script/`](https://searchfox.org/firefox-main/source/browser/installer/linux/script) |
| Repackaging (`deb`, `rpm`, `flatpak`, `snap`) | [`python/mozbuild/mozbuild/repackaging/`](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/repackaging) |
| Package templates | [`browser/installer/linux/app/`](https://searchfox.org/firefox-main/source/browser/installer/linux/app), [`browser/installer/linux/langpack/`](https://searchfox.org/firefox-main/source/browser/installer/linux/langpack) |
| Automation | `repackage-deb`, `repackage-deb-l10n`, `beetmover-apt`, `repackage-rpm`, `repackage-rpm-signing`, `beetmover-repackage-rpm`, `beetmover-rpm`, `repackage-flatpak`, `release-flatpak-push`, `snap-upstream-build`, `snap-upstream-test` and `linux-install-test` in [`taskcluster/kinds/`](https://searchfox.org/firefox-main/source/taskcluster/kinds) |
| Packaging detection | [`widget/gtk/WidgetUtilsGtk.cpp`](https://searchfox.org/firefox-main/source/widget/gtk/WidgetUtilsGtk.cpp), [`xpcom/base/nsSystemInfo.cpp`](https://searchfox.org/firefox-main/source/xpcom/base/nsSystemInfo.cpp) |
