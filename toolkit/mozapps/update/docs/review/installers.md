# Installers and packages: install and update review guidance

> Installer code runs once per install, but post-update code runs on every
> existing installation at every update, on machines whose state nobody
> controls. A registry value written years ago by an older installer is still
> there. Ask what an install that went through five versions and an uninstall
> looks like after the patch.

## Windows: full and stub installer (NSIS)

- **Post-update code reaches installs that never ran the new installer.** After
  an update, the uninstaller's helper runs with `/PostUpdate`
  (`uninstaller_helpers.nsh`,
  `browser/installer/windows/nsis/postupdate_helper.nsh`). Bug 1983996: an old
  auto-repair step in `shared.nsh`, intended for unelevated updates, created a
  second uninstall entry in Apps & features for elevated installs once bug
  1970905 ran new code during post-update. Bug 2030812 split the post-update
  work into a part for the whole installation and a part for one user
  (`GetPostUpdateTarget`, `/PostUpdateTarget:`). A change here says which of the
  two it belongs to and what it does on an installation in each state the older
  installers could have left.
- **The uninstaller removes what install and post-update write.** Bug 2035214:
  the uninstaller didn't remove the HKLM `UpdaterDeletedShortcut` value, so
  after an uninstall and reinstall the next update left both the desktop
  shortcut and the Desktop Launcher. A new registry value, file or shortcut gets
  matching removal in `uninstaller.nsi` or `uninstaller_helpers.nsh`, and a test
  or manual check for reinstall.
- **Install type matters.** Bug 1988849 limited the Desktop Launcher replacement
  during post-update to installs made by the stub installer. Elevated, per-user,
  stub and full installs take different paths in the same files.
  `marPostUpdateDesktopLauncher.js` and `marPostUpdateTarget.js` test some of
  them.
- **Command line options keep working.** Bug 2025980: a silent install from an
  elevated PowerShell ignored `/D=` (fixed in
  `UseExistingInstallPathIfNoInstallDirArg`). Enterprise deployment relies on
  `/S`, `/D=` and the INI file options. A change to install directory selection
  is checked with each of them.
- **No test-only changes left in.** Bug 1935851: a Windows version check
  reversed while testing another change (bug 1933847) shipped to Nightly and
  blocked installs on Windows 11. Reread every condition the patch changed in
  `installer.nsi`, `stub.nsi` and `shared.nsh` before asking for review.
- **Windows API use matches the oldest supported Windows.** Bug 2000411: the
  Desktop Launcher (bug 1968279) called `GetTempPath2W`, and launching Firefox
  from the desktop shortcut failed on Windows 10 with "The procedure entry point
  GetTempPath2W could not be located". Check new Win32 calls in installer,
  launcher and updater code against the minimum version in the Microsoft
  documentation for that function.
- **Branding and channel differences are tested.** Bug 2049995: the stub
  installer test failed on ESR after bug 1987156 added the "ESR" suffix to the
  uninstall key. Code that builds names, registry paths or keys from branding is
  checked for Nightly, Beta, Release and ESR.
- **Telemetry fields are set on every path.** See the installer section of
  {doc}`telemetry`.

## Windows: MSI and MSIX

- **The MSI wraps the full installer.**
  `browser/installer/windows/msi/installer.wxs` runs the full installer, so a
  full installer change also reaches MSI deployments. Check that options passed
  through the MSI still reach it.
- **MSIX builds don't use the in-app updater.** They have package identity, so
  `isPackagedApp` is true and updates are turned off ({doc}`../PackagedBuilds`).
  Update tests are skipped for MSIX (`xpcshell_service.toml`). The self-hosted
  MSIX has no update path yet (bug 2056430).
- **Files the manifest names are in the package.**
  `browser/installer/windows/msix/AppxManifest.xml.in` refers to files by path.
  There is no automated check yet that they exist in the package (bug 2079388),
  so a rename or removal is checked by hand.
  `python/mozbuild/mozbuild/repackaging/msix.py` builds the package and has
  tests in `python/mozbuild/mozbuild/repackaging/test/test_msix.py`.

## macOS: DMG and pkg

- **The two formats install differently.** The DMG is dragged to wherever the
  user wants, and the `.pkg` installs to `/Applications` owned by `root`
  (`python/mozbuild/mozbuild/repackaging/dmg.py`, `pkg.py`). Ownership decides
  whether updates need the administrator prompt (bug 1812480, bug 1937806,
  {doc}`elevation`).
- **Install from the DMG has its own helper.** Running Firefox from the mounted
  DMG and accepting the install uses `toolkit/mozapps/dmgInstallHelper` since
  bug 2031817. Changes to `Info.plist.in` entries for privileged executables
  cover both helpers.

## Linux packages

- **Packaged builds turn the in-app updater off with a marker file.** `deb.py`
  and `rpm.py` in `python/mozbuild/mozbuild/repackaging` write an
  `is-packaged-app` file, which `IsPackagedAppFileExists()` in
  `widget/gtk/WidgetUtilsGtk.cpp` reads (bug 1799503). A change to the package
  layout checks that the marker ends up in the installed application directory.
  {doc}`../PackagedBuilds` describes the current state of each package type.
- **Snap and Flatpak are detected at runtime.** `IsRunningUnderSnap()` and
  `IsRunningUnderFlatpak()` in `WidgetUtilsGtk.cpp`. Update code that adds its
  own packaging check uses `isPackagedApp` instead of a second test.
