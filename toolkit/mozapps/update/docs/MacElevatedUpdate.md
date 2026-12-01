# macOS Elevated Update

When an Admin user installs Firefox, it will be installed with privileges that
allow the Firefox updater to write to the installation files as that user. When
we use elevation to update, we change the permissions on the install directory
such that any Admin user can also do this. This means that the macOS elevated
update flow is:

- Never needed when updating as the installing user.
- Needed once to update from Admin users other than the installing user.
- Needed every time for non-Admin users.

## Which installs the privileged helper updates

The privileged helper only applies an update directly to the installation, and refuses staged and replace requests. It resolves the installation's path once and keeps it open, and the working directory has to be the installation itself. It refuses an installation on a volume that root didn't mount or that ignores ownership, and records `ELEVATED_UPDATE_UNSUPPORTED_VOLUME_ERROR`.

It also refuses an installation that the user who asked for the update can change, or that anyone else it doesn't accept can change. It accepts root, the installation's owner and, when that user isn't in the `admin` group, members of that group, which the helper gives write access after an update. Group write access is only accepted for the `wheel` group and, under the same condition, for the `admin` group. An entry with an ACL that lets anyone change it, a tree deeper than 128 levels, and a directory that root can't read are refused too. The helper records `ELEVATED_UPDATE_CHANGEABLE_INSTALL_ERROR` for these. Before it asks for a password, Firefox runs the volume check and this check for the user, skipping what the user can't read. When either fails, it doesn't ask, and the updater records the same error without contacting the helper.

The helper clones the installation into a directory that only root can reach, checks that the clone's main executable is signed as this application and that its `application.ini` gives the helper's own version, and applies the update to the clone. Once the update has succeeded, it gives the `admin` group write access to the clone, through descriptors and without following links, swaps the clone's `Contents` directory with the installation's, and then gives the group write access to the installation directory itself. App Management on macOS 13 doesn't let the helper replace the app bundle itself. An installation that can't be cloned there is refused. For one on another volume than root's temporary directory, the helper records `ELEVATED_UPDATE_UNSUPPORTED_VOLUME_ERROR`, and Firefox doesn't ask for a password. When the code-signing check fails, it records `ELEVATED_UPDATE_SIGNATURE_ERROR`, and when the version differs, `ELEVATED_UPDATE_VERSION_MISMATCH_ERROR`. The update log names both the clone, as the installation directory, and the installation that is updated. The helper reads the accepted MAR channels from the clone's `UpdateSettings.framework`, after checking its signature, instead of from the client. Right before it applies the update, it undoes what earlier updates left in the clone and refuses the update with `ELEVATED_UPDATE_SIGNATURE_ERROR` unless the clone passes a full code-signing check, the equivalent of `codesign --verify --deep --strict`.

## Concurrent elevated updates

Installing the helper with `SMJobBless` stops a helper that is already running, even one with the same version. Once the helper has taken a request, it ignores the SIGTERM that this sends, and launchd only kills it after the `ExitTimeOut` of 60 seconds in its plist, so an update in progress usually gets to finish. Without that key, launchd killed the helper 5 seconds after SIGTERM on macOS 27. While the helper handles an update, it records its process ID in `/private/var/run/org.mozilla.updater.pid`, and Firefox doesn't install the helper again while that process runs. The updater then gets a busy result from the running helper and records `ELEVATED_UPDATE_IN_PROGRESS_ERROR`, so that Firefox tries again later. Firefox versions that don't check that file still install the helper over a running one, and then wait in `SMJobBless` until it has exited.

Firefox never counts a busy result as a cancellation, however often it happens, so it doesn't give up an update because another one was in the way. When the busy request comes from the same user for the same update directory, it's for the update that the helper is handling, and the updater leaves the status file to the helper. When the helper goes away before it replies, for example because it crashed, the updater records `ELEVATED_UPDATE_HELPER_LOST_ERROR`, which Firefox handles like a dismissed authentication dialog.

Firefox can also be started while the helper applies an update. The status file then says `applying`, which would otherwise make Firefox discard the update as abandoned, remove its files and download it again. While the helper is running, Firefox leaves the update and its files in place and only offers a restart, which picks up the result that the helper records.

A helper that has been handling a request for 10 minutes ends it. The installation only changes when the updated clone is swapped in, so this doesn't leave it half updated, and a helper that hangs can't keep turning later updates away as busy.

## UI Flowchart

This flow is what the user experiences in order to initiate an elevated update:

![UI Flowchart](macElevatedUpdateUI.png)

## Algorithm Flowchart

![Algorithm Flowchart](macElevatedUpdateFlowDiagram.svg)

## Testing

Firefox needs to be built with a few extra options to enable the elevated updater to be tested as it needs to be signed correctly.

By default, the elevated updater will only work if it is signed by the Mozilla release signing certificate, which most people don't have access to. Follow the guide in [Signing Your Build Like Production](../../../../contributing/signing/signing_macos_build.md) to request and configure your Developer signing certificate.

Once you have a developer certificate add `ac_add_options --enable-mac-elevated-updates-with-generic-certs` and `ac_add_options --enable-unverified-updates` to `mozconfig` which will allow the elevated updater to run with the developer certificates instead of the Mozilla production one, and will allow it to install unsigned updates from a local update server, as explained in [Setting Up An Update Server](SettingUpAnUpdateServer.md).

With `--enable-mac-elevated-updates-with-generic-certs`, the privileged helper accepts a client and an install directory signed by any Apple developer certificate rather than Mozilla's. Don't leave such a helper installed on a shared machine, and remove it (from `/Library/PrivilegedHelperTools` and `/Library/LaunchDaemons`) when you are done testing.

The OS will need to ask for permission to install the elevated updater when you try to update, and authorization step may fail if you don't run the updater from the UI/terminal - something like tmux over SSH may cause it to fail.
