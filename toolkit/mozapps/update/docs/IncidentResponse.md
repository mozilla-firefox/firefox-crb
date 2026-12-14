# Incident Response

This page is for anyone who has to decide how to respond when installing or updating Firefox goes wrong for many users at once. It lists the signals that point to an install or update incident, the mechanisms Mozilla can use to respond, what each of them can and can't reach, and the gaps where none of them helps.

It doesn't replace the release process. Release management decides about releases, rollouts and dot releases, see the {doc}`pocket guide to shipping Firefox </contributing/pocket-guide-shipping-firefox>`. For diagnosing a single client, see [Troubleshooting](Troubleshooting.md) and [Debugging](Debugging.md).

When code changes how an incident would be detected or handled (a new update path, a new pref or policy, a change to the background update task or to system add-on updates), update this page in the same patch.

## Recognizing an incident

An install or update incident usually shows up as one of these:

- A version that is being rolled out causes crashes, data loss or broken features.
- Clients stop checking for updates or stop downloading them.
- Updates download but fail to apply, roll back, or stay pending.
- Firefox crashes at startup after an update.
- Add-ons, Remote Settings data or system add-ons stop verifying because a signing certificate expired. [Bug 1548973](https://bugzilla.mozilla.org/show_bug.cgi?id=1548973) (2019) and [bug 1954818](https://bugzilla.mozilla.org/show_bug.cgi?id=1954818) (2025) are examples.
- Users on an operating system that a new version no longer supports.
- New installs fail, while existing installs keep working.

The update telemetry is described in [Update Telemetry](Telemetry.md). The metrics that most directly show an update problem are:

- `update.check_code_*`: the result of each update check.
- `update.download_code_*` and, on Windows, `update.bits_result_*`: the result of each download.
- `update.state_code_*` and `update.status_error_code_*`: the updater's result, read on the next startup.
- The `background-update` ping, sent by the Windows background update task each time it runs.

The updater binary sends no telemetry of its own. An update that leaves Firefox unable to start is not visible in these metrics, so crash reports and user reports are the main signals for that case. User reports usually arrive in Bugzilla under "Toolkit :: Application Update" or "Firefox :: Installer".

## Questions to answer first

Most of the mechanisms below depend on the answers to these four questions. Each mechanism says which ones it needs.

1. Does Firefox start and keep running on the affected clients? Everything that runs inside Firefox (system add-ons, Nimbus, Remote Settings, in-product messages) needs this.
2. Can the affected clients still check for, download and apply updates? Balrog changes only reach users through the in-app updater, and so do dot releases outside the store and package channels.
3. Do add-on and Remote Settings signatures still verify on the affected versions?
4. Can the problem be turned off or worked around with a pref?

Also find out which kinds of installations are affected. Many builds don't use the in-app updater at all: the MSIX packages, Snap, Flatpak, Mozilla's `.deb` package, and most packages built by Linux distributions. See [How Packaged Builds Update](PackagedBuilds.md). Enterprise policies can also turn updates off, see [Clients with update policies](#clients-with-update-policies).

## Response mechanisms

Times below are the client-side delays that the code sets. They don't include the time needed to prepare, review and sign off a change.

### Balrog rules: throttle, stop or redirect updates

[Balrog](https://mozilla-balrog.readthedocs.io/en/latest/) is the update server. See {doc}`Mozilla Update Infrastructure </update-infrastructure/index>` and {doc}`Balrog in Release Promotion </taskcluster/balrog>`. Balrog's [rules](https://mozilla-balrog.readthedocs.io/en/latest/database.html) decide which release each update request gets, by product, version, channel, operating system and other fields.

What it can do:

- Throttle a rollout. A rule's `backgroundRate` is the percentage of background update requests served the new release (`mapping`). The other requests get the `fallbackMapping` release, or no update if the rule has none. New releases normally start at 25% of release users and go to 100% two days later (see the release schedule in the {doc}`pocket guide </contributing/pocket-guide-shipping-firefox>`). Throttling to 0% stops automatic updates to the release.
- Stop updates to a bad release completely, by changing the rule to point at a different release. Balrog also has an emergency shutoff for a product and channel (`updates_are_disabled()` in Balrog's [`AUS.py`](https://github.com/mozilla-releng/balrog/blob/main/src/auslib/AUS.py)). When it's on, no update is served.
- Serve a different build to a version, channel or operating system range, for example to route clients through a watershed or to move them to ESR (see below).

What it can't do:

- A throttle doesn't stop users who check for updates themselves. When the user starts a check from the update UI, Firefox adds `force=1` to the update URL (`getUpdateURL()` in [`UpdateService.sys.mjs`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/UpdateService.sys.mjs)), and Balrog then ignores `backgroundRate`. See [Force Parameter](Concepts.md#force-parameter).
- A rule change doesn't remove an update that a client has already downloaded. That update is applied at the next restart. Only new checks get the new answer.
- It only reaches installations that use the in-app updater: the Windows installer builds, macOS, the Linux tarball and Mozilla's `.rpm` package (see [How Packaged Builds Update](PackagedBuilds.md)). It doesn't reach installations where an enterprise policy turned updates off.

How long it takes: shipping changes on the beta, ESR and release channels need signoff by several people in Balrog (see {doc}`Balrog in Release Promotion </taskcluster/balrog>` and bug 1954957 comment 0). A running Firefox on the release or beta channel checks for updates every 6 hours (`app.update.interval` in `browser/branding/official/pref/firefox-branding.js`). The Windows background update task checks every 7 hours when Firefox isn't running (`app.update.background.interval` in `browser/app/profile/firefox.js`).

### Watersheds

A watershed is a release that older versions have to update to first, before they can update to the latest version. It's needed when the latest version can't be applied directly, for example because the update format, the signing keys or the data in the update URL changed. The current list is in {doc}`Mozilla Update Infrastructure </update-infrastructure/index>`.

A watershed is set up with Balrog rules, so it has the same reach and limits as any Balrog change. If a patch changes something that older updaters or older update URLs can't handle, the watershed needs to be planned before that version ships, not during an incident.

### Moving users to ESR, or marking them unsupported

When a new version drops support for an operating system, a Balrog rule can match on `osVersion` and keep those users on their last supported release. Recent desupports moved users to the ESR channel instead, giving them another year of updates. The past desupports are listed in {doc}`Mozilla Update Infrastructure </update-infrastructure/index>`, for example [bug 1594270](https://bugzilla.mozilla.org/show_bug.cgi?id=1594270) (Windows 7, 8 and 8.1 moved to ESR 115) and [bug 1836375](https://bugzilla.mozilla.org/show_bug.cgi?id=1836375) (macOS 10.12 to 10.14).

Balrog can also return an update marked `unsupported`. Firefox then doesn't download anything. It records `CHK_UNSUPPORTED`, shows an update notification, and the About dialog shows "You can not perform further updates on this system" with a link to the update's details URL (`_selectAndInstallUpdate()` in `UpdateService.sys.mjs`, `UpdateListener.sys.mjs`, `aboutDialog-appUpdater.js`).

### Dot release

A dot release is a new build of the current version with a fix. It goes through the normal {doc}`release promotion </taskcluster/release-promotion>` phases (build, promote, push, ship) and then out through each platform's usual channel. A rapid dot release for a security or critical stability fix is called a chemspill. There is also a planned dot release one week after each major release. Release management decides when a dot release is needed.

What it can do: fix anything that a code change can fix, on every platform. The ship phase also pushes the release to the Microsoft Store (`taskcluster/kinds/release-msix-push/kind.yml`) and Flathub (`taskcluster/kinds/release-flatpak-push/kind.yml`), imports the Linux packages into Mozilla's APT repository (`taskcluster/kinds/beetmover-apt/kind.yml`), and updates the download links (`taskcluster/kinds/release-bouncer-aliases/kind.yml`).

What it can't do: reach clients that can't apply updates. On the store and package channels, the store or package manager adds its own delay. For example, the release-channel MSIX push uses the `Manual` publish mode, while beta uses `Immediate`. The self-hosted MSIX package has no update path at all yet ([bug 2056430](https://bugzilla.mozilla.org/show_bug.cgi?id=2056430)).

How long it takes: a full build, signing and release cycle, plus the rollout through Balrog described above.

### System add-on update

A system add-on update is a signed add-on that Balrog serves to exact version and channel ranges. It's installed by the Add-ons Manager, not by the application updater. So it can reach users whose updater is broken, as long as Firefox runs. See {doc}`System Add-ons </toolkit/mozapps/extensions/addon-manager/SystemAddons>`. That page is partly out of date ([bug 1948905](https://bugzilla.mozilla.org/show_bug.cgi?id=1948905)).

What it can do: run code in the affected versions, change prefs, or add data, at a percentage rollout that can be raised or rolled back. In 2025, when add-ons signed before 2018 were disabled ([bug 1954818](https://bugzilla.mozilla.org/show_bug.cgi?id=1954818)), a system add-on added the missing intermediate certificate for release 128 to 136 and older ESR versions ([bug 1954957](https://bugzilla.mozilla.org/show_bug.cgi?id=1954957)). In 2014, an add-on hotfix offered users on unsupported versions a full installer, because their updater was likely broken ([bug 928173](https://bugzilla.mozilla.org/show_bug.cgi?id=928173)).

What it can't do:

- It needs Firefox to start and run the add-on update check, and the add-on has to be signed with the system add-on certificate.
- It's turned off by the `DisableSystemAddonUpdate` policy and by `extensions.systemAddon.update.enabled` (`systemUpdateEnabled()` in [`AddonManager.sys.mjs`](https://searchfox.org/firefox-main/source/toolkit/mozapps/extensions/AddonManager.sys.mjs)).
- System add-on updates are removed when the Firefox version changes. A system add-on fixes the versions it targets. The permanent fix still has to ship in a release.

How long it takes: requests are filed in "Firefox :: System Add-ons: Off-train Deployment". The request template in bug 1954957 asks for at least a week's notice outside emergencies, and two signoffs for beta, ESR and release. In that bug, the add-on was rolling out to 25% two days after the request and went to 100% three days later. Firefox checks for system add-on updates with the add-on update check, once a day by default (`extensions.update.interval`).

### Nimbus pref changes

Nimbus can set prefs on clients without a Firefox update, either through a feature's variables (`setPref` or `fallbackPref` in [`FeatureManifest.yaml`](https://searchfox.org/firefox-main/source/toolkit/components/nimbus/FeatureManifest.yaml)) or through the `prefFlips` feature, which can set arbitrary prefs and is controlled by release management. See the {doc}`Nimbus documentation </toolkit/components/nimbus/docs/index>`.

What it can do: turn off or change a feature that is behind a pref. The update-related Nimbus features are `backgroundUpdate`, `backgroundUpdateCheckPolicy` and `backgroundUpdateAutomaticRestart` (the last two apply to the background update task) and `updatePrompt`.

What it can't do:

- It only helps when the problem can be fixed with a pref in the affected versions. `prefFlips` was added in Firefox 129 ([bug 1896718](https://bugzilla.mozilla.org/show_bug.cgi?id=1896718)).
- It needs Firefox to run and Remote Settings to sync, since Nimbus recipes come from the `nimbus-desktop-experiments` Remote Settings collection.
- Rollouts are skipped when `nimbus.rollouts.enabled` is false or the `DisableRemoteImprovements` policy is set. Experiments also need studies and telemetry to be turned on (`ExperimentAPI.sys.mjs`). So a rollout reaches more users than an experiment.

How long it takes: the same as Remote Settings, below.

### Remote Settings data

{doc}`Remote Settings </services/settings/index>` distributes data that Firefox already knows how to use: blocklists, certificate intermediates, in-product messages, Nimbus recipes and other collections.

What it can do: change the data in a collection that already exists for the thing that broke.

What it can't do: add a new kind of data, or reach clients whose content signature checks fail. If verification fails, the sync fails and can leave the local data empty (see the synchronization process on that page).

How long it takes: syncs are triggered by push notifications and by a timer every 24 hours (`services.settings.poll_interval`).

### In-product messages

The {doc}`Messaging System </browser/components/asrouter/docs/index>` can show affected users a message, for example asking them to download Firefox again. Messages are delivered through Remote Settings and Nimbus, so the same requirements apply. A message tells users what to do. It doesn't fix anything.

### The Windows background update task

The [background update task](BackgroundUpdates.md) runs Firefox in a headless mode on a schedule when Firefox isn't running, and checks for, downloads and stages updates. It runs only on Windows (`UNSUPPORTED_OS` in [`BackgroundUpdate.sys.mjs`](https://searchfox.org/firefox-main/source/toolkit/mozapps/update/BackgroundUpdate.sys.mjs)). Nothing has to be done to use it: it picks up Balrog changes at its next run, every 7 hours by default. It doesn't run when a language pack is installed (`LANGPACK_INSTALLED`), and has other conditions listed in `BackgroundUpdate.REASON`.

Whether it can deliver a fix to an installation where the browser crashes at startup hasn't been verified.

### Store and package channels

The Microsoft Store, Snap, Flathub, Mozilla's APT and RPM repositories, and Linux distributions update their packages themselves. A fixed package on those channels reaches users even when Firefox can't start, because the store or package manager installs it. Mozilla publishes to the Microsoft Store, Flathub and its APT repository as part of the release. Linux distributions build and ship their own packages on their own schedule. See [How Packaged Builds Update](PackagedBuilds.md), {doc}`MSIX </browser/installer/windows/installer/MSIX>`, {doc}`Snap </build/buildsystem/snap>` and {doc}`Flatpak </build/buildsystem/flatpak>`.

### Asking users and administrators to act

When nothing else reaches users, support articles and announcements can ask them to download and install the current version over their existing installation. This only reaches users who look for help.

Administrators who set `DisableAppUpdate`, `AppUpdatePin`, `ManualAppUpdateOnly`, `DisableSystemAddonUpdate` or `DisableRemoteImprovements` control those mechanisms themselves (see [Disabling Automatic Update](HowToDisable.md) and the {doc}`enterprise policies documentation </browser/components/enterprisepolicies/docs/index>`). They have to be told.

## Decision guide

| Situation | First response | Also consider |
| --- | --- | --- |
| A release being rolled out is bad | Throttle or stop it in Balrog | A Nimbus pref change if a pref turns the problem off, then a dot release |
| A feature is broken in a shipped version | A Nimbus pref change if a pref exists | A dot release, a system add-on update for versions that won't get the release soon, a Remote Settings change if a collection covers it |
| Clients stopped checking for or downloading updates | A system add-on update or a Nimbus pref change, if Firefox runs | In-product message, asking users to reinstall |
| Updates download but fail to apply | A system add-on update, if Firefox runs | In-product message, asking users to reinstall |
| Firefox crashes at startup after an update | A fixed package on the store and package channels | The Windows background update task (not verified for this case), asking users to reinstall |
| A signing certificate expired | A system add-on update, if its own signature still verifies (as in bug 1954957) | A dot release, asking users to reinstall |
| Users on an operating system that is no longer supported | Move them to ESR or mark the update `unsupported` in Balrog | In-product message |
| New installs fail | A fixed installer through a dot release | |
| Urgent security fix | A chemspill dot release | A Nimbus pref change or a system add-on update to protect users until it ships |

Whatever the first response is, check the packaged builds and the clients with update policies separately. Balrog changes don't reach them.

## Known gaps

These are situations where the mechanisms above don't help, or help only some users.

### Updater and signatures broken at the same time

System add-on updates, Nimbus and Remote Settings need valid signatures. Balrog changes and dot releases need a working updater. If both are broken, only a manual reinstall is left on the Windows installer builds, macOS and the Linux tarball.

### Installations that crash at startup

Everything that runs inside Firefox needs Firefox to start. An installation that crashes before it checks for updates can only be fixed by a store or package manager, by the user reinstalling, or, on Windows, possibly by the background update task. The update telemetry doesn't show these clients (see [Update Telemetry](Telemetry.md)).

### Background updates skip installations with a language pack

The Windows background update task doesn't run when any language pack add-on is installed and `app.update.langpack.enabled` is true, the default (`LANGPACK_INSTALLED` in `BackgroundUpdate.sys.mjs`). These users only get updates while Firefox is running. Localized builds aren't affected, only installations where a language pack add-on was added.

### Self-hosted MSIX installations don't update

The MSIX package from archive.mozilla.org has the in-app updater turned off and no other update path yet ([bug 2056430](https://bugzilla.mozilla.org/show_bug.cgi?id=2056430)). A dot release doesn't reach these installations.

### Clients with update policies

`DisableAppUpdate`, `AppUpdatePin`, `ManualAppUpdateOnly`, `DisableSystemAddonUpdate` and `DisableRemoteImprovements` turn off the automatic responses. The only response is to reach the administrators.
