# Landing Install and Update Changes

A broken update can leave people on an old Firefox, and some of them never get back. A broken installer can stop new people from getting Firefox at all. Most of what lands in this code is still small, well understood and well tested, and putting all of it through the same heavy process would slow everyone down without making anyone safer.

So changes are sorted into four tiers. The tier depends on what a change could break and how sure we are that it won't, not on the size of the diff. This applies to everyone, people and AI agents alike.

## Which changes this covers

Anything that changes how Firefox is installed, updated or uninstalled. Today that's mainly:

- `toolkit/mozapps/update/`, `toolkit/components/maintenanceservice/`, `toolkit/components/bitsdownload/`
- `toolkit/mozapps/installer/`, `browser/installer/`, `toolkit/mozapps/defaultagent/`
- `modules/libmar/`, `tools/update-packaging/`
- the macOS and Linux packaging in `python/mozbuild/mozbuild/repackaging/` and `python/mozbuild/mozpack/` (`dmg.py`, `pkg.py`)
- the update parts of `toolkit/xre/` (`nsUpdateDriver.cpp`, `nsUpdateSyncManager.cpp`, `MacLaunchHelper.mm`)

## The tiers

| Tier | What | Where it lands | What it needs |
| --- | --- | --- | --- |
| 0. Land anytime | Changes that can't affect what users run: tests, test harness fixes, docs, comments, intermittent fixes that only touch tests | mozilla-central, any time | Normal review |
| 1. Land directly | Small bug fixes and regression fixes where the cause is understood and the fix is narrow | mozilla-central | Review by a peer from the matching review group, an automated test or a reason in the bug why there can't be one, and the cause written down in the bug |
| 2. Pine first | Speculative fixes, new features, and changes to code that runs while an update or install is applied or with elevated rights | {doc}`Pine <Pine>`, then mozilla-central | Everything in tier 1, plus a Pine round with the results recorded in the bug before landing |
| 3. Pine and QA | Major features, and changes to how updates work for a whole group of users (a platform, an install type, standard users, enterprise setups) | Pine, then mozilla-central on the next train | Everything in tier 2, plus a QA request and QA sign-off, behind a pref that can be turned off remotely |

### Tier 0: land anytime

If a change can't reach a user's machine, it can't break an update. This covers test-only changes, test manifests, docs, comments and code that doesn't ship. It also covers test changes made to fix intermittent failures, as long as no shipped code changes with them.

A test-only change that weakens or turns off an update test lowers our safety net. It still lands anytime, but the reviewer should say in the review why the coverage loss is acceptable, and a bug should track getting it back.

### Tier 1: land directly on mozilla-central

A fix qualifies when all of these are true:

- The cause is understood and written down in the bug, not guessed.
- The fix is narrow: it changes the code path that's broken and nothing around it.
- It doesn't touch the updater binary, the Maintenance Service, the macOS privileged helper, MAR handling or signing, `UpdateService.sys.mjs`, or the installer and uninstaller themselves. Those are tier 2 at least.
- It has an automated test, or the bug explains why it can't.
- Backing it out restores the old behavior completely, with nothing left behind on users' machines (no migrated files, prefs or registry keys).

A regression fix that backs out the patch that caused the regression, and restores the behavior we shipped before it, is usually tier 1 even in high-risk code. A fix that corrects the regressing patch instead of backing it out gets the tier the code it touches would normally get.

### Tier 2: Pine first

Pine builds are signed like Nightly and get real updates through production Balrog on their own channel, so a change can go through complete and partial updates without any Nightly user getting it. A round is three builds: P0 is the base, P1 adds the change, and P2 is the next build after it. That tests the update to the change (P0 to P1) and the update applied by the changed code (P1 to P2), which is where an updater bug actually shows up. {doc}`Pine` explains how to run a round.

Tier 2 covers:

- speculative fixes, where we land something to see whether it helps
- new features, even small ones, and changes behind a pref (the pref doesn't protect the updater that ships alongside them)
- any change to `UpdateService.sys.mjs`, which checks for, downloads and stages updates and handles their result
- changes to code that runs while an update is applied or with elevated rights: the updater binary, the Maintenance Service, the macOS privileged helper, MAR format and signing, `update.status` and the update directory, post-update steps, the background update task
- changes to the installer or uninstaller
- changes to MAR generation in CI, which also need Install & Update review
- anything we can't test automatically

A round takes about two days, mostly because Pine's tasks wait at low priority for shared build machines. A round can carry more than one change, so changes waiting for Pine can share rounds.

The bug records which Pine builds carried the change, which updates were tried (platforms, complete and partial, admin and standard users where relevant), and what was seen.

### Tier 3: Pine and QA

For major features and for changes that alter how updates work for a whole group of users.

- File a Desktop QA request with the feature's technical documentation. QA work rides the next train: the version whose Nightly cycle hasn't started yet.
- QA tests on Pine. The landing waits for QA sign-off and for that train's merge day, so the change ships in the cycle QA tested.
- The change sits behind a pref that can be turned off remotely, and the pref stays off on Release until the change has ridden Nightly and Beta without update regressions.

With two-week releases, tier 3 adds about two to four weeks between "ready" and "landed". That's the main reason to keep it for the changes that need it.

## Picking a tier

Go down the list and stop at the first yes:

1. Is this a major feature, or does it change how updates work for a whole group of users? Tier 3.
2. Is it a feature, a speculative fix, untestable, or does it touch code that runs during an update or install or with elevated rights? Tier 2.
3. Does any shipped code change? Tier 1, if it meets every condition above. Otherwise tier 2.
4. Tier 0.

When in doubt, pick the higher tier. The author predicts a tier in each revision's "Test Plan" field, with a reason and the completed or outstanding Pine, QA and release coordination work. Include the documentation, telemetry, test and gap assessment described in {doc}`review/change-readiness`. Any reviewer can raise the tier. Lowering it needs the reviewer's agreement.

## In every tier

- Complete {doc}`the authoring and review checks <review/change-readiness>` before requesting review.
- Update the matching docs in the same patch or a subsequent patch on the same bug, identifying that patch and its landing order: {doc}`index`, {doc}`Telemetry` for probe changes, {doc}`IncidentResponse` when the change affects how an incident would be detected or handled, and the {doc}`installer docs </browser/installers/index>`.
- Write down in the bug how to undo the change if it breaks updates in the field: a pref flip, a Balrog rule, a backout.

## Security bugs

Security bugs follow the regular security patch landing process, not these tiers. Today that means they land on mozilla-central through sec-approval, never on Pine or any other project branch, because those are public. For sec-high and sec-moderate bugs, the test goes in a separate revision that lands at least a week after the release that ships the fix.

## Emergencies

A fix for an active incident can skip Pine and QA if waiting would hurt more users than the risk of the fix. That needs agreement from a component peer and Release Management, recorded in the bug, and a Pine round afterwards to confirm that the next update still works. {doc}`IncidentResponse` describes how to choose how the fix reaches users.
