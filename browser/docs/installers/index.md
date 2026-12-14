# Installers and packages

Firefox reaches users in a different form on each platform. This page lists them side by side, with who each one is for and what keeps it up to date. The pages below go into detail for macOS and Linux. Windows installers have their own section: {doc}`/browser/installer/windows/installer/index`.

```{toctree}
:maxdepth: 1

macOS
Linux
```

## At a glance

| Platform | Form | Built by | Installs into | Updated by |
| --- | --- | --- | --- | --- |
| Windows | {doc}`Stub installer </browser/installer/windows/installer/StubInstaller>` | Mozilla | `Program Files`, or a per-user directory when that isn't writable | Application Update |
| Windows | {doc}`Full installer </browser/installer/windows/installer/FullInstaller>` | Mozilla | `Program Files` by default, configurable | Application Update |
| Windows | {doc}`MSI package </browser/installer/windows/installer/MSI>` | Mozilla, wraps the full installer | Same as the full installer | Application Update |
| Windows | {doc}`MSIX package </browser/installer/windows/installer/MSIX>` | Mozilla | Managed by Windows | The Microsoft Store. The self-hosted MSIX has no update path yet, see {doc}`/toolkit/mozapps/update/docs/PackagedBuilds` |
| macOS | {doc}`Disk image (.dmg) <macOS>` | Mozilla | Wherever the user drags the app, usually `/Applications` | Application Update, with an administrator prompt when the user can't write to the app (see {doc}`/toolkit/mozapps/update/docs/MacElevatedUpdate`) |
| macOS | {doc}`Installer package (.pkg) <macOS>` | Mozilla | `/Applications`, owned by `root` | Application Update, with an administrator prompt for users outside the `admin` group |
| Linux | {doc}`Tarball (.tar.xz) <Linux>` | Mozilla | Any directory | Application Update, when the directory is writable |
| Linux | {doc}`.deb package <Linux>` | Mozilla | `/usr/lib/<package name>` | APT, from packages.mozilla.org |
| Linux | {doc}`.rpm package <Linux>` | Mozilla | `/usr/lib/<package name>` | `dnf` or `zypper`, from packages.mozilla.org (see the note in {doc}`Linux`) |
| Linux | {doc}`Flatpak <Linux>` | Mozilla | Managed by Flatpak | Flathub |
| Linux | {doc}`Snap <Linux>` | Canonical, outside mozilla-central | Managed by `snapd` | `snapd` |
| Linux | {doc}`Distribution packages <Linux>` | Each distribution | Chosen by the distribution | The distribution's package manager |

"Application Update" is Firefox's own updater, described in {doc}`/toolkit/mozapps/update/docs/index`. On Windows, the Mozilla Maintenance Service lets it update an installation in `Program Files` without a permission prompt. In builds where something else does the updating, Firefox is meant to turn its own updater off. {doc}`/toolkit/mozapps/update/docs/PackagedBuilds` explains how, and why Mozilla's `.rpm` is an exception today.

## Programs that run outside the browser

Some install and update work happens in separate programs:

- The updater, which applies an update while Firefox isn't running. See {doc}`/toolkit/mozapps/update/docs/Implementation`.
- The Mozilla Maintenance Service on Windows, which runs the updater with the permissions it needs.
- The background update task on Windows, which can download and apply updates while Firefox is closed. See {doc}`/toolkit/mozapps/update/docs/BackgroundUpdates`. It doesn't run on macOS yet ([bug 1653435](https://bugzilla.mozilla.org/show_bug.cgi?id=1653435)).
- `helper.exe` on Windows, which handles the uninstaller and some post-update steps. See {doc}`/browser/installer/windows/installer/Helper`.
- The privileged helper on macOS, used for updates that need an administrator. See {doc}`/toolkit/mozapps/update/docs/MacElevatedUpdate`.
- The DMG install helper on macOS, which copies Firefox into `/Applications` when it's started from the disk image. See {doc}`macOS`.
- The default browser agent on Windows, which reports default browser settings and some install details. See {doc}`/toolkit/mozapps/defaultagent/default-browser-agent/index`.
