#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Compares the failed tasks of a Pine push with mozilla-central's run of the same commit.

Usage: pine_compare_failures.py [hg-node]   (defaults to Pine's tip)

Prints each failed Pine task as "also failed on mozilla-central", "passed on
mozilla-central" (look at these first), "not run on mozilla-central" or
"not completed on mozilla-central", with
the first TEST-UNEXPECTED / PROCESS-CRASH / "not our ref" line of its log.
Read-only, no sign-in needed.
"""

import json
import re
import sys
import urllib.request

ROOT = "https://firefox-ci-tc.services.mozilla.com/api"
PATTERN = re.compile(
    r"TEST-UNEXPECTED|PROCESS-CRASH|not our ref|ThreadSanitizer: data race"
)


def fetch(url, should_return_raw=False):
    with urllib.request.urlopen(
        urllib.request.Request(url, headers={"User-Agent": "pine-compare/1"})
    ) as r:
        data = r.read()
    return data.decode(errors="replace") if should_return_raw else json.loads(data)


def decision(project, node):
    return fetch(
        f"{ROOT}/index/v1/task/gecko.v2.{project}.revision.{node}.taskgraph.decision"
    )["taskId"]


def tasks(group):
    out, token = {}, None
    while True:
        url = f"{ROOT}/queue/v1/task-group/{group}/list?limit=1000" + (
            f"&continuationToken={token}" if token else ""
        )
        d = fetch(url)
        for t in d["tasks"]:
            name = t["task"]["metadata"]["name"]
            if not name.startswith("Action:"):
                out[name] = t
        token = d.get("continuationToken")
        if not token:
            return out


def first_error(task):
    tid = task["status"]["taskId"]
    run = len(task["status"]["runs"]) - 1
    try:
        log = fetch(
            f"{ROOT}/queue/v1/task/{tid}/runs/{run}/artifacts/public/logs/live_backing.log",
            should_return_raw=True,
        )
    except Exception:
        return "(no log)"
    for line in log.splitlines():
        if PATTERN.search(line) and "echo " not in line:
            return re.sub(r"^\[task [^\]]+\]\s*(\S+\s+INFO -\s*)?", "", line)[:200]
    return "(no TEST-UNEXPECTED line)"


def main():
    node = (
        sys.argv[1]
        if len(sys.argv) > 1
        else fetch("https://hg.mozilla.org/projects/pine/json-rev/tip")["node"]
    )
    pine = tasks(decision("pine", node))
    try:
        mc = tasks(decision("mozilla-central", node))
    except Exception:
        sys.exit(
            f"No mozilla-central decision task for {node}. A Pine-only patch has no baseline, compare with its parent instead."
        )
    failed = sorted(
        n for n, t in pine.items() if t["status"]["state"] in ("failed", "exception")
    )
    groups = {
        "passed on mozilla-central": [],
        "also failed on mozilla-central": [],
        "not run on mozilla-central": [],
        "not completed on mozilla-central": [],
    }
    for name in failed:
        m = mc.get(name)
        if not m:
            groups["not run on mozilla-central"].append(name)
        elif m["status"]["state"] in ("failed", "exception"):
            groups["also failed on mozilla-central"].append(name)
        elif m["status"]["state"] == "completed":
            groups["passed on mozilla-central"].append(name)
        else:
            groups["not completed on mozilla-central"].append(name)
    print(f"Pine {node[:12]}: {len(pine)} tasks, {len(failed)} failed")
    for title, names in groups.items():
        print(f"\n{title}: {len(names)}")
        for name in names:
            print(f"  {name}\n      {first_error(pine[name])}")


if __name__ == "__main__":
    main()
