# Testing Install and Update Changes on Pine

Pine is a permanent project branch for testing installer and updater changes on real, signed builds with real updates, before they land on mozilla-central ([bug 1845368](https://bugzilla.mozilla.org/show_bug.cgi?id=1845368), [bug 2080306](https://bugzilla.mozilla.org/show_bug.cgi?id=2080306)). {doc}`LandingProcess` says which changes need a Pine round. Push results show up on [Treeherder](https://treeherder.mozilla.org/jobs?repo=pine).

## Rules for AI agents

Read this section before you act on Pine. It says what you may do on your own, what needs the user's go, and how to report.

Your task: help the user test an install or update change on Pine, from preparing the patch to reporting what each update did.

Ask the user first, and wait for an explicit yes for that specific action, before you:

1. Push to Pine, trigger a Pine nightly, or change anything else on Pine. Pine builds are signed with the Nightly keys and served by production Balrog, so treat each push like a release.
2. Bring Pine up to date, or put your change on top of what Pine carries now. Pine is shared, and someone may be testing on it. Before a round, compare Pine with mozilla-central (see [Before you start](#before-you-start)) and tell the user what Pine carries.
3. Run `tools/pine/pine-git-backing-push.sh`. It reads a credential, so ask the user to run it and wait for them to tell you the result.
4. Ask for any Balrog rule change, such as a watershed. Access to Pine doesn't include Balrog's rules, so don't try to change them yourself: tell the user which rule the round needs (see the watershed steps in [Testing an update change](#testing-an-update-change)), and the user coordinates it with Release Engineering or another Balrog owner.

For a security-restricted bug, use the security patch landing process instead of Pine, and tell the user that's why. Pine is public, like try.

Before a round of code from a branch other than mozilla-central (ESR, beta or release), check which tool that branch makes partial updates with, and tell the user. ESR 153 makes them with mbsdiff, not Zucchini (see [ESR patches](#esr-patches)), so a Pine round of ESR 153 code can't test a Zucchini change. Zucchini is about to be switched on for beta and release, so check the branch rather than assuming.

Before you hand a build to a tester, check that it's on archive.mozilla.org and that Balrog offers its update (see [Testing an update change](#testing-an-update-change)).

After each step, report in this format:

```
Push: <push number> <node, 12 characters>, on top of <parent node>
Nightly: <platforms> triggered, decision task <task id>, build ID <build ID>
Balrog: <platform> serves <build ID>, partials from <build IDs>
Next: <the next step, and what it waits for>
```

Leave out the lines that don't apply yet.

## What Pine is

| Setting | Value | Where |
| --- | --- | --- |
| Release branch level | production (level 3) | `taskcluster/config.yml`, `PROJECT_RELEASE_BRANCHES` in `taskcluster/gecko_taskgraph/util/attributes.py` |
| Release type | `nightly-pine` | `PER_PROJECT_PARAMETERS` in `taskcluster/gecko_taskgraph/decision.py` |
| Update channel | `nightly-pine` | `taskcluster/kinds/build/kind.yml` |
| MAR channel ID | `firefox-nightly-pine` (it accepts only Pine MARs) | `taskcluster/kinds/build/kind.yml` |
| Updater certificates | production Nightly certificates | `toolkit/mozapps/update/updater/moz.build` |
| Signing, beetmover, Balrog | Nightly signing, nightly bucket, production Balrog | `taskcluster/gecko_taskgraph/util/scriptworker.py` |
| Tasks on push | default set, without Android, reftests and web-platform tests | `target_tasks_pine` in `taskcluster/gecko_taskgraph/target_tasks.py` |

Things to know:

- Pine builds only accept MARs built for Pine, and Nightly builds don't accept Pine MARs. A Pine build can't be used to test an update to or from a mozilla-central Nightly.
- A push to Pine builds and tests, but it doesn't produce update MARs or submit anything to Balrog. That takes a separate nightly, triggered by hand (see [Building a Pine nightly](#building-a-pine-nightly)).
- Partials need an earlier Pine nightly in Balrog to diff against. The first Pine nightly after a long break only gets a complete MAR.
- `nightly-pine` isn't in the list of prerelease channels in `TelemetryControllerBase.sys.mjs`, so Pine builds don't record extended telemetry.
- Win32 Pine builds don't get a stub installer (`browser/moz.configure`).

## Pine or try

| | Try | Pine |
| --- | --- | --- |
| Signing | dep keys | production Nightly keys |
| Balrog | stage | production, `nightly-pine` channel |
| Real updates to installed builds | no | yes |
| Nightly chains (partials, update checks) | possible with the `nightly-build-tasks` action ([bug 2052329](https://bugzilla.mozilla.org/show_bug.cgi?id=2052329)) | yes |
| Good for | quick checks, test-only changes | QA sign-off on real updates |

Use try for everything that doesn't need a real signed update. Use Pine when QA has to test an installed build updating itself.

## Who can do what

- Push: Pine is an hg repository (`hg.mozilla.org/projects/pine`) that needs level 3 commit access (`access: scm_level_3` in `fxci-config/projects.yml`).
- Copy a commit to git-backing: anyone with level 1 access can read the deploy key that `mach try` uses (granted to `active_scm_level_1` in `fxci-config/grants.d/grants.yml`).
- Start a nightly: ask Stephen Pohl (`spohl`) or Yannis Juglaret (`yjuglaret`), the current contacts for triggering Pine nightlies. Trigger access is limited to the people in the Pine grant in `fxci-config/grants.d/grants.yml` ([bug 2083915](https://bugzilla.mozilla.org/show_bug.cgi?id=2083915)). The grant covers all six Pine nightly targets. To change it, file a bug in Release Engineering :: Firefox-CI Administration and open a pull request against `mozilla-releng/fxci-config`.
- Change Balrog rules: a separate permission, which pushing to Pine or starting a nightly doesn't give. Pine nightlies go to production Balrog, where rule 17785 serves the `nightly-pine` channel (product Firefox, priority 80, mapping `Firefox-pine-nightly-latest`, background rate 100, as [the public rules API](https://aus-api.mozilla.org/api/v1/rules/17785) showed on 2026-10-30). Coordinate every rule change with Release Engineering or another Balrog owner ([Balrog permissions](https://mozilla-balrog.readthedocs.io/en/latest/database.html), [scheduled changes](https://moz-releng-docs.readthedocs.io/en/latest/explanations/balrog/Balrog-and-Scheduled-Changes.html)) instead of assuming you can make it yourself.

## One-time setup

1. An ssh key registered at login.mozilla.com, and `~/.ssh/config` with `User <ldap email>` for `hg.mozilla.org`. `ssh -T hg.mozilla.org` should report your account's privileges.
2. The `taskcluster` CLI, for the git-backing step and for triggering nightlies from the command line.
3. Either Mercurial (`hg`), which is the simpler route, or git-cinnabar on `PATH` (`./mach vcs-setup` installs it).
4. Only for the git route: teach cinnabar which hg changesets match the GitHub commits, so pushes only upload what's new:
   ```
   git -c cinnabar.graft=https://github.com/mozilla-firefox/firefox fetch hg::https://hg.mozilla.org/projects/pine
   ```
   This takes a while.

## Before you start

Pine should match mozilla-central before a round starts, so the patch sits on top of today's code and nothing from an earlier round is mixed in. Check what Pine's tip is:

```
pine=$(curl -sL https://hg.mozilla.org/projects/pine/json-rev/tip | python3 -c 'import json,sys; print(json.load(sys.stdin)["node"])')
mc=$(curl -sL https://hg.mozilla.org/mozilla-central/json-rev/tip | python3 -c 'import json,sys; print(json.load(sys.stdin)["node"])')
curl -sL -o /dev/null -w '%{http_code}\n' https://hg.mozilla.org/mozilla-central/json-rev/$pine
```

- If Pine's tip is mozilla-central's tip, Pine matches mozilla-central.
- If the last command prints `200` but the two differ, Pine's tip is an older mozilla-central changeset: bring Pine up to date.
- If it prints `404`, Pine's tip isn't in mozilla-central, so Pine still carries changes from another round. Find out whose they are and whether that round is finished before you bring Pine up to date. Only add your change on top of someone else's when that's been agreed, for example to test changes for one platform while another platform's round is still running.

## Bring Pine up to date

Push current mozilla-central to Pine. hg.mozilla.org only accepts pushes that add history, and this one only adds:

```
hg clone --noupdate https://hg.mozilla.org/mozilla-central mc-for-pine
cd mc-for-pine
hg push -f -r tip ssh://hg.mozilla.org/projects/pine
```

`hg push` sends only the changesets Pine doesn't have yet, and `-f` allows the new head next to Pine's old one. Pine's builds and nightlies use its latest push, so the old head doesn't matter. When Pine is far behind, expect the clone and the push to take an hour or more. The pushlog and Treeherder only show the push once it has replicated to the read mirrors. `hg identify -r tip ssh://hg.mozilla.org/projects/pine` asks the primary server directly.

Then do the git-backing step below, or nothing on the push will build.

A real reset, which removes Pine's old history, needs Developer Services: file a request as described on [Disposable Project Repositories](https://wiki.mozilla.org/ReleaseEngineering/DisposableProjectRepositories). It's only worth it if the old history gets in the way.

## Copy the commit to git-backing

Pine's tasks don't check out from hg.mozilla.org. When the pushed changeset records the git commit it came from (`git_commit`, which every mozilla-central changeset has), the decision task tells every task to fetch that commit from GitHub's `mozilla-releng/git-backing` (`decision.py` and `transforms/job/common.py`). `mach try` copies commits there before every try push. Nothing does that for Pine, so every task that checks out source fails with:

```
git fetch --depth=1 origin <sha>
fatal: remote error: upload-pack: not our ref <sha>
```

After each push to Pine, and before triggering a nightly, run from a git clone of Firefox that has the commit (the script fetches it from GitHub otherwise):

```
tools/pine/pine-git-backing-push.sh
```

It reads the git commit from Pine's tip, opens a browser tab for a one-hour Taskcluster sign-in, reads the same deploy key `mach try` uses, and pushes the commit to `refs/heads/pine/<sha>` on git-backing. Nothing secret is printed. It stops early if Pine's tip records no git commit or the commit is already there.

Then rerun the tasks that failed at checkout:

```
./mach python --virtualenv try tools/pine/pine_rerun_failed.py --decision-task-id <decision task id> --checkout-failures-only
```

It keeps the failed tasks whose log shows "not our ref" (`--dry-run` shows the list without doing anything), opens a browser tab for a short sign-in that can only trigger the push's in-tree action hook, and calls the "Rerun" action once per task. The decision task id is in the push's "Gecko Decision Task" job on Treeherder. Treeherder's per-job "Rerun" does the same by hand.

A changeset added with `hg import` usually records no git commit, so its tasks check out from hg and don't need this step.

## Pushing a patch

1. Rebase the patch onto current `origin/main`.
2. Push it with git-cinnabar, the same form `mach try` uses:
   ```
   git push hg::ssh://hg.mozilla.org/projects/pine +<commit>:refs/heads/branches/default/tip
   ```
   Or with Mercurial: export the patch (`git format-patch -1 <commit> -o /tmp/pine-patch`), apply it in a clone that's on Pine's tip (`hg import /tmp/pine-patch/*.patch`), and push (`hg push -r . ssh://hg.mozilla.org/projects/pine`, with `-f` if hg says it would create a new head).
   In a clone without a working copy, `hg import --bypass` applies the patch onto the working copy's parent, not onto the tip. Run `hg debugsetparents <Pine's tip>` first, or the import lands on an older push and `hg push` refuses the new head. An empty commit (for P0 or P2) works the same way: `hg debugsetparents <tip>`, then `hg commit --config ui.allowemptycommit=True -m "No bug: build P2"`.
   Before pushing, compare every changed file between what you're about to push and the reviewed branch, for example `hg cat -r tip <file>` against `git show <branch>:<file>`.
3. Run the git-backing step above, unless the pushed changeset records no git commit.
4. Watch the push on Treeherder. If `hg push` drops the connection, check whether Pine's tip moved (`hg identify -r tip ssh://hg.mozilla.org/projects/pine`) before pushing again.

## Reading the results

Most failures on a Pine push aren't caused by Pine. They're the same failures mozilla-central has on that commit, or known intermittents. Compare first:

```
tools/pine/pine_compare_failures.py [hg node]
```

It sorts each failed Pine task into "also failed on mozilla-central", "passed on mozilla-central" or "not run on mozilla-central", with the first error line of its log. It's read-only and needs no sign-in. For a patch that only exists on Pine, pass the parent's hg node to see the baseline, and treat any new failure in an update, installer or build task as a real problem until shown otherwise.

To check a round without downloading anything, read the archive directory listings, which show every published file, and the nightly's task group (`https://firefox-ci-tc.services.mozilla.com/api/queue/v1/task-group/<decision task id>/list`, paged with `continuationToken`) for its state counts and failed tasks.

What actually blocks testing on Pine: the shippable builds, their signing and notarization, and the nightly's update tasks. Test failures matter only in update and installer code or in code the patch touches.

## Building a Pine nightly

A push alone doesn't make a nightly. Pine's cron targets in `fxci-config/projects.yml` create one Taskcluster hook per target, with no schedule, that runs that `.cron.yml` job on Pine's latest push.

Ask Stephen Pohl (`spohl`) or Yannis Juglaret (`yjuglaret`) to trigger the nightly. Include the bug or revision, Pine push number and revision, required platforms or target names, and whether this is P0, P1, P2 or a respin. State whether the git-backing step is complete and whether any earlier build is being replaced. Trigger access does not follow from level 3 push access. Agents need the user's explicit authorization for the specific trigger before running it.

For example: "Please trigger P1 for bug <number>, Pine push <number>, revision <node>, target nightly-desktop-osx. Git-backing is complete. Keep P0 <build ID> for the update test."

If you have Pine trigger access, use the steps below. Agents still need the user's explicit authorization for the specific trigger. Complete the git-backing step for Pine's tip first to avoid checkout failures caused by a missing git revision.

1. Sign in to https://firefox-ci-tc.services.mozilla.com.
2. Open the hook for the platform you need, for example `project-releng/cron-task-projects-pine/nightly-desktop-osx`. The other targets are `nightly-desktop`, `nightly-desktop-linux`, `nightly-desktop-win32`, `nightly-desktop-win64` and `nightly-desktop-win64-aarch64`.
3. Click "Trigger Hook" and submit an empty payload (`{}`). Or from the command line:
   ```
   tools/pine/pine-trigger-nightly.sh nightly-desktop-osx
   ```
   The script takes several targets at once, with one sign-in: `tools/pine/pine-trigger-nightly.sh nightly-desktop-osx nightly-desktop-win64`.
4. The build lands on archive.mozilla.org under `pub/firefox/nightly/<year>/<month>/<timestamp>-pine/` with the installer and a complete MAR.

A Pine nightly builds the tip at the moment its decision task runs, so push the next commit only after every nightly decision task on the current tip has finished. The nightly reuses the push's own shippable builds, so its tasks stay "unscheduled" until the push's builds, signing and repackaging are done. That's normal. In October 2026 a round took about 2.5 hours from trigger to Balrog for Windows and about 3 hours for macOS, where notarization comes last.

The build ID comes from the push, not from the trigger: the cron decision task runs with the push date, and `decision.py` uses that date for `moz_build_date`. So triggering twice on the same push gives the same build ID twice, and Firefox won't update between builds with the same version and build ID (`updateIsAtLeastAsOldAs` in `UpdateService.sys.mjs`). Every nightly you need has to come from its own push.

## Localized builds

A Pine nightly includes the localized repacks (`shippable-l10n-*` tasks), with no separate trigger.

- en-US goes to the build's directory, `.../<timestamp>-pine/`. Every other locale goes to the sibling directory with `-l10n` appended, `.../<timestamp>-pine-l10n/`, once its repacks are done.
- A plain Pine nightly has no stub installers. A round that needs them requires a Pine-only change in `browser/moz.configure` (`requires_stub_installer`) and in `taskcluster/kinds/build/windows.yml` (`stub-installer` for the `nightly-pine` release type), as in the Pine setup for bug 2084050. These stubs come from the win32 build, so the round needs the `nightly-desktop-win32` nightly even when testing win64. They are named `Firefox Installer.<locale>.exe`, without "stub" in the name. The en-US one is in the build's directory, the others in `-l10n`.
- Each locale also gets `installer.exe` and `installer.msi`, and there are multi-locale `.msi` and `.msix` packages.
- To build Pine's Windows repacks from a different l10n source while macOS and Linux keep their normal inputs, use a Pine-only changesets file selected through `locales-file` keyed by project and build platform, plus a Windows-only mozharness `git_repository` override.
- Every file the task graph reads, such as a new locale map, also has to be listed in `build/sparse-profiles/taskgraph`. Decision tasks check out with that sparse profile, so a missing entry fails the decision task with `FileNotFoundError`. A local `mach taskgraph` run on a full checkout doesn't catch it.
- A stub enabled by a Pine-only change uses its built-in download URL unless `partner.ini` overrides it. `GetDownloadURL` in `stub.nsh` reads the `[DownloadURL]` keys `X86`, `AMD64` and `AArch64`. Using those overrides to point a stub at Pine's full installers has not been tested.
- If a repack task fails, for example on a broken worker cache, the locales in that chunk are missing and their signing and upload tasks stay "unscheduled". Rerun the failed task with the in-tree `rerun` action from the nightly's decision task. The tasks that depend on it then run, and the missing locales appear.

## Testing an update change

1. Push current main without the patch and trigger a nightly: build P0.
2. Push main with the patch and trigger a nightly: build P1. Wait until P0's cron decision task has finished before pushing, so P0's graph can't pick up the patch. For P1 to get a partial from P0, trigger P1's nightly only after P0 is in Balrog: the partials come from the Balrog history read when the nightly decision task runs (`populate_release_history` in `decision.py`).
3. Push a new changeset on top of the patch and trigger a nightly: build P2. A second trigger on P1's push won't do, because it gets P1's build ID. Either push an empty commit on top of the patch (`hg commit --config ui.allowemptycommit=True -m "No bug: build P2"`, then `hg push`), or rebase the patch onto newer mozilla-central and push that. Don't push a newer mozilla-central tip on its own: it becomes a new head without the patch, and since Pine builds its latest push, P2 would silently lose the change.
4. Test two updates, each one on its own: the old updater installing the change, and the changed updater applying the next update. Balrog offers each build the newest Pine nightly, so once P2 is served, P0 is offered P2 directly. The first scenario then becomes P0 to P2, which still has the old updater install the change because P2 contains it. The second is P1 to P2. If you need exactly P0 to P1, test it before P2's nightly is triggered.

Check each step before testing starts by asking Balrog what an older build would get. For Windows, ask for `WINNT_x86_64-msvc`: Balrog's release API answers `null` for the alias `WINNT_x86_64-msvc-x64`. For example:

```
https://aus5.mozilla.org/update/6/Firefox/<version>/<older build ID>/Darwin_aarch64-gcc3/en-US/nightly-pine/default/default/default/update.xml
```

### When older builds can't apply the new MAR: a watershed

If the patch changes what the updater can apply, for example a new decoder, then a MAR built after it may not apply on builds from before it. Balrog offers every Pine build the newest Pine nightly, so those builds have to be routed through P1 before an incompatible MAR is published. Set this up with Release Engineering or another Balrog owner before P2's nightly is triggered:

1. P1 contains the new code, turned on, while its own MAR is still one the old updater can apply.
2. Ask for rules above priority 80, limited to product Firefox, channel `nightly-pine` and the platform being tested: P0's exact build ID mapped to P1's dated release, and P1's exact build ID mapped to P2's dated release. Use the dated releases, never `Firefox-pine-nightly-latest`, so a later nightly can't change what the round tests. Balrog can also match a range, such as build IDs below P1's ([how rules match](https://mozilla-balrog.readthedocs.io/en/latest/database.html)), but that reaches every older Pine build, so review its scope first.
3. Before testing, check what P0 and P1 are offered, both for a background check and for a manual one (`force=1`, which bypasses the background rate). Then test both updates: P0 to P1, and P1 to P2.
4. Remove the rules only once old test clients can't be offered an incompatible MAR anymore. While the latest Pine nightly is one that old builds can't apply, removing the rules sends it to them.

## After testing: reset Pine

When a round is finished, bring Pine back to current mozilla-central, as described in [Bring Pine up to date](#bring-pine-up-to-date), so the next round starts clean. Pine builds its latest push, so this leaves the tested changes in Pine's history but out of every later build. Then run the git-backing step for the new tip. Record in the bug that the round is finished and Pine was reset.

## ESR patches

Pine builds whatever is pushed to it, so ESR code gives ESR builds. esr140 and esr153 carry the same Pine configuration as mozilla-central. esr115 doesn't: it predates the `nightly-pine` channel and the production certificates, so Pine can't test updates for 115.

A Pine build of ESR code has the ESR version, code and behavior, but the update channel `nightly-pine`, the MAR channel ID `firefox-nightly-pine` and Nightly signing. So Pine can test that the patched ESR code builds and passes tests on shippable builds, and updates between Pine builds of ESR code. It can't test a real ESR install updating to the patched build, or anything that depends on the update channel being `esr`, such as ESR Balrog rules and watersheds.

ESR 153 makes partial updates with mbsdiff (the `partials` kind), not Zucchini. [Bug 2072956](https://bugzilla.mozilla.org/show_bug.cgi?id=2072956) switched esr153 back to mbsdiff, and `ZUCCHINI_PARTIALS_PROJECTS` in `taskcluster/gecko_taskgraph/transforms/zucchini_partial_rollout.py` lists only `mozilla-central`. So the partials of a Pine round of ESR 153 code come from mbsdiff, and the round can't test Zucchini or `make_incremental_zucchini.py`. Zucchini is about to be switched on for beta and release, and a later ESR branch may use it once it rides the trains ([bug 2073519](https://bugzilla.mozilla.org/show_bug.cgi?id=2073519)). So check that file on the branch you're testing before each round of code that isn't from mozilla-central.

To get ESR code onto Pine, force-push the ESR head (`hg push -f`), which adds a second head next to mozilla-central's.

For the ESR channel itself, use a staging release on try: from the ESR branch, run `./mach try release --version <x.y.zesr>`, then start a release for that push from the staging instance of Ship It (https://shipit.staging.mozilla-releng.net/). Those builds carry the ESR channel and MAR ID, and release promotion runs the update checks against earlier ESR versions, with dep signing and staging Balrog.
