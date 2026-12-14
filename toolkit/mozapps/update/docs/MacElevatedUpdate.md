# macOS Elevated Update

On macOS, the updater has to write to every file in the Firefox `.app` bundle.
When the user running Firefox can't do that, Firefox can still install the
update, but only after an administrator approves it in a macOS authorization
dialog. This page describes how that works.

The first part describes the code as it is today. The last section,
[Work in progress](#work-in-progress), lists changes that haven't landed yet.

## When Elevation Is Needed

Elevation is needed when the current user can't write to the `.app` bundle or to
anything inside it. Common cases are:

- A standard (non-admin) user runs a copy of Firefox that was installed by an
  admin user or that is owned by `root`.
- An admin user runs a copy of Firefox that a different admin user installed
  ([bug 394984](https://bugzilla.mozilla.org/show_bug.cgi?id=394984)).

After a successful elevated update, the updater changes the group owner of the
bundle and of everything in it to `admin` and gives that group write access
(`SetGroupOwnershipAndPermissions` in
[`launchchild_osx.mm`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/updater/launchchild_osx.mm)).
After that, any admin user can update without elevation. Standard users aren't
in the `admin` group, so they need elevation for every update. When an
unelevated update runs on a bundle whose group is already `admin`, the updater
applies the same permissions again so that newly added files stay writable for
the group.

## How Firefox Detects It

`getElevationRequired()` in
[`UpdateService.sys.mjs`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/UpdateService.sys.mjs)
checks whether the bundle is writable and then walks all of its entries. If any
check fails, elevation is required. It always returns `false` on other
platforms. The same check is exposed as `nsIApplicationUpdateService.elevationRequired`.

Elevation doesn't stop Firefox from downloading updates. On macOS,
`getCanApplyUpdates()` only needs write access to the update directory, which is
per user (see [Update Directory](Concepts.md#update-directory)). It doesn't
check the bundle, because elevation can be used.

When a download finishes and elevation is required, Firefox writes the status
`pending-elevate` instead of `pending` to `update.status`
(`getBestPendingState()`). `pending-elevate` means that the update is ready but
the user hasn't agreed to elevate yet. At startup,
[`nsUpdateDriver.cpp`](https://searchfox.org/firefox-main/source/toolkit/xre/nsUpdateDriver.cpp)
ignores an update in this state and Firefox starts normally.

## Preferences

These preferences control how often Firefox asks. Firefox sets
`app.update.elevate.version`, `app.update.elevate.never`,
`app.update.cancelations.osx` and `app.update.elevate.attempts` itself. The
other two are limits.

| Preference | Default | Meaning |
|---|---|---|
| `app.update.elevate.version` | none | The update version that the counters below belong to. When an update check offers a different version, Firefox stores the new version and clears `app.update.cancelations.osx` and `app.update.elevate.never`. |
| `app.update.elevate.never` | none | Set to the update version when the user clicks "No Thanks" in the elevation dialog. Firefox doesn't offer that version again. |
| `app.update.cancelations.osx` | 0 | How many times the user canceled the admin prompt for this version. |
| `app.update.cancelations.osx.max` | 3 | When `app.update.cancelations.osx` reaches this value, Firefox discards the downloaded update and stops offering this version. The cancellation handler caps the value at 5. |
| `app.update.elevate.attempts` | 0 | Counts canceled admin prompts to choose which notification to show next. Reset to 0 after a successful update. |
| `app.update.elevate.maxAttempts` | 2 | Set in `firefox.js`. The cancellation handler caps it at 10. |

When an update check offers the same version again, `#selectUpdate()` sets
`nsIUpdate.elevationFailure` to `true` if `app.update.cancelations.osx` has
reached its maximum or if `app.update.elevate.never` matches the version. Firefox
then doesn't download or offer that update.

A manual check ("Check for updates" in the About dialog, `AppUpdater.check()`)
clears `app.update.cancelations.osx` and `app.update.elevate.never` first, so
it offers the update again. If a later check finds that
elevation is no longer required, Firefox clears `app.update.elevate.version`,
`app.update.cancelations.osx` and `app.update.elevate.never`.

## What the User Sees

1. Firefox downloads the update in the background as usual.
2. The usual restart notification appears: "Update available" with an "Update
   and restart" button. The About dialog shows "Restart to update Firefox". When
   the user clicks either one, Firefox restarts but doesn't install the update
   yet, because the status is still `pending-elevate`.
3. About two seconds after startup, Firefox opens the "Software Update" dialog
   ([`updateElevation.xhtml`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/content/updateElevation.xhtml)).
   It says "Update Ready to Install", explains that the update requires
   administrator privileges, and offers a link to download Firefox manually. It
   has three buttons:
   - "Restart Firefox" calls `nsIUpdateManager.elevationOptedIn()`, which
     changes the status from `pending-elevate` to `pending`, and restarts
     Firefox.
   - "Restart Later" closes the dialog. The update stays in `pending-elevate`
     and the dialog appears again at the next startup.
   - "No Thanks" discards the downloaded update and sets
     `app.update.elevate.never` to its version.
4. On the restart after "Restart Firefox", Firefox shows the macOS
   authorization dialog and asks for an administrator's name and password.
5. If the user approves, the update is installed and Firefox starts again on the
   new version.

The dialog isn't shown when Firefox was started silently. Firefox also doesn't
restart on its own to install such an update when the last window is closed
(`RestartOnLastWindowClosed`), because that would show the admin prompt without
any user action.

This flowchart shows the same steps with screenshots. They're from an older version of Firefox, but the dialogs and the order of the steps are the same:

![UI Flowchart](macElevatedUpdateUI.png)

### When the User Cancels the Admin Prompt

If the user cancels the macOS authorization dialog, the updater writes status
`9` (`ELEVATION_CANCELED`) and starts Firefox again. During startup,
`handleUpdateFailure()` in `UpdateService.sys.mjs`:

1. Increments `app.update.elevate.attempts`. If it's now greater than
   `app.update.elevate.maxAttempts`, Firefox shows the "manual" update
   notification, which offers to download the new version from the website.
   Otherwise, it shows the restart notification again.
2. Increments `app.update.cancelations.osx`. If it has reached
   `app.update.cancelations.osx.max`, Firefox discards the downloaded update.
   Otherwise, it sets the status back to `pending-elevate` and sets the update's
   status text to "You don't have the permissions necessary to install this
   update. Please contact your system administrator."

## Installing the Update

### Components

- **Firefox** decides whether to elevate and installs the privileged helper. See
  `ApplyUpdate()` in
  [`nsUpdateDriver.cpp`](https://searchfox.org/firefox-main/source/toolkit/xre/nsUpdateDriver.cpp)
  and `LaunchElevatedUpdate()` in
  [`MacLaunchHelper.mm`](https://searchfox.org/firefox-main/source/toolkit/xre/MacLaunchHelper.mm).
- **The unelevated updater** is `Contents/MacOS/updater.app/Contents/MacOS/org.mozilla.updater`.
- **The privileged helper** is the same updater binary, also copied to
  `Contents/Library/LaunchServices/org.mozilla.updater` in the Firefox bundle
  (see
  [`browser/app/moz.build`](https://searchfox.org/firefox-main/source/browser/app/moz.build)).
  Firefox installs it with `SMJobBless`, which puts it in
  `/Library/PrivilegedHelperTools/org.mozilla.updater` and its launchd plist in
  `/Library/LaunchDaemons/org.mozilla.updater.plist`. It runs as `root`.

`SMJobBless` needs both sides to name each other with code signing
requirements:

- Firefox's `Info.plist` lists `org.mozilla.updater` (and the DMG install helper)
  under `SMPrivilegedExecutables`
  ([`browser/app/macbuild/Contents/Info.plist.in`](https://searchfox.org/firefox-main/source/browser/app/macbuild/Contents/Info.plist.in)).
- The updater's embedded `Info.plist` lists Firefox under `SMAuthorizedClients`
  ([`toolkit/mozapps/update/updater/macbuild/Contents/Info.plist.in`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/updater/macbuild/Contents/Info.plist.in)).
- The updater also embeds
  [`Launchd.plist`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/updater/Launchd.plist)
  in its `__TEXT,__launchd_plist` section. It has the label
  `org.mozilla.updater` and sets `RunAtLoad`, so launchd starts the helper as
  soon as it's installed.

The requirement strings come from
[`build/moz.configure/update-programs.configure`](https://searchfox.org/firefox-main/source/build/moz.configure/update-programs.configure).
By default they require the Mozilla production signing certificate. With
`--enable-mac-elevated-updates-with-generic-certs` they only require the
identifier and an Apple-issued certificate (see [Testing](#testing)).

`SMJobBless` doesn't let the helper receive command line arguments, so the
unelevated updater passes them to the helper over IPC. Today this IPC uses
`NSConnection` (see `launchchild_osx.mm`).

### Sequence

At startup, Firefox finds status `pending` and calls `ApplyUpdate()`. Because
`IsRecursivelyWritable()` fails on the bundle, it calls `LaunchElevatedUpdate()`.

```{mermaid}
%%{init: {"sequence": {"actorMargin": 30, "boxMargin": 6, "noteMargin": 8}, "themeCSS": "line.actor-line { stroke-width: 22px; stroke-opacity: 0.55; } line.actor-line[name=FF], line.actor-line[name=FF2] { stroke: #ffd966; } line.actor-line[name=U] { stroke: #9fe6ea; } line.actor-line[name=H] { stroke: #ff9c9c; } rect.actor[name=FF], rect.actor[name=FF2] { fill: #ffd966; stroke: #b8962e; } rect.actor[name=U] { fill: #dbfeff; stroke: #5fb3b8; } rect.actor[name=H] { fill: #ff9c9c; stroke: #c25b5b; } text.actor tspan { fill: #1a1a1a; }"}}%%
sequenceDiagram
    participant FF as Firefox
    Note over FF: Starts with a pending<br/>update, and the bundle<br/>isn't writable
    create participant U as Unelevated updater
    FF-->>U: Launch the updater, don't wait for it
    Note over U: The bundle isn't writable:<br/>wait for the helper
    Note over FF: AuthorizationCopyRights<br/>(admin prompt),<br/>then SMJobBless
    opt The admin approves the prompt
        create participant H as Privileged helper
        FF-->>H: macOS installs the helper<br/>and launches it as root
    end
    Note over FF: If the prompt was canceled<br/>or SMJobBless failed,<br/>stop the updater.<br/>Then Firefox exits.
    destroy FF
    FF->>U: Stop (AbortElevatedUpdate),<br/>only if canceled or failed
    opt The helper was launched
        H->>U: Get the update arguments
        opt The helper got the arguments
            Note over H: Apply the update,<br/>then give group<br/>"admin" write access
        end
        Note over H: After replying, remove<br/>the helper binary and<br/>its plist, then launchctl<br/>remove ends the helper
        destroy H
        H->>U: Done, or Stop if the helper<br/>didn't get the arguments
    end
    opt The update was stopped
        Note over U: Write status 9<br/>(ELEVATION_CANCELED)
    end
    create participant FF2 as Firefox (relaunched)
    destroy U
    U-->>FF2: Relaunch Firefox.<br/>Then the updater exits.
```

Each colored band is one process, from when it starts to when it exits: Firefox in yellow, the unelevated updater in blue and the privileged helper in red. The Firefox that the updater relaunches at the end is a new process. Dashed arrows start a new process, and solid arrows are messages between processes.

In more detail:

1. Firefox launches the unelevated updater with the usual arguments and doesn't
   wait for it.
2. The updater sees that the bundle isn't writable. It waits for the helper
   and shows an indeterminate progress bar.
3. Firefox asks for the `kSMRightBlessPrivilegedHelper` right with
   `AuthorizationCopyRights()`. This is where macOS shows the admin prompt.
   Then it calls `SMJobBless()` for `org.mozilla.updater`.
4. If either call fails, for example because the user canceled, Firefox calls
   `AbortElevatedUpdate()`, which tells the unelevated updater to stop. Firefox
   exits either way.
5. launchd starts the helper. The helper gets the update arguments from the
   unelevated updater and then installs the update the same way an unelevated
   updater would.
6. When the update has run, the helper sets the group ownership and
   permissions described in [When Elevation Is Needed](#when-elevation-is-needed),
   tells the unelevated updater that it's done, and removes itself:
   `CleanupElevatedMacUpdate()` deletes the helper binary and its launchd plist
   and runs `launchctl remove org.mozilla.updater`, which ends the helper
   process. On some early errors, for example when it can't get its arguments,
   the helper tells the unelevated updater to stop instead, and removes itself
   the same way.
7. When the helper is done, the unelevated updater relaunches Firefox, and the
   status that the helper wrote is processed as usual. When the update was
   stopped, the unelevated updater writes status `9` (`ELEVATION_CANCELED`)
   first.

So every elevated update installs the helper again and asks for an admin
password again.

### Staging and Silent Updates

Firefox doesn't stage updates when elevation is required
(`gCanStageUpdatesSession`), so the whole update is applied at startup. An
elevated update always shows the admin prompt, so Firefox doesn't start it
during a silent restart, and the updater writes
`SILENT_UPDATE_NEEDED_ELEVATION_ERROR` (`105`) if it is asked to update silently
and would need elevation.

## Logs and Debugging

The helper writes its log to `update-elevated.log` in the update's patch
directory (`updates/0`). On the elevated path, the unelevated updater doesn't
write `update.log`. When Firefox processes the result at the next startup, it
moves the log to `updates/last-update-elevated.log`, and an older one to
`updates/backup-update-elevated.log`. To find these files, open `about:support`
and click "Open Folder" next to "Update Folder". See
[Update Binary Logs](Troubleshooting.md#update-binary-logs).

The updater also writes a few early messages to the macOS unified log, with the
subsystem `org.mozilla.updater` and the category `Updater`, for example
"Updater is elevated". Firefox logs `SMJobBless` failures to the default log.
You can read both with the Console app or `log show`.

In the Browser Console with `app.update.log` set to `true`, look for
`getElevationRequired`, `pending-elevate` and `elevationOptedIn` messages. See
[Debugging](Debugging.md) and [Troubleshooting](Troubleshooting.md) for more.

## Testing

Firefox needs to be built with a few extra options to enable the elevated
updater to be tested as it needs to be signed correctly.

By default, the elevated updater will only work if it is signed by the Mozilla
release signing certificate, which most people don't have access to. Follow the
guide in
[Signing Your Build Like Production](../../../../contributing/signing/signing_macos_build.md)
to request and configure your Developer signing certificate.

Once you have a developer certificate add
`ac_add_options --enable-mac-elevated-updates-with-generic-certs` and
`ac_add_options --enable-unverified-updates` to `mozconfig`. This lets the
elevated updater run with the developer certificates instead of the Mozilla
production one, and lets it install unsigned updates from a local update server,
as explained in [Setting Up An Update Server](SettingUpAnUpdateServer.md).

With `--enable-mac-elevated-updates-with-generic-certs`, the privileged helper accepts a client and an install directory signed by any Apple developer certificate rather than Mozilla's. Don't leave such a helper installed on a shared machine, and remove it (from `/Library/PrivilegedHelperTools` and `/Library/LaunchDaemons`) when you are done testing.

macOS needs to ask for permission to install the elevated updater when you try
to update. The authorization step may fail if you don't run Firefox from the
UI or a local terminal. Something like tmux over SSH may cause it to fail.

## Work in Progress

The changes in this section haven't landed yet. Details may change during
review.

### Moving the IPC to `NSXPCConnection`

[Bug 2054404](https://bugzilla.mozilla.org/show_bug.cgi?id=2054404) replaces the
deprecated `NSConnection` IPC between the unelevated updater and the privileged
helper with `NSXPCConnection`. The helper offers a launchd service and the
updater connects to it, and the helper checks that the connecting process is a
signed Mozilla updater. The patch has been reviewed.

### Fewer Admin Prompts for Standard Users

[Bug 1923901](https://bugzilla.mozilla.org/show_bug.cgi?id=1923901) aims to let
standard users keep Firefox up to date without entering an admin password for
every update. The planned shape is:

- The privileged helper stays installed after an update instead of removing
  itself. An administrator then approves it once, and later updates apply
  without a prompt, also for standard users.
- Each Firefox edition (Release, Developer Edition, Nightly) gets its own
  helper, so they can be installed side by side.
- The helper updates itself when it's older than the updater being applied.
- The helper checks from time to time whether its Firefox is still installed,
  and removes itself if it isn't.
- The `.pkg` installer, which already runs as `root`, installs the helper, so a
  Firefox installed from the `.pkg` doesn't need an admin prompt to update.

The helper is still installed with `SMJobBless` for now. This work builds on
bug 2054404.

### Versioned `XUL.framework`

[Bug 2073179](https://bugzilla.mozilla.org/show_bug.cgi?id=2073179) explores
a versioned `XUL.framework` inside the app bundle on macOS, so that installing
an update doesn't break a Firefox instance that's already running, for example
one started by another user. The design isn't final.
