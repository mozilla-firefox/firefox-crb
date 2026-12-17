# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import sys
from types import SimpleNamespace

import mozunit
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import generate_changelog as changelog
from generate_changelog import (
    GitRepoReader,
    drop_existing_diff_revs,
    filter_commits,
    format_changelog_entry,
    parse_commit_message,
    prepend_entries,
    read_last_update_commit,
    sanitize_body,
    set_last_update_commit,
)

DIFF_REV = "Differential Revision: https://phabricator.services.mozilla.com/D12345"
SHA = "da7a238b0e8a88c670963a5e7c18419eb7833e98"
SHA2 = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"


def _commit(subject, body="", hash="abcdef123456", date="2024-01-01"):
    return {
        "hash": hash,
        "date": date,
        "subject": subject,
        "body": body,
    }


def _heading(message):
    return message.split("\n", 1)[0]


@pytest.mark.parametrize(
    "subject,expected",
    [
        ("Bug 1234 - Add a feature r=reviewer", "Add a feature"),
        ("Bug 1234: Add a feature r=#group", "Add a feature"),
        ("Bug 1234 — Add a feature", "Add a feature"),
        ("Bug 1234 – Add a feature", "Add a feature"),
        ("Bug 1234. Add a feature", "Add a feature"),
        ("Bug 1234, Add a feature", "Add a feature"),
        ("Bug 1234 part 1: Add a feature", "Add a feature"),
        ("Bug 1234 Part 1 - Add a feature", "Add a feature"),
        ("Bug 1234 p1. Add a feature", "Add a feature"),
        ("Bug 1234, 5678 - Add a feature", "Add a feature"),
        ("Bug 1234, bug 5678 - Add a feature", "Add a feature"),
        ("Bug 1234 Add a feature", "Add a feature"),
        (
            "Bug 1234 - Bug 1234 - Add a feature r=reviewer",
            "Add a feature",
        ),
        ("Bug 1234 - Add a feature r?reviewer", "Add a feature"),
        ("Bug 1234 - height.r=reviewer", "height"),
        ("Bug 1234 - fix items;r=reviewer", "fix items"),
        ("Bug 1234 - set dir=ltr something r=reviewer", "set dir=ltr something"),
        ("Bug 1234. r=reviewer", "Bug 1234"),
        ("Bug 1234, r=reviewer", "Bug 1234"),
    ],
)
def test_parse_strips_bug_prefix_and_reviewers(subject, expected):
    parsed = parse_commit_message(_commit(subject, DIFF_REV))
    assert _heading(parsed["message"]) == expected
    assert parsed["bug_id"] == "1234"
    assert parsed["diff_rev_id"] == "12345"


def test_parse_keeps_sanitized_body():
    body = f"Body prose.\n\nReviewers: reviewer\n{DIFF_REV}"
    parsed = parse_commit_message(_commit("Bug 99 - Subject r=reviewer", body))
    assert parsed["message"] == "Subject\nBody prose."


def test_filter_requires_bug_prefix_and_diff_rev():
    keep = parse_commit_message(_commit("Bug 1 - keep me", DIFF_REV))
    no_bug = parse_commit_message(
        _commit(
            "No bug prefix",
            "Differential Revision: https://phabricator.services.mozilla.com/D2",
        )
    )
    no_rev = parse_commit_message(_commit("Bug 3 - no rev", "Just a body."))
    assert [p["diff_rev_id"] for p in filter_commits([keep, no_bug, no_rev])] == [
        "12345"
    ]


def test_filter_dedupes_by_diff_rev_id():
    first = parse_commit_message(_commit("Bug 1 - first", DIFF_REV, hash="aaa"))
    second = parse_commit_message(_commit("Bug 1 - second", DIFF_REV, hash="bbb"))
    other = parse_commit_message(
        _commit(
            "Bug 2 - other",
            "Differential Revision: https://phabricator.services.mozilla.com/D999",
            hash="ccc",
        )
    )
    filtered = filter_commits([first, second, other])
    assert [p["hash"] for p in filtered] == ["aaa", "ccc"]


def test_format_changelog_entry_with_body():
    parsed = parse_commit_message(
        _commit("Bug 1234 - Add a feature r=reviewer", f"Details here.\n\n{DIFF_REV}")
    )
    entry = format_changelog_entry(parsed)
    assert entry.startswith("### Add a feature\n")
    assert "Details here." in entry
    assert "- Bug: [1234](https://bugzilla.mozilla.org/show_bug.cgi?id=1234)" in entry
    assert (
        "- Revision: [D12345](https://phabricator.services.mozilla.com/D12345)" in entry
    )
    assert "- Committed on: 2024-01-01" in entry
    assert "Differential Revision:" not in entry
    assert "r=reviewer" not in entry


def test_sanitize_body_keeps_prose_strips_trailers():
    body = (
        "Useful prose stays.\n\n"
        "Reviewers: reviewer\n"
        "Reviewed By: reviewer\n"
        "Bug #: 1234\n"
        "MozReview-Commit-ID: F95i9H9FvYv\n"
        f"{DIFF_REV}\n\n"
        "More prose also stays."
    )
    assert sanitize_body(body) == "Useful prose stays.\n\nMore prose also stays."


@pytest.mark.parametrize(
    "body,expected",
    [
        ("# was h1", "was h1"),
        ("## was h2", "was h2"),
        ("### was h3", "was h3"),
        ("#### was h4", "was h4"),
        ("##### was h5", "was h5"),
        ("###### was h6", "was h6"),
        ("Mentions # mid-line only", "Mentions # mid-line only"),
    ],
)
def test_sanitize_body_strips_heading_markers(body, expected):
    assert sanitize_body(body) == expected


def test_read_and_set_last_update_commit():
    content = "# Changelog: Demo\n\n## Changes\n\n### Old\n"
    assert read_last_update_commit(content) is None
    updated = set_last_update_commit(content, SHA)
    assert read_last_update_commit(updated) == SHA
    assert updated.startswith(f"<!-- last-update-commit: {SHA} -->\n")
    replaced = set_last_update_commit(updated, SHA2)
    assert read_last_update_commit(replaced) == SHA2
    assert replaced.count("last-update-commit") == 1


def test_prepend_entries_keeps_trailing_manual_text():
    content = (
        f"<!-- last-update-commit: {SHA} -->\n"
        "# Changelog: Demo\n\n"
        "## Changes\n\n"
        "### Old entry\n\n"
        "Manual note stays.\n"
    )
    new_entry = (
        "### New entry\n\n"
        "- Bug: [1](https://bugzilla.mozilla.org/show_bug.cgi?id=1)\n"
        "- Revision: [D9](https://phabricator.services.mozilla.com/D9)\n"
        "- Committed on: 2024-02-01\n"
    )
    updated = prepend_entries(content, [new_entry])
    assert "### New entry" in updated
    assert updated.index("### New entry") < updated.index("### Old entry")
    assert "Manual note stays." in updated
    assert read_last_update_commit(updated) == SHA


def test_prepend_entries_requires_changes_heading():
    with pytest.raises(ValueError, match="## Changes"):
        prepend_entries("# Changelog: Demo\n", ["### X\n"])


def test_get_commits_uses_config(monkeypatch):
    monkeypatch.setattr(
        changelog,
        "PATH_CONFIG",
        {
            "some/path": {
                "history_paths": ["old/a.css", "old/b.css"],
                "start_date": "2026-03-17",
            }
        },
    )
    reader = GitRepoReader(".")
    cmd = None

    def mock_run(command, check=True):
        nonlocal cmd
        cmd = command
        return SimpleNamespace(stdout="")

    reader._run = mock_run
    reader.get_commits("some/path")
    assert "--since-as-filter=2026-03-17" in cmd
    path_args = cmd[cmd.index("--") + 1 :]
    assert path_args[:3] == ["some/path", "old/a.css", "old/b.css"]


def test_drop_existing_diff_revs():
    content = (
        "### Existing\n\n"
        "- Revision: [D12345](https://phabricator.services.mozilla.com/D12345)\n"
    )
    keep = parse_commit_message(
        _commit(
            "Bug 2 - other",
            "Differential Revision: https://phabricator.services.mozilla.com/D999",
        )
    )
    dup = parse_commit_message(_commit("Bug 1 - dup", DIFF_REV))
    assert [
        p["diff_rev_id"] for p in drop_existing_diff_revs([dup, keep], content)
    ] == ["999"]


if __name__ == "__main__":
    mozunit.main()
