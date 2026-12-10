# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import re
from datetime import date, datetime, timezone
from decimal import Decimal
from unittest.mock import Mock

import mozunit
import pytest
from tryselect import cost_report

REVISION = "ba9ac6c6d82bb2feefbe6fbec57b528007bdd263"
PUSH_URL = f"https://treeherder.mozilla.org/jobs?repo=try&revision={REVISION}"


@pytest.mark.parametrize("details", [False, True])
def test_cost_command_uses_observed_runs_and_dated_rates(
    run_mach, monkeypatch, capfd, details
):
    monkeypatch.setattr(cost_report, "report_start_day", lambda: date(2026, 11, 24))
    prices = cost_report.DAILY_PRICES
    snapshot_url = f"{prices}/2026-11-24/123-1/snapshot.json"
    decision_url = (
        f"{cost_report.TASKCLUSTER}/index/v1/task/"
        f"gecko.v2.try.revision.{REVISION}.taskgraph.decision"
    )
    queue = f"{cost_report.TASKCLUSTER}/queue/v1"
    run = {
        "runId": 0,
        "started": "2026-11-24T23:30:00Z",
        "resolved": "2026-11-25T00:30:00Z",
        "state": "completed",
    }
    definition = {
        "provisionerId": "gecko-t",
        "workerType": "linux",
        "metadata": {"name": "Test task"},
        "tags": {"test-suite": "xpcshell"},
    }
    pages = {
        (f"{cost_report.TRY_API}/push/", (("revision", REVISION),)): {
            "results": [
                {
                    "id": 123,
                    "revision": REVISION,
                    "push_timestamp": datetime(
                        2026, 11, 24, 23, tzinfo=timezone.utc
                    ).timestamp(),
                }
            ]
        },
        (
            f"{cost_report.TRY_API}/jobs/",
            (("count", 1000), ("offset", 0), ("push_id", 123)),
        ): {"results": [{"task_id": "action"}]},
        (decision_url, ()): {"taskId": "group"},
        (f"{queue}/task-group/group/list", ()): {
            "tasks": [
                {"task": definition, "status": {"taskId": "build", "runs": [run]}},
                {
                    "task": definition,
                    "status": {
                        "taskId": "never-started",
                        "runs": [{"runId": 0, "reasonResolved": "canceled"}],
                    },
                },
            ],
            "continuationToken": "next",
        },
        (f"{queue}/task-group/group/list", (("continuationToken", "next"),)): {
            "tasks": [
                {
                    "task": dict(
                        definition,
                        tags={**definition["tags"], "action": "retrigger-task"},
                    ),
                    "status": {
                        "taskId": "later",
                        "runs": [
                            dict(
                                run,
                                started="2026-11-25T12:00:00Z",
                                resolved="2026-11-25T13:00:00Z",
                            )
                        ],
                    },
                }
            ]
        },
        (f"{queue}/task/action", ()): definition,
        (f"{queue}/task/action/status", ()): {
            "status": {
                "taskId": "action",
                "runs": [
                    run,
                    {"runId": 1, "state": "running", "started": "2026-11-24T23:30:00Z"},
                    {"runId": 2, "state": "exception", "reasonResolved": "canceled"},
                    {
                        "runId": 3,
                        "state": "exception",
                        "reasonResolved": "deadline-exceeded",
                    },
                ],
            }
        },
        (f"{prices}/history.json", ()): {"snapshots": {"2026-11-24": snapshot_url}},
        (snapshot_url, ()): {
            "date": "2026-11-24",
            "providers": {
                "GCP": {
                    "rates": [
                        {
                            "machine_type": "c3d-standard-16",
                            "region": "us-central1",
                            "usd_per_hour": "0.17",
                        }
                    ]
                }
            },
        },
    }

    def fetch(url, **kwargs):
        return pages[url, tuple(sorted(kwargs.items()))]

    placement = Mock(return_value=("GCP", "c3d-standard-16-lssd", "us-central1"))
    monkeypatch.setattr(cost_report, "fetch_json", fetch)
    monkeypatch.setattr(cost_report, "run_placement", placement)
    monkeypatch.setattr(cost_report, "load_launches", lambda _: {})
    args = ["try", "cost", PUSH_URL]
    if details:
        args.append("--details")
    assert run_mach(args) == 0
    assert placement.call_count == 2
    output = capfd.readouterr().out
    summary = [
        f"Try push {PUSH_URL}",
        "Total known cost - $0.34 USD",
        "Push elapsed time — 14:00:00",
        "Scheduled runs: 3. Actual runs: 4. Reruns: 1.",
        "Retriggered tasks that ran: 1.",
        "Priced 2/4 task runs.",
        "Public daily Spot snapshots available for 2026-11-24 UTC.",
        "No public daily Spot snapshot available for 2026-11-25 UTC.",
        "2 task attempts were canceled before start and had no worker runtime.",
    ]
    lines = output.splitlines()
    assert lines[:6] + lines[-3:] == summary
    assert "Cost by status" in lines
    headings = [line for line in lines if line.startswith("Cost by ")]
    assert headings[:2] == ["Cost by status", "Cost by task type"]
    assert re.search(r"Unit/source test +4 +2 +3:00:00 +\$0\.34 USD", output)
    assert re.search(r"Completed +3 +2 +3:00:00 +\$0\.34 USD", output)
    assert re.search(r"Running +1 +0 +Unknown +Not determined", output)
    if details:
        assert "Completed" in lines
        assert "Running" in lines
        assert "Cost by provider" in lines
        assert "Individual task runs" in lines
        assert re.search(r"GCP +2/2 +\$0\.34 USD", output)
        assert re.search(r"Undetermined +0/2 +Not determined", output)
        assert re.search(
            r"Test task +0 +gecko-t/linux +GCP / us-central1 / c3d-standard-16-lssd +1:00:00 +\$0\.17000000",
            output,
        )
        assert re.search(
            r"Test task +1 +gecko-t/linux +Undetermined +Unknown +Not determined",
            output,
        )
        assert not re.search(r"Test task +[23] +gecko-t/linux", output)
    else:
        assert "Individual task runs" not in lines


@pytest.mark.parametrize(
    "state, expected",
    [
        ("completed", "1:05:00"),
        ("unscheduled", "2:00:00 (so far)"),
        ("pending", "2:00:00 (so far)"),
        ("running", "2:00:00 (so far)"),
    ],
)
def test_push_elapsed_time_uses_last_resolution_or_current_time(state, expected):
    start = datetime(2026, 11, 24, 16, tzinfo=timezone.utc)
    tasks = [
        {
            "status": {
                "state": state,
                "runs": [{"resolved": "2026-11-24T16:15:00Z"}],
            }
        },
        {
            "status": {
                "state": "exception",
                "runs": [
                    {"resolved": "2026-11-24T17:05:00Z", "reasonResolved": "canceled"}
                ],
            }
        },
    ]
    now = start.replace(hour=18)
    assert cost_report.push_elapsed_time(start.timestamp(), tasks, now=now) == expected


def test_push_elapsed_time_is_unknown_without_bounds():
    tasks = [{"status": {"state": "completed", "runs": [{"resolved": "invalid"}]}}]
    assert cost_report.push_elapsed_time(0, tasks) == "Unknown"
    assert cost_report.push_elapsed_time(None, tasks) == "Unknown"


def test_details_group_actions_and_mark_signing_tbd(capsys):
    def entry(task_id, name, provisioner, worker, amount=None):
        task = {
            "task": {
                "metadata": {"name": name},
                "provisionerId": provisioner,
                "workerType": worker,
            },
            "status": {"taskId": task_id},
        }
        return cost_report.RunCost(
            task, {"runId": 0, "state": "completed"}, amount=amount
        )

    actions = [
        entry(
            "cancel-a", "Action: Cancel Task", "gecko-1", "decision", Decimal("0.011")
        ),
        entry(
            "cancel-b", "Action: Cancel Task", "gecko-1", "decision", Decimal("0.026")
        ),
        entry(
            "retrigger-a", "Action: Retrigger", "gecko-1", "decision", Decimal("0.019")
        ),
    ]
    signing = [
        entry(
            "signed", "build-signing-win64/debug", "scriptworker-k8s", "gecko-t-signing"
        )
    ]
    actions[1].run.update(state="exception", reasonResolved="canceled")
    for entry in actions:
        entry.task["task"]["tags"] = {"kind": "action-callback"}
    cost_report.print_cost_breakdown(
        "Cost by task type", "Task type", actions, cost_report.task_type
    )
    assert re.search(r"Action +3 +3 +Unknown +\$0\.06 USD", capsys.readouterr().out)
    cost_report.print_details(actions, signing)
    output = capsys.readouterr().out
    assert output.count("Action: Cancel Task") == 1
    assert re.search(
        r"Action: Cancel Task +2 +Canceled 1, Completed 1 +\$0\.04 USD", output
    )
    assert output.count("Action: Retrigger") == 1
    assert re.search(r"Action: Retrigger +1 +Completed 1 +\$0\.02 USD", output)
    assert "Signing cost TBD" in output


@pytest.mark.parametrize(
    "push_day,expected",
    [(date(2026, 11, 10), 0), (date(2026, 11, 9), 1)],
)
def test_report_enforces_the_utc_history_cutoff(
    monkeypatch, capsys, push_day, expected
):
    cutoff = date(2026, 11, 10)
    monkeypatch.setattr(cost_report, "report_start_day", lambda: cutoff)
    push = {
        "id": 123,
        "revision": REVISION,
        "push_timestamp": datetime.combine(
            push_day, datetime.min.time(), tzinfo=timezone.utc
        ).timestamp(),
    }
    monkeypatch.setattr(cost_report, "fetch_json", lambda *_, **__: {"results": [push]})
    tasks = Mock(return_value=[])
    monkeypatch.setattr(cost_report, "push_tasks", tasks)

    assert cost_report.run(REVISION) == expected
    if expected:
        tasks.assert_not_called()
        error = capsys.readouterr().err
        assert "outside the 28-day reporting window" in error
        assert f"Earliest supported date is {cutoff} UTC." in error
    else:
        tasks.assert_called_once_with(REVISION, 123)


def test_cost_command_rejects_non_try_url(monkeypatch, capsys):
    fetch = Mock()
    monkeypatch.setattr(cost_report, "fetch_json", fetch)
    assert cost_report.run(PUSH_URL.replace("repo=try", "repo=autoland")) == 1
    assert "single Try revision" in capsys.readouterr().err
    fetch.assert_not_called()


def test_cost_reader_ignores_a_snapshot_url_outside_the_public_azure_container(
    monkeypatch,
):
    fetch = Mock()
    monkeypatch.setattr(cost_report, "fetch_json", fetch)
    day = date(2026, 11, 24)
    assert (
        cost_report.daily_rates(day, {str(day): "https://example.com/snapshot.json"})
        == {}
    )
    fetch.assert_not_called()


def test_cost_reader_extracts_observed_worker_settings():
    assert cost_report.worker_settings(
        "[taskcluster 2026-11-24] Worker Type (sample) settings:\n"
        "[taskcluster 2026-11-24] {\n"
        '[taskcluster 2026-11-24] "region": "us-central1"\n'
        "[taskcluster 2026-11-24] }\n"
        "task output"
    ) == {"region": "us-central1"}


if __name__ == "__main__":
    mozunit.main()
