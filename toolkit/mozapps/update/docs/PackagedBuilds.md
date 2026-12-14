# How Packaged Builds Update

Some Firefox builds are installed and updated by a package system instead of by Application Update. This page lists those builds, how the in-app updater is turned off in each of them, and what updates them instead.

## Two switches

The in-app updater can be missing from a build, or present but turned off at runtime.

### Build time: `MOZ_UPDATER`

The `--enable-updater` configure option sets `MOZ_UPDATER` ([`build/moz.configure/update-programs.configure`](https://searchfox.org/firefox-main/source/build/moz.configure/update-programs.configure)). It is on by default for desktop builds. A build configured with `--disable-updater` has no update service at all: `toolkit/mozapps/update` is only built when `MOZ_UPDATER` is set ([`toolkit/moz.build`](https://searchfox.org/firefox-main/source/toolkit/moz.build)). JavaScript sees this as `AppConstants.MOZ_UPDATER`, and the update UI checks it before doing anything.

Mozilla's MSIX, `.deb`, `.rpm` and Flatpak packages are repackaged from the same signed builds as the regular downloads, and those builds have the updater. So for them, the runtime switch is the one that matters.

### Runtime: `isPackagedApp`

`nsSystemInfo` sets the `isPackagedApp` property ([`xpcom/base/nsSystemInfo.cpp`](https://searchfox.org/firefox-main/source/xpcom/base/nsSystemInfo.cpp)):

- On Windows, it is true when the process has package identity (`widget::WinUtils::HasPackageIdentity()`), which is the case for MSIX installs.
- On Linux, it is true under Snap or Flatpak, or when an `is-packaged-app` file exists in the application directory. The checks are `IsRunningUnderSnap()`, `IsRunningUnderFlatpak()` and `IsPackagedAppFileExists()` in [`widget/gtk/WidgetUtilsGtk.cpp`](https://searchfox.org/firefox-main/source/widget/gtk/WidgetUtilsGtk.cpp).
- On other platforms, it is false.

`UpdateServiceStub.updateDisabled` returns true when `isPackagedApp` is true ([`UpdateServiceStub.sys.mjs`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/UpdateServiceStub.sys.mjs)). The same getter also returns true when the `DisableAppUpdate` enterprise policy is set. `nsIApplicationUpdateService.disabled` returns this value ([`UpdateService.sys.mjs`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/UpdateService.sys.mjs)). When it is true, background update checks return early and `canUsuallyCheckForUpdates` is false. The background update task ([Background Updates](BackgroundUpdates.md)) counts that as a reason not to run.

`AppUpdater` ([`AppUpdater.sys.mjs`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/AppUpdater.sys.mjs)) checks `isPackagedApp` separately, before it checks `disabled`. A packaged build gets the `NO_UPDATER` status, not `UPDATE_DISABLED_BY_POLICY`. The comment there explains why: the UI shouldn't tell the user that an administrator handles updates when a package system might.

## Build types

### MSIX

Firefox's MSIX packages are covered in {doc}`/browser/installer/windows/installer/MSIX`. They have package identity, so `isPackagedApp` is true and the in-app updater is off.

The Microsoft Store package is updated through the Windows app packaging system. The self-hosted MSIX package from archive.mozilla.org has no update path yet: [bug 2056430](https://bugzilla.mozilla.org/show_bug.cgi?id=2056430) is open to add an `.appinstaller` file so that Windows can update it.

### Snap

Firefox detects Snap through the `SNAP_NAME` environment variable. `isPackagedApp` is true and the in-app updater is off. The snap is updated by `snapd`. Its packaging lives outside mozilla-central, see {doc}`/build/buildsystem/snap`.

### Flatpak

Firefox detects Flatpak through the `/.flatpak-info` file. `isPackagedApp` is true and the in-app updater is off. Mozilla pushes the beta and release Flatpaks to Flathub with the `release-flatpak-push` task ([`taskcluster/kinds/release-flatpak-push/kind.yml`](https://searchfox.org/firefox-main/source/taskcluster/kinds/release-flatpak-push/kind.yml)), and users get updates from there through Flatpak.

### Mozilla's `.deb` package

The `.deb` repackaging writes an `is-packaged-app` file into the application directory ([`python/mozbuild/mozbuild/repackaging/deb.py`](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/repackaging/deb.py), `repackage_deb()`). This was added in [bug 1799503](https://bugzilla.mozilla.org/show_bug.cgi?id=1799503) so that the package is updated by APT from Mozilla's APT repository and not by the in-app updater.

### Mozilla's `.rpm` package

The `.rpm` repackaging also writes an `is-packaged-app` file ([`python/mozbuild/mozbuild/repackaging/rpm.py`](https://searchfox.org/firefox-main/source/python/mozbuild/mozbuild/repackaging/rpm.py), `repackage_rpm()`), but into a directory that the package doesn't use, so the file isn't in the package (see {doc}`/browser/installers/Linux`). The in-app updater is therefore not turned off. The package is meant to be updated by `dnf` or `zypper` from Mozilla's RPM repository. It installs into `/usr/lib`, so a user who can't write there can't apply an in-app update, and the About dialog offers a download link instead.

### Packages built by Linux distributions

The tree doesn't know about any particular distribution. A distribution package can turn off the in-app updater in any of these ways:

- Build with `--disable-updater`.
- Ship an `is-packaged-app` file in the application directory.
- Set the `DisableAppUpdate` policy in `policies.json`, either in `/etc/firefox/policies/` or in the `distribution/` directory of the installation. With this one, the UI says that updates are disabled by the user's organization.

The distribution's package manager then updates Firefox.

### The tarball

The tarball isn't a package and `isPackagedApp` is false, so the in-app updater runs. On Linux the update directory is the installation directory. `getCanApplyUpdates()` in `UpdateService.sys.mjs` checks that both are writable. If they aren't, Firefox can still check for updates but can't apply them, and the About dialog offers a download link instead.

## Summary

| Build type | In-app updater | Updated by | Where the check lives |
| --- | --- | --- | --- |
| MSIX (Microsoft Store) | Off | Windows app packaging system | `HasPackageIdentity()` in `nsSystemInfo.cpp` |
| MSIX (self-hosted) | Off | Nothing yet ([bug 2056430](https://bugzilla.mozilla.org/show_bug.cgi?id=2056430)) | `HasPackageIdentity()` in `nsSystemInfo.cpp` |
| Snap | Off | `snapd` | `IsRunningUnderSnap()` in `WidgetUtilsGtk.cpp` |
| Flatpak | Off | Flatpak, from Flathub | `IsRunningUnderFlatpak()` in `WidgetUtilsGtk.cpp` |
| Mozilla `.deb` | Off | APT, from packages.mozilla.org | `is-packaged-app`, `IsPackagedAppFileExists()` in `WidgetUtilsGtk.cpp` |
| Mozilla `.rpm` | On today, because `is-packaged-app` is missing from the package | Meant to be `dnf` or `zypper`, from packages.mozilla.org | `is-packaged-app`, `IsPackagedAppFileExists()` in `WidgetUtilsGtk.cpp` |
| Distribution package | Depends on how it was built | The distribution's package manager | `MOZ_UPDATER`, `is-packaged-app` or the `DisableAppUpdate` policy |
| `--disable-updater` build | Not built | Whoever ships the build | `AppConstants.MOZ_UPDATER` |
| Linux tarball | On, if the installation directory is writable | The in-app updater | `getCanApplyUpdates()` in `UpdateService.sys.mjs` |

The runtime checks for packaged builds all end up in `Services.sysinfo.getProperty("isPackagedApp")`, read by `UpdateServiceStub.updateDisabled` and by `AppUpdater`.

## What users and support see

In a build where `isPackagedApp` is true, or that has no updater:

- The About dialog shows no update status and no update button. In a packaged build, `AppUpdater` reports `NO_UPDATER` and the About dialog shows the empty `noUpdater` panel ([`aboutDialog-appUpdater.js`](https://searchfox.org/firefox-main/source/browser/base/content/aboutDialog-appUpdater.js)). In packaged builds the About dialog also hides the update channel line ([`aboutDialog.js`](https://searchfox.org/firefox-main/source/browser/base/content/aboutDialog.js)).
- In Settings, the "Firefox updates" section shows only the message "Updates are managed by your operating system" (`update-application-updates-managed-by-os` in [`preferences.ftl`](https://searchfox.org/firefox-main/source/browser/locales/en-US/browser/preferences/preferences.ftl), used in [`about-firefox.mjs`](https://searchfox.org/firefox-main/source/browser/components/preferences/config/about-firefox.mjs)).
- In `about:support`, the "Update Directory" and "Update History" rows are hidden for packaged builds ([`aboutSupport.js`](https://searchfox.org/firefox-main/source/toolkit/content/aboutSupport.js)).

When updates are turned off by the `DisableAppUpdate` policy instead, the About dialog says "Updates disabled by your organization" (`update-policy-disabled` in [`aboutDialog.ftl`](https://searchfox.org/firefox-main/source/browser/locales/en-US/browser/aboutDialog.ftl)).

When the Linux tarball finds an update but can't apply it, the About dialog says "Updates available at" followed by a link (`aboutdialog-update-manual-with-link`).

Mozilla's `.deb` and `.rpm` packages carry a `distribution.ini` with the distribution ID `mozilla-deb` or `mozilla-rpm`. `about:support` shows it as "Distribution ID", and the About dialog shows the "about" text from that file ("Mozilla Firefox Debian Package" or "Mozilla Firefox RPM Package").

For how each Linux package is built and installed, see {doc}`/browser/installers/Linux`.
