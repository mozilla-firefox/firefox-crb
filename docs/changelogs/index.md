# Changelog Generation

This document describes how to generate and maintain changelogs for specific paths in the Firefox repository.

## Overview

The changelog generator reads git commit history for a path and updates a `CHANGELOG.md`. It does the following:

- On first run (no file yet), builds history and writes a `last-update-commit` marker
- On later runs, only prepends commits since that marker and leaves existing entries alone so they can be edited by hand
- Only includes commits that have a Differential revision link and subject line starting with `Bug <number>`
- Deduplicates entries by Differential revision ID (including against IDs already in the file)

Requires a git checkout.

## Usage

### Basic Usage

After the relevant path changes have landed on `main`, update your tree and run:

```bash
./mach changelog generate --path toolkit/themes/shared/design-system
```

This scans `last-update-commit..HEAD` for that path, prepends new entries under `## Changes`, and advances the marker.

### Options

- `--path` (required): Path to generate changelog for
- `--output` (optional): Custom output file path (default: `<path>/CHANGELOG.md`)

## Config

Optional per-path settings live in `tools/changelog/config.py` as `PATH_CONFIG`. Top-level keys are changelog paths (the same values passed to `--path`).

- `history_paths`: additional paths included in `git log` for that changelog. Use this when files were renamed or moved into the changelog path and `git log` on the current path alone would miss earlier history.
- `start_date`: `YYYY-MM-DD`. When initially creating `CHANGELOG.md`, include only commits on or after this date. Later runs keep that history; delete the file to rebuild from the configured date.

```python
PATH_CONFIG = {
    "toolkit/content/widgets": {
        "start_date": "2026-03-17",
    },
    "toolkit/themes/shared/design-system": {
        "history_paths": [
            "toolkit/themes/shared/design-tokens-brand.css",
            "toolkit/themes/shared/design-tokens-shared.css",
            "toolkit/themes/shared/design-tokens-system.css",
        ],
    },
}
```

## Output Format

```markdown
<!-- last-update-commit: da7a238b0e8a88c670963a5e7c18419eb7833e98 -->
# Changelog: Example Path

## Changes

### Add a new feature

Commit body is included here when present.

- Bug: [1234](https://bugzilla.mozilla.org/show_bug.cgi?id=1234)
- Revision: [D274000](https://phabricator.services.mozilla.com/D274000)
- Committed on: 2024-11-14

### Fix a regression

- Bug: [5678](https://bugzilla.mozilla.org/show_bug.cgi?id=5678)
- Revision: [D273903](https://phabricator.services.mozilla.com/D273903)
- Committed on: 2024-11-01
```

Each entry includes:

- Cleaned commit subject as the heading (bug prefix and reviewer annotations stripped)
- Full commit body when present, excluding heading markers and legacy trailers (`Reviewers:`, `Reviewed By:`, etc.)
- Bug number link
- Differential Revision link with the commit date

Entries are ordered newest first. New runs prepend under `## Changes`; do not remove or rename that heading.

## Workflow

1. Land path changes via Phabricator/Lando onto `main`
2. Update your local `main` checkout
3. Run the changelog generator:

   ```bash
   ./mach changelog generate --path toolkit/themes/shared/design-system
   ```

4. Edit any new entries by hand if needed
5. Land the `CHANGELOG.md` update as its own follow-up revision

The command requires `HEAD` to be on the remote `main` tracked by your local `main` branch (`branch.main.remote`, e.g. `origin/main`). Feature-branch tips are rejected so `last-update-commit` is never set to a SHA that will be rewritten by Lando.
