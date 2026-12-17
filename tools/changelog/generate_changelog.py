# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path

from config import PATH_CONFIG

DIFF_REVISION_PATTERN = re.compile(
    r"Differential Revision:\s*(https://phabricator\.services\.mozilla\.com/D\d+)"
)
BUG_PATTERN = re.compile(r"BUG\s+(\d+)", re.IGNORECASE)
R_REVIEWER_PATTERN = re.compile(r"[\s.;,]+r[=?].*$")
BUG_PREFIX_PATTERN = re.compile(
    r"^bug\s+\d+(?:\s*,\s*(?:bug\s+)?\d+)*(?:\s+(?:part|p)\s*\d+)?\s*[-:\u2013\u2014.,]?\s*",
    re.IGNORECASE,
)
LEGACY_TRAILER_PATTERN = re.compile(
    r"^(?:Reviewers|Reviewed By|Bug #|MozReview-Commit-ID):[^\n]*\n?",
    re.MULTILINE | re.IGNORECASE,
)
# Strip Markdown heading markers so body lines are not outline peers of entries.
BODY_HEADING_PATTERN = re.compile(r"^#{1,6}\s+", re.MULTILINE)
LAST_UPDATE_COMMIT_PATTERN = re.compile(
    r"<!--\s*last-update-commit:\s*([0-9a-f]{40})\s*-->",
    re.IGNORECASE,
)
CHANGES_HEADING_PATTERN = re.compile(r"^## Changes[ \t]*\n", re.MULTILINE)
EXISTING_DIFF_REV_PATTERN = re.compile(r"Revision:\s*\[D(\d+)\]")
START_DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def path_config(path):
    return PATH_CONFIG.get(path.rstrip("/"), {})


def history_paths_for(path):
    return path_config(path).get("history_paths", [])


def start_date_for(path):
    return path_config(path).get("start_date")


class GitRepoReader:
    def __init__(self, repo_root):
        self.repo_root = repo_root

    @classmethod
    def create(cls, repo_root):
        if not os.path.exists(os.path.join(repo_root, ".git")):
            print("Error: A git checkout is required.", file=sys.stderr)
            return None
        return cls(repo_root)

    def _run(self, cmd, check=True):
        return subprocess.run(
            cmd,
            cwd=self.repo_root,
            capture_output=True,
            text=True,
            check=check,
        )

    def resolve_rev(self, rev):
        try:
            result = self._run(["git", "rev-parse", "--verify", rev])
        except subprocess.CalledProcessError:
            return None
        return result.stdout.strip()

    def is_ancestor(self, maybe_ancestor, rev):
        result = self._run(
            ["git", "merge-base", "--is-ancestor", maybe_ancestor, rev],
            check=False,
        )
        return result.returncode == 0

    def main_remote(self):
        result = self._run(
            ["git", "config", "--get", "branch.main.remote"],
            check=False,
        )
        if result.returncode != 0:
            return None
        remote = result.stdout.strip()
        return remote or None

    def resolve_main_tip(self):
        remote = self.main_remote()
        if not remote:
            return None, (
                "Could not determine the remote for local main "
                "(git config branch.main.remote)."
            )
        main_ref = f"{remote}/main"
        sha = self.resolve_rev(main_ref)
        if not sha:
            return None, f"Could not resolve {main_ref}."
        return main_ref, sha

    def get_commits(self, path, since=None, exclude_path=None, start_date=None):
        if start_date is None:
            start_date = start_date_for(path)
        rev_range = "HEAD" if since is None else f"{since}..HEAD"
        cmd = [
            "git",
            "log",
            "--no-merges",
            "--pretty=format:%H%n%cs%n%s%n%b%n==END==",
        ]
        if start_date:
            cmd.append(f"--since-as-filter={start_date}")
        cmd.extend([rev_range, "--", path])
        cmd.extend(history_paths_for(path))
        if exclude_path:
            rel_exclude = os.path.relpath(exclude_path, self.repo_root).replace(
                "\\", "/"
            )
            cmd.append(f":(exclude){rel_exclude}")
        try:
            result = self._run(cmd)
        except subprocess.CalledProcessError:
            return []
        return self._parse_output(result.stdout)

    def _parse_output(self, output):
        commits = []
        chunks = output.split("==END==")
        for chunk in chunks:
            lines = chunk.strip().split("\n")
            if len(lines) < 3:
                continue
            commits.append({
                "hash": lines[0].strip(),
                "date": lines[1].strip(),
                "subject": lines[2].strip(),
                "body": "\n".join(lines[3:]).strip() if len(lines) > 3 else "",
            })
        return commits


def sanitize_body(body):
    if not body:
        return ""
    cleaned = DIFF_REVISION_PATTERN.sub("", body)
    cleaned = LEGACY_TRAILER_PATTERN.sub("", cleaned)
    cleaned = BODY_HEADING_PATTERN.sub("", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    return cleaned


def parse_commit_message(commit):
    subject = commit["subject"]
    body = commit["body"]
    full_message = f"{subject}\n{body}" if body else subject

    bug_match = BUG_PATTERN.search(subject)
    bug_id = bug_match.group(1) if bug_match else None

    diff_rev_match = DIFF_REVISION_PATTERN.search(full_message)
    diff_rev_url = diff_rev_match.group(1) if diff_rev_match else None
    diff_rev_id = None
    if diff_rev_url:
        rev_match = re.search(r"/D(\d+)$", diff_rev_url)
        diff_rev_id = rev_match.group(1) if rev_match else None

    cleaned_subject = R_REVIEWER_PATTERN.sub("", subject).strip().rstrip(",").strip()
    while True:
        updated = (
            BUG_PREFIX_PATTERN
            .sub("", cleaned_subject, count=1)
            .strip()
            .rstrip(",")
            .strip()
        )
        if updated == cleaned_subject:
            break
        cleaned_subject = updated
    if not cleaned_subject:
        cleaned_subject = f"Bug {bug_id}" if bug_id else subject
    cleaned_body = sanitize_body(body)
    message = cleaned_subject
    if cleaned_body:
        message = f"{cleaned_subject}\n{cleaned_body}"

    return {
        "hash": commit["hash"],
        "date": commit["date"],
        "bug_id": bug_id,
        "subject": subject,
        "message": message,
        "diff_rev_url": diff_rev_url,
        "diff_rev_id": diff_rev_id,
    }


def filter_commits(parsed_commits):
    bug_start_pattern = re.compile(r"^bug\s+\d+", re.IGNORECASE)
    filtered = [
        p for p in parsed_commits if bug_start_pattern.match(p["subject"].strip())
    ]

    seen_ids = set()
    result = []
    for p in filtered:
        if not p["diff_rev_id"]:
            continue
        if p["diff_rev_id"] in seen_ids:
            continue
        seen_ids.add(p["diff_rev_id"])
        result.append(p)
    return result


def format_changelog_entry(parsed):
    message = parsed["message"].strip()
    if "\n" in message:
        subject, body = message.split("\n", 1)
        body = body.strip()
    else:
        subject = message
        body = None

    lines = [f"### {subject}"]

    if body:
        lines.append("")
        lines.append(body)

    links = []
    if parsed["bug_id"]:
        bug_url = f"https://bugzilla.mozilla.org/show_bug.cgi?id={parsed['bug_id']}"
        links.append(f"- Bug: [{parsed['bug_id']}]({bug_url})")
    if parsed["diff_rev_url"] and parsed["diff_rev_id"]:
        links.append(
            f"- Revision: [D{parsed['diff_rev_id']}]({parsed['diff_rev_url']})"
        )
        links.append(f"- Committed on: {parsed['date']}")

    if links:
        lines.append("")
        lines.extend(links)

    lines.append("")

    return "\n".join(lines)


def read_last_update_commit(content):
    match = LAST_UPDATE_COMMIT_PATTERN.search(content)
    if not match:
        return None
    return match.group(1).lower()


def set_last_update_commit(content, sha):
    marker = f"<!-- last-update-commit: {sha} -->"
    if LAST_UPDATE_COMMIT_PATTERN.search(content):
        return LAST_UPDATE_COMMIT_PATTERN.sub(marker, content, count=1)
    if not content:
        return marker + "\n"
    return marker + "\n" + content.lstrip("\n")


def find_changes_insert_pos(content):
    match = CHANGES_HEADING_PATTERN.search(content)
    if not match:
        return None
    pos = match.end()
    if pos < len(content) and content[pos] == "\n":
        pos += 1
    return pos


def prepend_entries(content, entries):
    pos = find_changes_insert_pos(content)
    if pos is None:
        raise ValueError("Could not find '## Changes' heading in changelog")
    if not entries:
        return content
    block = "\n".join(entries)
    if not block.endswith("\n"):
        block += "\n"
    block += "\n"
    return content[:pos] + block + content[pos:]


def existing_diff_rev_ids(content):
    return set(EXISTING_DIFF_REV_PATTERN.findall(content))


def drop_existing_diff_revs(parsed_commits, content):
    existing = existing_diff_rev_ids(content)
    if not existing:
        return parsed_commits
    return [p for p in parsed_commits if p["diff_rev_id"] not in existing]


def commits_to_entries(commits, existing_content=None):
    parsed = filter_commits([parse_commit_message(c) for c in commits])
    if existing_content is not None:
        parsed = drop_existing_diff_revs(parsed, existing_content)
    return [format_changelog_entry(p) for p in parsed]


def changelog_title(path):
    return Path(path).name.replace("-", " ").title()


def build_new_changelog(path, entries, last_update_commit):
    entries_str = "\n".join(entries)
    body = f"# Changelog: {changelog_title(path)}\n\n## Changes\n\n{entries_str}"
    return set_last_update_commit(body, last_update_commit)


def write_text(output_path, content):
    dirname = os.path.dirname(output_path)
    if dirname:
        os.makedirs(dirname, exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        f.write(content)


def read_text(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def ensure_head_on_main(reader, head_sha):
    main_ref, result = reader.resolve_main_tip()
    if main_ref is None:
        print(f"Error: {result}", file=sys.stderr)
        return False
    if not reader.is_ancestor(head_sha, result):
        print(
            f"Error: HEAD is not on {main_ref}. "
            f"Run the command from a commit that exists on {main_ref}.",
            file=sys.stderr,
        )
        return False
    return True


def valid_start_date(start_date):
    if not START_DATE_PATTERN.match(start_date):
        return False
    try:
        datetime.strptime(start_date, "%Y-%m-%d")
    except ValueError:
        return False
    return True


def generate_changelog(repo_root, path, output_path):
    reader = GitRepoReader.create(repo_root)
    if not reader:
        return False

    if not os.path.exists(os.path.join(repo_root, path)):
        print(f"Error: Path {path} does not exist", file=sys.stderr)
        return False

    head_sha = reader.resolve_rev("HEAD")
    if not head_sha:
        print("Error: Could not resolve HEAD", file=sys.stderr)
        return False

    if not ensure_head_on_main(reader, head_sha):
        return False

    if not os.path.exists(output_path):
        return _generate_full(reader, path, output_path, head_sha)

    content = read_text(output_path)
    last_update = read_last_update_commit(content)
    if not last_update:
        print(
            "Error: CHANGELOG.md has no last-update-commit marker. "
            "Add <!-- last-update-commit: <40-char-sha> --> at the top, "
            "or delete the file to regenerate from scratch.",
            file=sys.stderr,
        )
        return False

    if not reader.resolve_rev(last_update):
        print(
            f"Error: last-update-commit {last_update} is not in this repository.",
            file=sys.stderr,
        )
        return False

    if not reader.is_ancestor(last_update, head_sha):
        print(
            f"Error: last-update-commit {last_update} is not an ancestor of HEAD.",
            file=sys.stderr,
        )
        return False

    if last_update == head_sha:
        print("Changelog already up to date.")
        return True

    commits = reader.get_commits(path, since=last_update, exclude_path=output_path)
    entries = commits_to_entries(commits, existing_content=content)

    try:
        updated = prepend_entries(content, entries)
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return False

    updated = set_last_update_commit(updated, head_sha)
    write_text(output_path, updated)

    if entries:
        print(f"Added {len(entries)} changelog entries.")
    else:
        print("No new qualifying commits; advanced last-update-commit.")
    return True


def _generate_full(reader, path, output_path, head_sha):
    start_date = start_date_for(path)
    if start_date is not None and not valid_start_date(start_date):
        print(
            f"Error: start_date for {path} must be YYYY-MM-DD, got {start_date!r}.",
            file=sys.stderr,
        )
        return False

    commits = reader.get_commits(path, exclude_path=output_path)
    entries = commits_to_entries(commits)

    if not entries:
        print("No qualifying commits found.")
        write_text(output_path, build_new_changelog(path, [], head_sha))
        return True

    write_text(output_path, build_new_changelog(path, entries, head_sha))
    print(f"Generated {len(entries)} changelog entries.")
    return True
