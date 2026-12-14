# Installer instructions

Scoped guidance for `browser/installer/`. The global `../../AGENTS.md` still applies.

## Start here
Read the installer docs before non-trivial work.
- `browser/installer/windows/docs/` for the Windows stub and full installers, MSI and MSIX.
- `browser/docs/installers/` for the macOS and Linux packages, and for how all of them fit together.

## Keep the docs current
Check every change against the docs. If it changes documented behavior, update the docs in the same patch or a subsequent patch on the same bug, and identify that patch before requesting review. This includes:
- `browser/installer/windows/docs/` for every new or changed installer option, INI key, registry value or install location.
- `browser/docs/installers/` for changes to the macOS and Linux packages.
- `toolkit/mozapps/update/docs/Telemetry.md` when a probe is added, changed or removed. Test each probe change with the API appropriate to it, including NSIS tests for installer telemetry.
- `toolkit/mozapps/update/docs/IncidentResponse.md` when the change affects how an install or update incident would be noticed or handled.

## Writing and reviewing
- Complete `toolkit/mozapps/update/docs/review/change-readiness.md` and the relevant topic checklists before requesting review. Assess telemetry even when the patch does not yet add a probe, and prepare the handoff for the planned monitoring.
- Fix supported findings in your own patch, reread the final diff, and draft the assessment from `change-readiness.md` for each revision's "Test Plan" field, including changes, gaps and a predicted landing tier with its reason. For another author's patch, report findings and missing evidence without changing their work.

## Landing
- Read `toolkit/mozapps/update/docs/LandingProcess.md` and draft a landing-tier prediction with its reason for each revision's "Test Plan" field. Tier 2 and 3 changes need a round on Pine (`toolkit/mozapps/update/docs/Pine.md`) before they land, and tier 3 changes also need QA.
- Security bugs follow the regular security landing process instead, never Pine or try.
- Never push to Pine or start a Pine nightly without an explicit instruction from the user for that push.
