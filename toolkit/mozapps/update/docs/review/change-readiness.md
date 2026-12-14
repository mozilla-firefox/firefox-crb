# Before requesting Install & Update review

Complete these checks before requesting Phabricator review. Apply them when writing a patch as well as when reviewing it. Fix problems found in your own patch, then reread the final diff. For someone else's patch, report supported findings and missing evidence for the author to address.

These requirements cover the install and update paths listed in {doc}`scope`, including Zucchini and release automation. They apply even when Herald has not added a reviewer. The topic checklists explain what to check in the code. Mark an item not applicable only with a concrete reason. Separate readiness for review from readiness to land: identify pending Pine, QA and coordination work before review, then complete it before landing as the selected tier requires.

For documentation-only and test-only changes, state that shipped behavior is unchanged and explain any loss of test coverage. Apply the recovery and telemetry checks to behavior changes. Security fixes use the exception below, including when a topic checklist asks for a test in the same patch.

## Documentation belongs to the same bug

Compare the change with the documented behavior before requesting review. If it changes anything the documentation describes, update that documentation in the same patch or a subsequent patch on the same bug. Identify the documentation patch and its landing order so it isn't forgotten when the code lands. A promise to update unrelated documentation later isn't enough.

Check the affected component docs, {doc}`../Telemetry`, {doc}`../IncidentResponse` and {doc}`../LandingProcess`. Cover new behavior as well as changes to defaults, preferences, policies, command lines, persistent state, failure handling and compatibility. If no documentation changes are needed, explain why the existing description remains accurate.

## Telemetry and monitoring

For every behavior change, identify how an operator will tell whether it works in the field and whether it prevents updates for some users. Read {doc}`telemetry` and look for existing probes before adding another one.

- When telemetry would help detect a failure or assess the change, add or extend it, test it and document it on the same bug. Explain the question it answers, the success or failure it counts, and which population and update attempt it measures. If existing telemetry is sufficient, identify the probes and verify that this path records them.
- Use the test API appropriate to the implementation. Glean tests can read values with `testGetValue()`. Installer telemetry also has NSIS tests. Check recording, error paths and delivery in the relevant ping, including background-task shutdown where applicable.
- Keep collection bounded and privacy appropriate. Complete the required data review. Preserve the meaning of existing metrics and queries, or document how consumers move to the replacement.
- Identify the existing query, dashboard or alert that would show a failure, or write "none, known gap". The planned Install & Update monitoring is not yet deployed. Preserve the new, changed and retired probe names, their pings and the question they answer in the bug for the forthcoming monitoring work. A named monitoring owner or an alert baseline is not required while none exists.
- Once the monitoring project exists, include affected platforms and channels, first version, interpretation, expected baseline, failure signal, collection gaps and the responsible person in its entry or tracked addition. Distinguish a proposed alert from one that is configured and delivering alerts.

A missing ping is not evidence of success. The updater binary doesn't send its own telemetry, and browser-recorded results cannot describe clients that never restart successfully. Identify an additional signal or an explicit detection gap for those clients. See {doc}`../Telemetry` and {doc}`../IncidentResponse`.

## Preserve the ability to recover users

Explain what happens if this change fails on a shipped installation. A backout on mozilla-central doesn't repair files or state already changed on a user's machine.

- Trace whether the affected client can still start, check, download, verify, apply and finish another update. Check complete-update fallback as well as partial updates. Avoid recovery paths that depend on the component that just failed.
- Identify how the proposed incident response reaches the affected versions and installations. A remote pref change needs working code that receives and reads it. An updater or installer may not read browser prefs. For new behavior, identify the controlling pref or other recovery mechanism and check whether it disables that behavior independently. Explain any limitation and test both states where a control exists. Follow the remote-pref requirement for tier 3 in {doc}`../LandingProcess`.
- Check whether a change reduces the reach of an existing response mechanism, loses useful diagnostics, changes update routing, or prevents repair of already downloaded updates. Update {doc}`../IncidentResponse` when its guidance changes.
- Trace compatibility with older source versions, persisted state and helpers. Plan any required watershed with Release Engineering or another Balrog owner before shipping. Balrog changes belong to those owners. Prepare the request and evidence rather than changing production rules yourself.
- Check interrupted writes, disk exhaustion, locked files, retries and leftovers against {doc}`updater-file-operations` and {doc}`update-state`. Recovery must preserve a runnable installation and allow another attempt.
- Keep authentication, signature checks, privilege boundaries and installation isolation intact. Use {doc}`elevation` for the privileged paths and check all callers, account types and package types that use them.

## Preserve macOS bundle signatures throughout the change

Keep the installed application bundle's code signature valid at every stage of installation and update, including interruption, failure and recovery. No install or update change may break it, even temporarily. Keep scratch, draft and backup files outside the installed bundle. Prepare replacement content outside it and use an activation design that preserves the signature, rather than exposing a mixture of old and new signed content. An atomic operation alone is not evidence that the signature remains valid.

Before landing a change that can affect the installed bundle, check it before the change, at each changed stage and after completion. Also check interrupted and failed updates and their recovery. Run:

```sh
codesign --verify --deep --strict "/path/to/Firefox.app"
```

Record the stage, bundle path, result and any unverified cases in the revision's Test Plan draft. For example: "Bundle signature: valid before update, after replacement preparation, after activation and after interrupted-update recovery. Disk-exhaustion recovery unverified." A successful check only after completion does not cover the intermediate stages. Identify existing violations on the affected path and address them before calling the change ready to land.

## Validate the update after the change

Read {doc}`../LandingProcess` and propose the landing tier with its reason. Apply its minimum-tier requirements, including the tier 2 rule for MAR generation in CI. A small diff or a pref does not remove those requirements.

For tier 2 ("Pine first") and tier 3 ("Pine and QA") changes that require a Pine round, record P0 (baseline), P1 (changed build) and P2 (subsequent build), their revisions, and results for both P0 to P1 and P1 to P2. An updater shipped in P1 is tested when it applies the next update. Successful installation of P1 alone is insufficient. Include complete and partial updates, relevant patch formats, staged and non-staged paths, and relevant account and package combinations. Record what was tested and what remains unverified, without claiming a skipped test passed.

Use {doc}`testing` and {doc}`cross-platform` to select checks. Explain persistent effects that a backout cannot reverse and how they are recovered. Before landing, obtain the required QA and release coordination for the selected tier. Agents prepare the evidence and wait for explicit authorization before any push, submission or production change.

Security fixes follow the security process instead of Pine. Keep restricted changes off public testing branches and try. For sec-high and sec-moderate fixes, keep tests in a separate, unstacked revision. They land no sooner than one week after the fix ships in a release, using the latest release date when it ships on several branches. Record the earliest permitted test landing date and draft the corresponding `[reminder-test YYYY-MM-DD]` whiteboard tag for the bug owner. These fixes do not require a same-patch test or a public update round.

## Patch descriptions and Test Plan

Draft this assessment for each Phabricator revision's "Test Plan" field, where reviewers can read it alongside the diff and give feedback. Describe the documentation, telemetry, test and other changes, and any remaining gaps. Keep commit messages short. `moz-phab` regenerates the revision summary from the commit body on resubmission, but preserves an existing Test Plan when no replacement is supplied. Keeping the assessment in Test Plan avoids losing it on the next patch update.

Update the assessment draft when the patch changes. Review agents flag missing or stale assessments and unsupported landing predictions in their draft feedback.

For a stack, describe what each patch changes and link companion patches on the same bug, including separate documentation or telemetry work. Make a landing prediction for each patch. Identify requirements that depend on another patch or on validating the combined stack, rather than treating a stack-wide assessment as evidence for every patch. Keep a separate Test Plan for each revision.

Predict the landing tier using {doc}`../LandingProcess`: tier 0 ("Land anytime"), tier 1 ("Land directly"), tier 2 ("Pine first") or tier 3 ("Pine and QA"). Give the reason, identify the Pine, QA and release coordination work expected, and distinguish completed evidence from planned work. This is the author's assessment for reviewers to confirm or raise, not permission to land. Use the security process instead of a public testing tier for security fixes.

Agents provide the Test Plan text as a local draft for the user to review and place in the revision. Preparing it does not authorize publishing a revision, updating remote fields or posting a comment. For stacks, provide one draft per revision. The `moz-phab` `--test-plan` option accepts only a single commit, so it cannot supply different assessments for an entire stack in one invocation.

For tier 0 changes, use this short form and add any test changes or coverage gaps:

```text
Predicted landing: tier 0, Land anytime. No shipped code changes.
Documentation: changed pages, or why no documentation update is needed.
```

For tiers 1 to 3, use one short item per field below, with links or file names for evidence. Describe both the changes and any gaps in each area. If no change is needed, give the reason. Keep detailed logs and procedures in linked artifacts. Label checks that were not run as unverified, and distinguish tests added from tests actually run.

```text
Scope: behavior changed, affected platforms, install types and callers.
Documentation: changed pages and companion patch, or why no update is needed.
Telemetry: added, changed or existing probes, tests, data review and remaining gaps.
Monitoring: existing query, dashboard or alert, or "none, known gap".
Recovery: reachable response, persistent effects and tested disable behavior.
Tests and validation: coverage added or changed, results, planned checks and unverified cases.
Other changes and gaps: remaining risks, dependencies or coordination not covered above.
Predicted landing: tier and name, reason, completed evidence and outstanding Pine/QA/release work.
```

For example, an updater change might say "Predicted landing: tier 2, Pine first, because this changes the updater binary. P0 to P1 and P1 to P2 validation is pending." A change to how updates work for a whole user group might predict "tier 3, Pine and QA" and identify the required QA sign-off and release coordination. Base the prediction on the patch's actual scope and risks.
