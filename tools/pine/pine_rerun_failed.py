#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Reruns the failed tasks of a Pine push through the in-tree "rerun" action.

Usage (from a mozilla-central checkout, so the try virtualenv has jsone):
  ./mach python --virtualenv try pine_rerun_failed.py --decision-task-id <ID> [--checkout-failures-only] [--dry-run] [--yes]

Opens a browser tab for a short Taskcluster sign-in that can only trigger the
push's in-tree action hook. Needs the `taskcluster` CLI on PATH.
"""

import argparse
import json
import os
import shlex
import subprocess
import sys
import urllib.request

import jsone

ROOT = "https://firefox-ci-tc.services.mozilla.com"


def fetch(url, should_return_raw=False):
    with urllib.request.urlopen(
        urllib.request.Request(url, headers={"User-Agent": "pine-rerun/1"})
    ) as r:
        data = r.read()
    return data.decode(errors="replace") if should_return_raw else json.loads(data)


def failed_tasks(group):
    tasks, token = [], None
    while True:
        url = f"{ROOT}/api/queue/v1/task-group/{group}/list?limit=1000"
        if token:
            url += f"&continuationToken={token}"
        d = fetch(url)
        tasks += d["tasks"]
        token = d.get("continuationToken")
        if not token:
            break
    return [
        t
        for t in tasks
        if t["status"]["state"] in ("failed", "exception")
        and not t["task"]["metadata"]["name"].startswith("Action:")
    ]


def failed_at_checkout(task):
    tid = task["status"]["taskId"]
    run = len(task["status"]["runs"]) - 1
    try:
        log = fetch(
            f"{ROOT}/api/queue/v1/task/{tid}/runs/{run}/artifacts/public/logs/live_backing.log",
            should_return_raw=True,
        )
    except Exception:
        return False
    return "not our ref" in log


def signin(scope, name):
    env = dict(os.environ, TASKCLUSTER_ROOT_URL=ROOT)
    out = subprocess.check_output(
        ["taskcluster", "signin", "--name", name, "--expires", "1h", "--scope", scope],
        env=env,
    ).decode()
    for line in out.splitlines():
        tokens = shlex.split(line.strip()) if line.strip() else []
        if len(tokens) == 2 and tokens[0] == "export":
            key, _, val = tokens[1].partition("=")
            os.environ[key] = val
    if not os.environ.get("TASKCLUSTER_CLIENT_ID"):
        sys.exit("taskcluster signin did not return credentials")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--decision-task-id", required=True)
    p.add_argument(
        "--checkout-failures-only",
        action="store_true",
        help="only tasks whose log shows the git-backing 'not our ref' error",
    )
    p.add_argument("--dry-run", action="store_true")
    p.add_argument(
        "--yes",
        dest="should_skip_confirmation",
        action="store_true",
        help="rerun without asking for confirmation",
    )
    args = p.parse_args()
    sys.stdout.reconfigure(line_buffering=True)

    group = args.decision_task_id
    actions = fetch(f"{ROOT}/api/queue/v1/task/{group}/artifacts/public/actions.json")
    action = next(
        a
        for a in actions["actions"]
        if a["name"] == "rerun" and a.get("kind") == "hook"
    )

    tasks = failed_tasks(group)
    if args.checkout_failures_only:
        tasks = [t for t in tasks if failed_at_checkout(t)]
    print(f"{len(tasks)} task(s) to rerun")
    for t in sorted(tasks, key=lambda t: t["task"]["metadata"]["name"]):
        print("  ", t["status"]["taskId"], t["task"]["metadata"]["name"])
    if args.dry_run or not tasks:
        return 0
    if not args.should_skip_confirmation:
        try:
            answer = input("Rerun these tasks? [y/N] ").strip().lower()
        except EOFError:
            return 0
        if answer not in ("y", "yes"):
            return 0

    signin(
        f"hooks:trigger-hook:{action['hookGroupId']}/{action['hookId']}",
        f"pine-rerun-{group}",
    )
    env = dict(os.environ, TASKCLUSTER_ROOT_URL=ROOT)
    failures = 0
    for t in tasks:
        tid = t["status"]["taskId"]
        payload = jsone.render(
            action["hookPayload"], {"taskGroupId": group, "taskId": tid, "input": {}}
        )
        proc = subprocess.run(
            [
                "taskcluster",
                "api",
                "hooks",
                "triggerHook",
                action["hookGroupId"],
                action["hookId"],
                "-",
            ],
            input=json.dumps(payload).encode(),
            capture_output=True,
            env=env,
            check=False,
        )
        if proc.returncode:
            failures += 1
            print(
                f"FAILED {tid} {t['task']['metadata']['name']}: {proc.stderr.decode().strip()[:300]}"
            )
        else:
            print(f"rerun requested {tid} {t['task']['metadata']['name']}")
    print(f"done, {failures} failure(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
